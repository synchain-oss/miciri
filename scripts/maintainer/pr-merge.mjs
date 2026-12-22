#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
//
// 合并前检查：只读，不合并、不评论、不改任何 GitHub 状态。六条判据，全过才 ready：
//   1. bot-footer      当前 head 上有 claude-pr-review 的总结（github-actions[bot] 发的，首行 head 标记的 sha 等于 PR head），
//                      它的末行机读尾注是 red=0 important=0
//   2. pr-agent        pr-agent-claude 在当前 head 上已完成且成功（只认审查 job 本身，即名字以「/ pr-agent」结尾的 check run；skipped 不算）
//   3. threads-resolved  所有 review thread 都已 resolved（线程多到要翻页时按未通过算）
//   4. required-checks .github/required-checks.json 里这个 base 要求的 check 在当前 head 上都是 success
//                      （同名取最近一次；缺、进行中、失败、跳过都不算）
//      2 与 4 都一样：check 所属的 workflow 在当前 head 上有更新的运行还没结束，或它自己那次运行后来又重跑、还没结束时，
//      这个结果是旧的，按未完成算（新运行的 job 建出同名 check 之前，最近的一条仍是旧运行的）
//   5. local-gates     当前 head 的本地 gates 结果（gates.ps1 写的 gates-<head>.json）：sha 等于 head、基线是 origin/<base>、
//                      档位不低于按 PR 改动文件（含改名前的路径）用 tier-rules.json 重算的最低档、至少一项 PASS、
//                      exit=0、fail=0、工作区干净；baseSha 在当前 base 的历史上，而且它与 head 的共同祖先就是 head 与
//                      当前 base 的共同祖先（gates 当时算的 diff 与现在一致，否则要 fetch 后重跑）
//   6. manual-build    改到 DISPATCH_PATHS（CMake、mac、打包、build / release 两个 workflow）时，build.yml 对当前 head 的
//                      手动运行（workflow_dispatch，运行名末尾的 sha 等于 head）已成功。触发方式（维护者手动，会新建一次运行）：
//                      gh workflow run build.yml --ref <PR 分支> -f ref=<head 40 位>
// gates 结果是维护者本机自报的：最低档在这里按 GitHub 给的文件列表重算，规则取自运行本脚本的工作树，所以要在已经
// fetch 到当前 base 的主 clone 上运行，不在待合并 PR 的工作树里运行。gates 结果默认在 MICIRI_LOG_DIR、再在本工作树的
// build/gates 下找 gates-<head>.json；gates 跑在别的工作树里时用 --gates 指向结果文件或所在目录。
// 另外把所有评论（issue comments、review comments、reviews，以及 review thread 的状态）逐条列成 JSON，附上机器能判断的
// 处置状态；外部评论（既不是 DLsnows 也不是 bot）与 bot 汇总里没开 thread 的意见标成需要人看，它们不影响 ready：
// 这个脚本只证明「判据成立」，评论有没有被读过、回应过，仍要人对着 JSON 逐条确认。
//   node scripts/maintainer/pr-merge.mjs check --pr <n> [--repo <owner/name>] [--gates <文件或目录>] [--out <文件>]
//   node scripts/maintainer/pr-merge.mjs --self-test
// 退出码：0 ready；1 not ready；2 出错（取不到数据、账号不对）。读取经 gh；每次先断言当前账号是 DLsnows，不切换账号。

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { FOOTER, headMark } from "../review-bot.mjs";
import { ROOT, assertNodeVersion, caseResult, isMain } from "../lib/check-kit.mjs";
import { cleanupTempDir, makeTempDir } from "../lib/safe-rm.mjs";

export const ME = "DLsnows";
const BOT_AUTHOR = "github-actions[bot]";
const REVIEW_BOT = "claude";

const isBot = (u) => u?.type === "Bot" || /\[bot\]$/.test(u?.login || "");
const oneLine = (s, n = 160) => (s || "").replace(/\s+/g, " ").trim().slice(0, n);
const lastLine = (body) =>
    (body || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .at(-1) || "";

/**
 * 改到这些路径的子支线合入前要对它的 head 手动构建一次。只取 CMake、mac、打包、CI 构建脚本与 build / release 两个
 * workflow：tier-rules.json 的 Full 列表还含全部 workflow 与 scripts/lib，照用的话只改 workflow 的 PR 也要等一次完整构建。
 * scripts/ci/ 与 scripts/build.ps1 的 mac 分支只在 build-mac 上跑，本机 Windows gates 测不到，所以也在表里。
 * release.yml 在表里只是为了让改它的 PR 至少构建一次；build.yml 的手动运行不执行 release.yml 本身，它的改动要另行核对。
 * 大小写不敏感，与 gates 定档用的 PowerShell -match 一致。
 */
export const DISPATCH_PATHS = [
    "(^|/)CMakeLists\\.txt$",
    "\\.cmake$",
    "^cmake/",
    "^CMakePresets\\.json$",
    "\\.mm$",
    "(^|/)mac/",
    "(^|/)macos/",
    "^scripts/ci/",
    "^scripts/build\\.ps1$",
    "^\\.github/workflows/build\\.yml$",
    "^\\.github/workflows/release\\.yml$",
    "^packaging/",
    "^scripts/package[^/]*$",
].map((p) => new RegExp(p, "i"));
export const BUILD_WORKFLOW = ".github/workflows/build.yml";
const SHA40 = /^[0-9a-f]{40}$/;
const short = (s) => (s ? String(s).slice(0, 7) : "（无）");

/** PR 改动涉及的全部路径：改名的新旧路径都算（挪走一个文件也是改了它）。 */
export function changedPaths(files) {
    return [...new Set(files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)))];
}

/** 按 tier-rules.json 算最低档，与 scripts/lib/Tiers.psm1 的 Get-MinTier 同一规则：命中 full 最高，其次 standard。 */
export function minTierFor(paths, rules) {
    const hit = (list) => paths.some((f) => (list || []).some((p) => new RegExp(p, "i").test(f)));
    return rules.tiers[hit(rules.full) ? 2 : hit(rules.standard) ? 1 : 0];
}

/** 手动运行实际构建的提交：运行名（display_title）末尾的 40 位 sha（build.yml 的 run-name 写的是 inputs.ref || github.sha），没有就取 head_sha。 */
export const builtSha = (run) => /(?:^|\s)([0-9a-f]{40})\s*$/.exec(run?.display_title || "")?.[1] ?? run?.head_sha;

/** 这个 base 要求哪些 check：feature/* 走 feature-lines，dev、prod 各自一组；没有记录返回 null。 */
export function requiredFor(base, required) {
    const key = /^feature\//.test(base) ? "feature-lines" : base;
    return Array.isArray(required?.[key]?.contexts) ? required[key].contexts : null;
}

/** 同名的 check run 取最近一次（started_at，其次 id）。 */
function latestRuns(checkRuns) {
    const by = new Map();
    for (const r of checkRuns) {
        const old = by.get(r.name);
        const key = (x) => `${x.started_at || ""}|${String(x.id).padStart(20, "0")}`;
        if (!old || key(r) > key(old)) by.set(r.name, r);
    }
    return by;
}
/** check run 所属的 Actions 运行 id；不是 Actions 的返回 null。 */
const actionsRunId = (r) => Number(/\/actions\/runs\/(\d+)/.exec(r.details_url || "")?.[1]) || null;

/**
 * check 的结果是不是旧的：同一个 workflow 在这个 head 上有 id 更大、还没结束的运行，或者它自己那次运行在它开始之后又重跑、
 * 还没结束。返回原因，不是旧的返回空串。所属的运行不在列表里时核对不了，也算旧的。
 */
function staleReason(check, workflowRuns) {
    const id = actionsRunId(check);
    if (!id) return "";
    const own = workflowRuns.find((w) => w.id === id);
    if (!own) return `查不到它所属的运行 ${id}`;
    const newer = workflowRuns.find(
        (w) =>
            w.status !== "completed" &&
            w.path === own.path &&
            (w.id > own.id || (w.id === own.id && Date.parse(check.started_at) < Date.parse(w.run_started_at))),
    );
    return newer ? `同一个 workflow 更新的运行 ${newer.id} 还没结束` : "";
}

const runVerdict = (r) =>
    !r
        ? "缺"
        : r.stale
          ? `未完成（${r.stale}）`
          : r.status !== "completed"
            ? `未完成（${r.status}）`
            : r.conclusion === "success"
              ? null
              : `结论 ${r.conclusion}`;

/** 纯函数：吃已取回的数据，吐判据与评论清单。 */
export function evaluate({
    pr,
    issueComments = [],
    reviewComments = [],
    reviews = [],
    threads,
    checkRuns = [],
    workflowRuns = [],
    required,
    files = null,
    filesTruncated = false,
    tierRules = null,
    gates = null,
    gatesProblem = "",
    ancestry = null,
    dispatchRuns = null,
}) {
    const head = pr.head;
    const checks = [];
    const add = (id, ok, detail) => checks.push({ id, ok, detail });

    // 1. bot 总结
    const summaries = issueComments.filter((c) => c.user?.login === BOT_AUTHOR && headMark(c.body)?.bot === REVIEW_BOT);
    const current = summaries.filter((c) => headMark(c.body).sha === head).at(-1);
    if (!current) {
        add(
            "bot-footer",
            false,
            summaries.length
                ? `claude-pr-review 的总结都不是针对当前 head ${head.slice(0, 7)} 的`
                : "还没有 claude-pr-review 的总结",
        );
    } else {
        const m = FOOTER.exec(lastLine(current.body));
        if (!m) add("bot-footer", false, "当前 head 的总结末行不是机读尾注");
        else if (m[1] !== "0" || m[2] !== "0")
            add("bot-footer", false, `尾注 red=${m[1]} important=${m[2]}（要求都是 0）`);
        else add("bot-footer", true, `red=0 important=0 suggest=${m[3]}（评论 ${current.id}）`);
    }

    // 2. pr-agent：同一个 workflow 里还有 route 等 job，名字也含 pr-agent、平时就是 skipped，不能算进来
    const runs = latestRuns(checkRuns);
    for (const [name, r] of runs) runs.set(name, { ...r, stale: staleReason(r, workflowRuns) });
    const agent = [...runs.values()]
        .filter((r) => /\/ pr-agent$/.test(r.name))
        .sort((a, b) => (a.started_at < b.started_at ? 1 : -1))[0];
    const agentBad = runVerdict(agent);
    add("pr-agent", !agentBad, agentBad ? `pr-agent 检查：${agentBad}` : `${agent.name} 已完成且成功`);

    // 3. 线程
    if (!threads || threads.truncated)
        add("threads-resolved", false, "取不到完整的 review thread 列表（超过一页或查询失败）");
    else {
        const open = threads.nodes.filter((t) => !t.isResolved);
        add(
            "threads-resolved",
            open.length === 0,
            open.length ? `${open.length} 个 thread 未 resolved` : `${threads.nodes.length} 个 thread 全部 resolved`,
        );
    }

    // 4. required checks
    const ctx = requiredFor(pr.base, required);
    if (!ctx) add("required-checks", false, `required-checks.json 里没有 ${pr.base} 对应的条目`);
    else {
        const bad = ctx.map((n) => [n, runVerdict(runs.get(n))]).filter(([, v]) => v);
        add(
            "required-checks",
            bad.length === 0,
            bad.length ? bad.map(([n, v]) => `${n}：${v}`).join("；") : `${ctx.join("、")} 全部 success`,
        );
    }

    // 5、6 只管进 feature/* 的子 PR：dev、prod 的 PR 在 pull_request 上跑完整 build.yml，由上面的 required-checks
    // 核对；gates.ps1 的 -Base 也只收 origin/feature/*，对这些 base 写不出合格的结果文件
    if (!/^feature\//.test(pr.base)) {
        const note = `base 是 ${pr.base}，由 required-checks 的完整构建覆盖`;
        add("local-gates", true, `${note}，不要求本地 gates 结果`);
        add("manual-build", true, `${note}，不要求手动构建`);
    } else {
        // 5. 本地 gates
        const paths = Array.isArray(files) ? changedPaths(files) : null;
        const tiers = tierRules?.tiers || [];
        const rank = (t) => tiers.indexOf(t);
        const g = gates?.data;
        const why = [];
        if (!paths) why.push("取不到 PR 的改动文件列表，算不出最低档");
        if (tiers.length !== 3) why.push("tier-rules.json 读不出三档");
        // 文件列表被接口截断时按最高档要求
        const fromFiles =
            paths && tiers.length === 3 ? (filesTruncated ? tiers[2] : minTierFor(paths, tierRules)) : null;
        const need = fromFiles ? Math.max(rank(fromFiles), rank(g?.cardTier)) : -1;
        if (!g)
            why.push(
                (gatesProblem || `缺当前 head 的 gates 结果 gates-${head}.json`) +
                    (need >= 0 ? `；按改动至少要 ${tiers[need]} 档（pwsh scripts/gates.ps1 -${tiers[need]}）` : ""),
            );
        else {
            if (g.sha !== head) why.push(`gates 结果的 sha ${short(g.sha)} 不是当前 head ${short(head)}`);
            if (g.base !== `origin/${pr.base}`)
                why.push(`gates 的基线是 ${g.base || "（无）"}，不是 origin/${pr.base}`);
            if (rank(g.tier) < 0) why.push(`gates 结果的档位不认识：${g.tier}`);
            else if (need >= 0 && rank(g.tier) < need)
                why.push(
                    `gates 跑的是 ${g.tier}，低于按改动重算的最低档 ${tiers[need]}${filesTruncated ? "（文件列表被截断，按最高档要求）" : ""}：在 PR head 上跑 pwsh scripts/gates.ps1 -${tiers[need]}`,
                );
            if (!SHA40.test(g.baseSha || "")) why.push("gates 结果没有 40 位的 baseSha，请用当前的 gates.ps1 重跑");
            else if (!ancestry) why.push(`核对不了 gates 的基线 ${short(g.baseSha)}（compare 接口取不到）`);
            else if (!ancestry.onLine) why.push(`gates 的基线 ${short(g.baseSha)} 不在当前 origin/${pr.base} 的历史上`);
            else if (!SHA40.test(ancestry.gatesBase || "") || !SHA40.test(ancestry.prBase || ""))
                why.push(`核对不了 gates 的基线 ${short(g.baseSha)}（compare 没有给出共同祖先）`);
            else if (ancestry.gatesBase !== ancestry.prBase)
                why.push(
                    `gates 算 diff 用的共同祖先 ${short(ancestry.gatesBase)} 不是 PR head 与当前 origin/${pr.base} 的共同祖先 ${short(ancestry.prBase)}：fetch 后在 PR head 上重跑 gates`,
                );
            if (!(Number(g.pass) >= 1)) why.push("gates 一项也没通过（pass=0），不算跑过");
            if (g.exit !== 0 || g.fail !== 0) why.push(`gates 没有通过（exit=${g.exit}，fail=${g.fail}）`);
            if (g.dirty !== false) why.push("gates 跑在不干净的工作区上，或运行期间 HEAD 变了");
        }
        if (why.length) add("local-gates", false, why.join("；"));
        else {
            const skipped = (g.gates || []).filter((x) => x.status === "SKIP").map((x) => x.id);
            add(
                "local-gates",
                true,
                `gates ${g.tier}（最低 ${tiers[need]}）PASS ${g.pass} / SKIP ${g.skip}${skipped.length ? `（${skipped.join("、")}）` : ""}，基线 ${short(g.baseSha)}`,
            );
        }

        // 6. 手动构建
        const hits = paths ? paths.filter((p) => DISPATCH_PATHS.some((r) => r.test(p))) : null;
        if (!hits) add("manual-build", false, "取不到 PR 的改动文件列表，判断不了要不要手动构建");
        else if (!hits.length && !filesTruncated)
            add("manual-build", true, "改动不涉及 CMake、mac、打包与构建 workflow，不需要手动构建");
        else if (!Array.isArray(dispatchRuns)) add("manual-build", false, "要手动构建，但取不到 build.yml 的手动运行");
        else {
            // workflow_dispatch 用的是触发分支上那份 build.yml。PR 改了 build.yml（或文件列表被截断、看不全）时，
            // 只认在 PR 分支上触发的运行（head_sha 也等于 head），别的分支上触发的跑的是旧定义，没验证这次改动
            const strict = filesTruncated || paths.some((p) => /^\.github\/workflows\/build\.yml$/i.test(p));
            const mine = dispatchRuns
                .filter(
                    (r) =>
                        r.event === "workflow_dispatch" &&
                        String(r.path || "").split("@")[0] === BUILD_WORKFLOW &&
                        builtSha(r) === head &&
                        (!strict || r.head_sha === head),
                )
                .sort((a, b) => (`${a.created_at || ""}|${a.id}` < `${b.created_at || ""}|${b.id}` ? 1 : -1));
            // 只看同一 head 最近一次运行：更新的失败或还在跑的运行不能被更早的成功盖过
            const latest = mine[0];
            const what = filesTruncated
                ? "文件列表被截断"
                : `改到 ${hits.slice(0, 5).join("、")}${hits.length > 5 ? ` 等 ${hits.length} 个路径` : ""}`;
            const how = strict
                ? `在 PR 分支上触发，改了 build.yml 时别的分支上的运行用的是旧定义，不算：gh workflow run build.yml --ref <PR 分支> -f ref=${head}`
                : `gh workflow run build.yml --ref <PR 分支> -f ref=${head}`;
            if (latest && !runVerdict(latest))
                add("manual-build", true, `${what}；当前 head 最近一次手动构建 ${latest.id} 成功`);
            else
                add(
                    "manual-build",
                    false,
                    `${what}，要对当前 head 手动构建一次（${how}）：${
                        latest
                            ? `最近一次 ${latest.id} ${runVerdict(latest)}`
                            : "没有查到当前 head 的手动构建（在别的分支上触发的只查最近 100 条）"
                    }`,
                );
        }
    }

    // 评论清单
    const threadOf = new Map();
    for (const t of threads?.nodes || [])
        for (const c of t.comments?.nodes || []) threadOf.set(String(c.databaseId), t);
    const comments = [];
    const push = (kind, c, disposition, needsHuman = false) =>
        comments.push({
            kind,
            id: c.id ?? c.databaseId,
            author: c.user?.login ?? c.author?.login ?? "?",
            at: c.created_at ?? c.submitted_at ?? null,
            disposition,
            needsHuman,
            text: oneLine(c.body),
        });
    const classify = (c, bot, whenBot) => {
        const login = c.user?.login;
        if (login === ME) return ["own", false];
        if (isBot(c.user) || bot) return whenBot();
        return ["external：不是 DLsnows 也不是 bot，交给用户", true];
    };
    for (const c of issueComments) {
        const hm = c.user?.login === BOT_AUTHOR ? headMark(c.body) : null;
        const [d, n] = classify(c, false, () =>
            hm
                ? [
                      `bot-summary（${hm.bot}，${hm.sha === head ? "当前 head" : `旧 head ${hm.sha.slice(0, 7)}`}）`,
                      false,
                  ]
                : ["bot 评论：读完并回应，汇总里没开 thread 的意见也要处理", true],
        );
        push("issue-comment", c, d, n);
    }
    for (const c of reviewComments) {
        const t = threadOf.get(String(c.id));
        const [d, n] = classify(c, false, () =>
            t
                ? [t.isResolved ? "thread 已 resolved" : "thread 未 resolved", !t.isResolved]
                : ["bot 行内评论，没找到所属 thread", true],
        );
        push(
            "review-comment",
            c,
            c.user?.login === ME && t ? (t.isResolved ? "own（thread 已 resolved）" : "own（thread 未 resolved）") : d,
            n,
        );
    }
    for (const r of reviews) {
        const [d, n] = classify(r, false, () => [`review ${r.state}`, !!(r.body || "").trim()]);
        push("review", r, d, n);
    }
    const ready = checks.every((c) => c.ok);
    return { ready, head, base: pr.base, checks, needsHuman: comments.filter((c) => c.needsHuman).length, comments };
}

// ---------- 本地 gates 结果

/**
 * 找当前 head 的 gates 结果：--gates 给的是文件就直接读，给的是目录（或缺省的 MICIRI_LOG_DIR、本工作树的 build/gates）
 * 就读其中的 gates-<head>.json。返回 { data, from } 或 { problem }；读不出来的文件报原因，不当作没跑过。
 * 原因里不写路径：这段文字可能被贴到 PR 上。
 */
export function readGates(
    head,
    { gatesArg, env = process.env, root = ROOT, read = (f) => fs.readFileSync(f, "utf8") } = {},
) {
    const name = `gates-${head}.json`;
    const dirs = gatesArg ? [gatesArg] : [env.MICIRI_LOG_DIR, path.join(root, "build", "gates")].filter(Boolean);
    for (const d of dirs) {
        let file = null;
        try {
            if (gatesArg && fs.statSync(d).isFile()) file = d;
            else if (fs.statSync(path.join(d, name)).isFile()) file = path.join(d, name);
        } catch {
            continue;
        }
        let text;
        try {
            text = read(file);
        } catch (e) {
            // fs 的 message 带完整路径，只取错误码
            return { problem: `gates 结果读不出来：${e.code || "读文件失败"}` };
        }
        try {
            const data = JSON.parse(text.replace(/^\uFEFF/, ""));
            if (!data || typeof data !== "object" || Array.isArray(data))
                return { problem: "gates 结果不是 JSON 对象" };
            return { data, from: gatesArg ? "--gates" : d === env.MICIRI_LOG_DIR ? "MICIRI_LOG_DIR" : "build/gates" };
        } catch (e) {
            return { problem: `gates 结果读不出来：${e.message}` };
        }
    }
    const where = gatesArg ? "--gates 指的位置" : "MICIRI_LOG_DIR 与本工作树的 build/gates";
    return {
        problem: `缺当前 head 的 gates 结果 ${name}（找过 ${where}）：在 PR head 上跑 pwsh scripts/gates.ps1，或用 --gates 指向结果文件或目录`,
    };
}

// ---------- 取数（gh）

function gh(args, { input } = {}) {
    return execFileSync("gh", args, {
        encoding: "utf8",
        input,
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["pipe", "pipe", "pipe"],
    });
}
const ndjson = (text) =>
    text
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => JSON.parse(l));
// 每个元素用 @json 转成一行紧凑 JSON：gh 的 --jq 对字符串原样输出，所以评论正文里的换行被转义后仍只占一行
const pages = (route, jq = ".[] | @json") => ndjson(gh(["api", "--paginate", route, "--jq", jq]));

const THREADS_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
reviewThreads(first:100){pageInfo{hasNextPage} nodes{isResolved isOutdated comments(first:100){nodes{databaseId author{login}}}}}}}}`;

/** 两个提交在 GitHub 上的比较：{ status, mergeBase }；取不到返回 null。 */
function compare(repo, a, b) {
    try {
        return JSON.parse(
            gh([
                "api",
                `repos/${repo}/compare/${a}...${b}`,
                "--jq",
                "{status: .status, mergeBase: .merge_base_commit.sha}",
            ]),
        );
    } catch {
        return null;
    }
}

/** gates 基线与当前 base 的关系：基线在 base 的历史上吗；它与 head 的共同祖先、head 与 base tip 的共同祖先各是什么。 */
export function fetchAncestry(repo, base, head, baseSha) {
    if (!SHA40.test(baseSha || "") || !/^[\w./-]+$/.test(base)) return null;
    let tip;
    try {
        tip = gh(["api", `repos/${repo}/git/ref/heads/${base}`, "--jq", ".object.sha"]).trim();
    } catch {
        return null;
    }
    const line = compare(repo, baseSha, tip);
    const gb = compare(repo, baseSha, head);
    const pb = compare(repo, tip, head);
    if (!line || !gb || !pb) return null;
    return {
        baseTip: tip,
        onLine: line.status === "ahead" || line.status === "identical",
        gatesBase: gb.mergeBase,
        prBase: pb.mergeBase,
    };
}

/** build.yml 的手动运行：按 head_sha 取一页，再取最近一页（在别的分支上触发、ref 输入填 head 的运行 head_sha 不同）。 */
function fetchDispatchRuns(repo, head) {
    const runs = (q) =>
        ndjson(gh(["api", `repos/${repo}/actions/workflows/build.yml/runs?${q}`, "--jq", ".workflow_runs[] | @json"]));
    try {
        const all = [
            ...runs(`event=workflow_dispatch&head_sha=${head}&per_page=100`),
            ...runs("event=workflow_dispatch&per_page=100"),
        ];
        return [...new Map(all.map((r) => [r.id, r])).values()];
    } catch {
        return null;
    }
}

export function fetchAll(repo, number, { gatesArg } = {}) {
    const who = gh(["api", "user", "--jq", ".login"]).trim();
    if (who !== ME)
        throw new Error(
            `gh 当前账号是 ${who || "?"}，不是 ${ME}；不切换账号，请用 GH_TOKEN 只给这条命令传 DLsnows 的 token`,
        );
    const raw = JSON.parse(gh(["api", `repos/${repo}/pulls/${number}`]));
    const [owner, name] = repo.split("/");
    let threads = null;
    try {
        const q = JSON.parse(
            gh([
                "api",
                "graphql",
                "-f",
                `query=${THREADS_QUERY}`,
                "-F",
                `owner=${owner}`,
                "-F",
                `name=${name}`,
                "-F",
                `number=${number}`,
            ]),
        );
        const rt = q.data.repository.pullRequest.reviewThreads;
        threads = { nodes: rt.nodes, truncated: rt.pageInfo.hasNextPage };
    } catch {
        threads = null;
    }
    const head = raw.head.sha;
    const files = pages(`repos/${repo}/pulls/${number}/files?per_page=100`);
    const gates = readGates(head, { gatesArg });
    const hits = changedPaths(files).some((p) => DISPATCH_PATHS.some((r) => r.test(p)));
    // GitHub 的 PR 文件列表最多给 3000 个
    const filesTruncated = files.length >= 3000;
    return {
        pr: { number: Number(number), head, base: raw.base.ref, state: raw.state, draft: raw.draft },
        files,
        filesTruncated,
        tierRules: JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/lib/tier-rules.json"), "utf8")),
        gates: gates.data ? gates : null,
        gatesProblem: gates.problem || "",
        ancestry: gates.data ? fetchAncestry(repo, raw.base.ref, head, gates.data.baseSha) : null,
        dispatchRuns: hits || filesTruncated ? fetchDispatchRuns(repo, head) : [],
        issueComments: pages(`repos/${repo}/issues/${number}/comments`),
        reviewComments: pages(`repos/${repo}/pulls/${number}/comments`),
        reviews: pages(`repos/${repo}/pulls/${number}/reviews`),
        threads,
        checkRuns: pages(`repos/${repo}/commits/${head}/check-runs`, ".check_runs[] | @json"),
        // 在 check 之后取：两次请求之间新开始的运行也看得到
        workflowRuns: pages(
            `repos/${repo}/actions/runs?head_sha=${head}&per_page=100`,
            ".workflow_runs[] | {id, path, status, run_started_at} | @json",
        ),
        required: JSON.parse(fs.readFileSync(path.join(ROOT, ".github/required-checks.json"), "utf8")),
    };
}

// ---------- 自测

export function selfTest() {
    const HEAD = "a".repeat(40);
    const OLD = "b".repeat(40);
    const AGENT = "pr-agent-claude / pr-agent";
    const ROUTE = "pr-agent-claude / route";
    const LATER = "2026-01-01T00:01:01Z";
    const summary = (sha, footer = "<!-- miciri-review v1 red=0 important=0 suggest=2 -->", login = BOT_AUTHOR) => ({
        id: 1,
        user: { login, type: login.endsWith("[bot]") ? "Bot" : "User" },
        created_at: "2026-01-01T00:00:00Z",
        body: `<!-- miciri-review-head sha=${sha} bot=claude -->\n审查对象\n\n## 摘要\n无\n\n${footer}`,
    });
    const run = (name, conclusion = "success", status = "completed", t = "2026-01-01T00:01:00Z", id = 1) => ({
        id,
        name,
        status,
        conclusion,
        started_at: t,
    });
    const BASE = "c".repeat(40);
    const RULES = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/lib/tier-rules.json"), "utf8"));
    const gatesJson = (over = {}) => ({
        sha: HEAD,
        base: "origin/feature/v1",
        baseSha: BASE,
        autoTier: "Quick",
        cardTier: "",
        minTier: "Quick",
        tier: "Quick",
        dirty: false,
        pass: 7,
        fail: 0,
        skip: 1,
        flaky: 0,
        exit: 0,
        gates: [{ id: "G2b", status: "SKIP" }],
        ...over,
    });
    const dispatchRun = (over = {}) => ({
        id: 42,
        event: "workflow_dispatch",
        path: BUILD_WORKFLOW,
        status: "completed",
        conclusion: "success",
        head_sha: HEAD,
        display_title: `Build & Validate workflow_dispatch ${HEAD}`,
        created_at: "2026-01-01T00:02:00Z",
        ...over,
    });
    const green = () => ({
        pr: { number: 3, head: HEAD, base: "feature/v1" },
        files: [{ filename: "docs/x.md", status: "modified" }],
        filesTruncated: false,
        tierRules: RULES,
        gates: { data: gatesJson(), from: "build/gates" },
        gatesProblem: "",
        ancestry: { baseTip: BASE, onLine: true, gatesBase: BASE, prBase: BASE },
        dispatchRuns: [],
        issueComments: [summary(HEAD)],
        reviewComments: [],
        reviews: [],
        threads: { nodes: [{ isResolved: true, comments: { nodes: [{ databaseId: 7 }] } }], truncated: false },
        checkRuns: ["branch-gate", "clang-format", "docs-truth", "compliance"].map((n) => run(n)).concat(run(AGENT)),
        required: {
            "feature-lines": { contexts: ["branch-gate", "clang-format", "docs-truth", "compliance"] },
            dev: { contexts: ["branch-gate"] },
        },
    });
    const mut = (f) => {
        const x = green();
        f(x);
        return x;
    };
    const failedIds = (x) =>
        evaluate(x)
            .checks.filter((c) => !c.ok)
            .map((c) => c.id);
    const bad = (label, x, id) => ({ label, bad: true, passed: failedIds(x).includes(id) && !evaluate(x).ready });
    const good = (label, x, pred = (e) => e.ready) => ({ label, bad: false, passed: pred(evaluate(x)) });
    const touch = (x, ...names) => (x.files = names.map((filename) => ({ filename, status: "modified" })));
    const needBuild = (x) => touch(x, "cmake/Miciri.cmake");
    // 给 names 里的 check 填上所属运行 100，再列出这个 head 上的运行
    const COMPLIANCE = ".github/workflows/compliance.yml";
    const wf = (id, status = "completed", path = COMPLIANCE, t = "2026-01-01T00:00:30Z") => ({
        id,
        path,
        status,
        run_started_at: t,
    });
    const owned = (names, ...workflowRuns) =>
        mut((x) => {
            x.workflowRuns = workflowRuns;
            for (const r of x.checkRuns)
                if (names.includes(r.name)) r.details_url = "https://github.com/o/r/actions/runs/100/job/5";
        });
    const says = (label, x, id, re) => ({
        label,
        bad: true,
        passed: evaluate(x).checks.some((c) => c.id === id && !c.ok && re.test(c.detail)),
    });
    const cases = [
        good("全绿 ready", green()),
        good("check 所属的运行已结束，没有更新的运行", owned(["compliance"], wf(100))),
        says(
            "同一个 workflow 更新的运行还没结束：旧的成功不算",
            owned(["compliance"], wf(100), wf(101, "queued")),
            "required-checks",
            /compliance：未完成（.*运行 101 还没结束/,
        ),
        says(
            "pr-agent 的旧成功同样不算",
            owned([AGENT], wf(100), wf(101, "in_progress")),
            "pr-agent",
            /运行 101 还没结束/,
        ),
        says(
            "更新的运行不紧挨着：中间一次已结束，最新一次没结束",
            owned(["compliance"], wf(102, "in_progress"), wf(101), wf(100)),
            "required-checks",
            /运行 102 还没结束/,
        ),
        good("更新的运行也结束了：取现有的结果", owned(["compliance"], wf(100), wf(101))),
        good("更早的运行没结束：不影响", owned(["compliance"], wf(99, "in_progress"), wf(100))),
        good(
            "别的 workflow 有更新的运行没结束：不影响",
            owned(["compliance"], wf(100), wf(101, "in_progress", ".github/workflows/build.yml")),
        ),
        says(
            "同一次运行在 check 之后又重跑，还没结束",
            owned(["compliance"], wf(100, "queued", COMPLIANCE, "2026-01-01T00:05:00Z")),
            "required-checks",
            /运行 100 还没结束/,
        ),
        good("同一次运行里别的 job 没结束，这个 check 是本次的：不影响", owned(["compliance"], wf(100, "in_progress"))),
        good(
            "重跑已结束：取现有的结果",
            owned(["compliance"], wf(100, "completed", COMPLIANCE, "2026-01-01T00:05:00Z")),
        ),
        says(
            "所属的运行不在列表里：核对不了，不算通过",
            owned(["compliance"]),
            "required-checks",
            /查不到它所属的运行 100/,
        ),
        bad(
            "没有 bot 总结",
            mut((x) => (x.issueComments = [])),
            "bot-footer",
        ),
        bad(
            "总结针对旧 head",
            mut((x) => (x.issueComments = [summary(OLD)])),
            "bot-footer",
        ),
        bad(
            "red=1",
            mut((x) => (x.issueComments = [summary(HEAD, "<!-- miciri-review v1 red=1 important=0 suggest=0 -->")])),
            "bot-footer",
        ),
        bad(
            "important=2",
            mut((x) => (x.issueComments = [summary(HEAD, "<!-- miciri-review v1 red=0 important=2 suggest=0 -->")])),
            "bot-footer",
        ),
        bad(
            "尾注不在末行",
            mut((x) => (x.issueComments = [{ ...summary(HEAD), body: `${summary(HEAD).body}\n\n多余的一行` }])),
            "bot-footer",
        ),
        bad(
            "非 bot 账号伪造总结",
            mut((x) => (x.issueComments = [summary(HEAD, undefined, "someone")])),
            "bot-footer",
        ),
        bad(
            "pr-agent 缺",
            mut((x) => (x.checkRuns = x.checkRuns.filter((r) => !/pr-agent/.test(r.name)))),
            "pr-agent",
        ),
        bad(
            "pr-agent 进行中",
            mut(
                (x) =>
                    (x.checkRuns = x.checkRuns.map((r) =>
                        /pr-agent/.test(r.name) ? run(r.name, null, "in_progress") : r,
                    )),
            ),
            "pr-agent",
        ),
        bad(
            "pr-agent 失败",
            mut((x) => (x.checkRuns = x.checkRuns.map((r) => (/pr-agent/.test(r.name) ? run(r.name, "failure") : r)))),
            "pr-agent",
        ),
        bad(
            "pr-agent 被跳过不算",
            mut((x) => (x.checkRuns = x.checkRuns.map((r) => (/pr-agent/.test(r.name) ? run(r.name, "skipped") : r)))),
            "pr-agent",
        ),
        good(
            "同一个 workflow 的 route 被跳过、开始得更晚，不影响",
            mut((x) => x.checkRuns.push(run(ROUTE, "skipped", "completed", LATER, 2))),
        ),
        bad(
            "审查 job 被跳过，route 更晚且成功也不算",
            mut((x) => {
                x.checkRuns = x.checkRuns.map((r) => (r.name === AGENT ? run(AGENT, "skipped") : r));
                x.checkRuns.push(run(ROUTE, "success", "completed", LATER, 2));
            }),
            "pr-agent",
        ),
        bad(
            "只有 route，没有审查 job",
            mut((x) => (x.checkRuns = x.checkRuns.map((r) => (r.name === AGENT ? run(ROUTE) : r)))),
            "pr-agent",
        ),
        good(
            "审查 job 先被跳过（draft），后来那次成功",
            mut((x) => {
                x.checkRuns = x.checkRuns.map((r) => (r.name === AGENT ? run(AGENT, "skipped") : r));
                x.checkRuns.push(run(AGENT, "success", "completed", LATER, 2));
            }),
        ),
        bad(
            "审查 job 先成功，后来那次被跳过",
            mut((x) => x.checkRuns.push(run(AGENT, "skipped", "completed", LATER, 2))),
            "pr-agent",
        ),
        bad(
            "有未 resolved 的 thread",
            mut((x) => x.threads.nodes.push({ isResolved: false, comments: { nodes: [] } })),
            "threads-resolved",
        ),
        bad(
            "thread 要翻页",
            mut((x) => (x.threads.truncated = true)),
            "threads-resolved",
        ),
        bad(
            "取不到 thread",
            mut((x) => (x.threads = null)),
            "threads-resolved",
        ),
        bad(
            "必需检查缺一个",
            mut((x) => (x.checkRuns = x.checkRuns.filter((r) => r.name !== "compliance"))),
            "required-checks",
        ),
        bad(
            "必需检查失败",
            mut((x) => (x.checkRuns = x.checkRuns.map((r) => (r.name === "docs-truth" ? run(r.name, "failure") : r)))),
            "required-checks",
        ),
        bad(
            "必需检查进行中",
            mut(
                (x) =>
                    (x.checkRuns = x.checkRuns.map((r) =>
                        r.name === "branch-gate" ? run(r.name, null, "queued") : r,
                    )),
            ),
            "required-checks",
        ),
        bad(
            "base 没有对应条目",
            mut((x) => (x.pr.base = "hotfix/x")),
            "required-checks",
        ),
        good(
            "同名重跑，最近一次成功",
            mut((x) => x.checkRuns.push(run("compliance", "failure", "completed", "2025-12-31T00:00:00Z", 0))),
        ),
        bad(
            "同名重跑，最近一次失败",
            mut((x) => x.checkRuns.push(run("compliance", "failure", "completed", "2026-01-02T00:00:00Z", 9))),
            "required-checks",
        ),
        good(
            "外部评论不改变 ready，但标成需要人看",
            mut((x) => x.issueComments.push({ id: 5, user: { login: "stranger", type: "User" }, body: "hi" })),
            (e) => e.ready && e.comments.some((c) => c.needsHuman && /^external/.test(c.disposition)),
        ),
        good(
            "bot 评论列出且标成要读",
            mut((x) =>
                x.issueComments.push({ id: 6, user: { login: "qodo-merge-pro[bot]", type: "Bot" }, body: "建议" }),
            ),
            (e) => e.comments.some((c) => c.id === 6 && c.needsHuman),
        ),
        good(
            "DLsnows 的评论是 own",
            mut((x) => x.issueComments.push({ id: 8, user: { login: ME, type: "User" }, body: "处置" })),
            (e) => e.comments.some((c) => c.id === 8 && c.disposition === "own" && !c.needsHuman),
        ),
        good(
            "行内评论对应 resolved 的 thread",
            mut((x) => x.reviewComments.push({ id: 7, user: { login: "bot[bot]", type: "Bot" }, body: "x" })),
            (e) =>
                e.comments.some(
                    (c) => c.kind === "review-comment" && c.disposition === "thread 已 resolved" && !c.needsHuman,
                ),
        ),
        // 5. 本地 gates
        bad(
            "缺 gates 结果",
            mut((x) => ((x.gates = null), (x.gatesProblem = "缺当前 head 的 gates 结果"))),
            "local-gates",
        ),
        bad(
            "gates 结果的 sha 不是当前 head（head 过期）",
            mut((x) => (x.gates.data.sha = OLD)),
            "local-gates",
        ),
        bad(
            "gates 的基线不是 origin/<base>",
            mut((x) => (x.gates.data.base = "origin/feature/v2")),
            "local-gates",
        ),
        bad(
            "改 src/ 却只跑了 Quick（档位偏低）",
            mut((x) => touch(x, "src/core/level/Level.cpp")),
            "local-gates",
        ),
        bad(
            "大小写混写的 Src/ 也要 Standard",
            mut((x) => touch(x, "Src/Core/Level.cpp")),
            "local-gates",
        ),
        bad(
            "把 src/ 的文件改名挪进 docs/ 也要 Standard",
            mut(
                (x) =>
                    (x.files = [
                        { filename: "docs/Level.md", previous_filename: "src/core/Level.cpp", status: "renamed" },
                    ]),
            ),
            "local-gates",
        ),
        good(
            "改 src/、gates 跑的是 Standard",
            mut((x) => (touch(x, "src/core/level/Level.cpp"), (x.gates.data.tier = "Standard"))),
        ),
        bad(
            "改 workflow 要 Full，gates 跑的是 Standard",
            mut((x) => (touch(x, ".github/workflows/format.yml"), (x.gates.data.tier = "Standard"))),
            "local-gates",
        ),
        bad(
            "卡片抬到 Standard，gates 却按 Quick 跑",
            mut((x) => (x.gates.data.cardTier = "Standard")),
            "local-gates",
        ),
        bad(
            "文件列表被截断时按 Full 要求",
            mut((x) => (x.filesTruncated = true)),
            "local-gates",
        ),
        bad(
            "取不到文件列表",
            mut((x) => (x.files = null)),
            "local-gates",
        ),
        bad(
            "gates 档位不认识",
            mut((x) => (x.gates.data.tier = "quick")),
            "local-gates",
        ),
        bad(
            "gates 没有 baseSha",
            mut((x) => delete x.gates.data.baseSha),
            "local-gates",
        ),
        bad(
            "核对不了基线",
            mut((x) => (x.ancestry = null)),
            "local-gates",
        ),
        bad(
            "基线不在当前 base 的历史上",
            mut((x) => (x.ancestry.onLine = false)),
            "local-gates",
        ),
        bad(
            "两边的共同祖先都取不到：两个空值相等不算核对过",
            mut((x) => (x.ancestry.gatesBase = x.ancestry.prBase = null)),
            "local-gates",
        ),
        bad(
            "子支线同步过 base，gates 还是同步前跑的",
            mut((x) => (x.ancestry.prBase = "d".repeat(40))),
            "local-gates",
        ),
        good(
            "base 往前走了、子支线没同步：共同祖先没变，不必重跑",
            mut((x) => (x.ancestry.baseTip = "d".repeat(40))),
        ),
        bad(
            "gates 一项也没通过",
            mut((x) => (x.gates.data.pass = 0)),
            "local-gates",
        ),
        bad(
            "gates 有 FAIL",
            mut((x) => ((x.gates.data.fail = 1), (x.gates.data.exit = 1))),
            "local-gates",
        ),
        bad(
            "gates exit 不是 0",
            mut((x) => (x.gates.data.exit = 1)),
            "local-gates",
        ),
        bad(
            "gates 跑在脏工作区上",
            mut((x) => (x.gates.data.dirty = true)),
            "local-gates",
        ),
        good("SKIP 列进说明、不挡合并", green(), (e) =>
            e.checks.some((c) => c.id === "local-gates" && c.ok && /G2b/.test(c.detail)),
        ),
        // 6. 手动构建
        good("只改文档不需要手动构建", green(), (e) => e.checks.some((c) => c.id === "manual-build" && c.ok)),
        good(
            "只改别的 workflow：Full 档，但不需要手动构建",
            mut((x) => (touch(x, ".github/workflows/format.yml"), (x.gates.data.tier = "Full"))),
        ),
        bad(
            "改 cmake/ 却没有手动构建",
            mut((x) => (needBuild(x), (x.gates.data.tier = "Full"))),
            "manual-build",
        ),
        good(
            "改 cmake/、当前 head 的手动构建成功",
            mut((x) => (needBuild(x), (x.gates.data.tier = "Full"), (x.dispatchRuns = [dispatchRun()]))),
        ),
        good(
            "在别的分支上触发、ref 输入填当前 head：按运行名认领",
            mut(
                (x) => (
                    needBuild(x),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [dispatchRun({ head_sha: BASE })])
                ),
            ),
        ),
        bad(
            "改了 build.yml，只有别的分支上触发的成功运行（跑的是旧定义）",
            mut(
                (x) => (
                    touch(x, ".github/workflows/build.yml"),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [dispatchRun({ head_sha: BASE })])
                ),
            ),
            "manual-build",
        ),
        good(
            "改了 build.yml，在 PR 分支上触发的手动构建成功",
            mut(
                (x) => (
                    touch(x, ".github/workflows/build.yml"),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [dispatchRun()])
                ),
            ),
        ),
        bad(
            "文件列表被截断，只有别的分支上触发的成功运行",
            mut(
                (x) => (
                    (x.filesTruncated = true),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [dispatchRun({ head_sha: BASE })])
                ),
            ),
            "manual-build",
        ),
        bad(
            "同一 head 先成功、后来又失败：不跨过新的失败",
            mut(
                (x) => (
                    needBuild(x),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [
                        dispatchRun(),
                        dispatchRun({ id: 43, conclusion: "failure", created_at: "2026-01-01T00:09:00Z" }),
                    ])
                ),
            ),
            "manual-build",
        ),
        good(
            "同一 head 先失败、后来成功",
            mut(
                (x) => (
                    needBuild(x),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [
                        dispatchRun({ id: 41, conclusion: "failure", created_at: "2026-01-01T00:01:00Z" }),
                        dispatchRun(),
                    ])
                ),
            ),
        ),
        bad(
            "只改 scripts/ci/mac.sh 也要手动构建",
            mut((x) => (touch(x, "scripts/ci/mac.sh"), (x.gates.data.tier = "Full"))),
            "manual-build",
        ),
        good(
            "base 是 dev：不要求本地 gates 与手动构建",
            mut(
                (x) => (
                    (x.pr.base = "dev"),
                    needBuild(x),
                    (x.gates = null),
                    (x.gatesProblem = "缺"),
                    (x.dispatchRuns = []),
                    (x.checkRuns = x.checkRuns.filter((r) => r.name !== "compliance"))
                ),
            ),
            (e) => e.ready && e.checks.filter((c) => /^(local-gates|manual-build)$/.test(c.id)).every((c) => c.ok),
        ),
        good(
            "档位偏低时提示用哪一档重跑",
            mut((x) => touch(x, "src/core/level/Level.cpp")),
            (e) => e.checks.some((c) => c.id === "local-gates" && !c.ok && /gates\.ps1 -Standard/.test(c.detail)),
        ),
        bad(
            "手动构建是旧 head 的",
            mut(
                (x) => (
                    needBuild(x),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [
                        dispatchRun({ head_sha: OLD, display_title: `Build & Validate workflow_dispatch ${OLD}` }),
                    ])
                ),
            ),
            "manual-build",
        ),
        bad(
            "运行名写的是别的提交，head_sha 碰巧相同也不算",
            mut(
                (x) => (
                    needBuild(x),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [dispatchRun({ display_title: `Build & Validate workflow_dispatch ${OLD}` })])
                ),
            ),
            "manual-build",
        ),
        bad(
            "手动构建失败",
            mut(
                (x) => (
                    needBuild(x),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [dispatchRun({ conclusion: "failure" })])
                ),
            ),
            "manual-build",
        ),
        bad(
            "手动构建还在跑",
            mut(
                (x) => (
                    needBuild(x),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [dispatchRun({ status: "in_progress", conclusion: null })])
                ),
            ),
            "manual-build",
        ),
        bad(
            "PR 触发的运行不算手动构建",
            mut(
                (x) => (
                    needBuild(x),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [dispatchRun({ event: "pull_request" })])
                ),
            ),
            "manual-build",
        ),
        bad(
            "别的 workflow 的手动运行不算",
            mut(
                (x) => (
                    needBuild(x),
                    (x.gates.data.tier = "Full"),
                    (x.dispatchRuns = [dispatchRun({ path: ".github/workflows/release.yml" })])
                ),
            ),
            "manual-build",
        ),
        bad(
            "取不到手动运行",
            mut((x) => (needBuild(x), (x.gates.data.tier = "Full"), (x.dispatchRuns = null))),
            "manual-build",
        ),
        bad(
            "把 cmake/ 下的文件改名挪走也要手动构建",
            mut(
                (x) => (
                    (x.files = [
                        { filename: "docs/old.cmake.md", previous_filename: "cmake/Old.cmake", status: "renamed" },
                    ]),
                    (x.gates.data.tier = "Full")
                ),
            ),
            "manual-build",
        ),
        ...dispatchPathCases(),
        ...readGatesCases(HEAD),
    ];
    return caseResult(cases);
}

/** DISPATCH_PATHS：要的命中、不要的不命中。 */
function dispatchPathCases() {
    const needs = (p) => DISPATCH_PATHS.some((r) => r.test(p));
    const yes = [
        "CMakeLists.txt",
        "src/plugin/CMakeLists.txt",
        "cmake/x.txt",
        "a/b.cmake",
        "src/mac/Bridge.mm",
        "scripts/ci/mac.sh",
        "scripts/ci/mac/pluginval-macos.sha256",
        "scripts/build.ps1",
        "CMakePresets.json",
        "src/macos/x.h",
        ".github/workflows/build.yml",
        ".github/workflows/release.yml",
        "packaging/win/setup.iss",
        "scripts/package.ps1",
        "scripts/package-common.psm1",
    ];
    const no = [
        ".github/workflows/format.yml",
        "scripts/gates.ps1",
        "scripts/lib/tier-rules.json",
        "src/core/level/Level.cpp",
        "scripts/packages/x.mjs",
        "docs/macros.md",
    ];
    return [
        ...yes.map((p) => ({ label: `要手动构建：${p}`, bad: true, passed: needs(p) })),
        ...no.map((p) => ({ label: `不要手动构建：${p}`, bad: false, passed: !needs(p) })),
    ];
}

/** readGates：在临时目录里放结果文件。 */
function readGatesCases(head) {
    const dir = makeTempDir("miciri-pr-merge-");
    try {
        const env = {};
        const missing = readGates(head, { gatesArg: dir, env });
        fs.writeFileSync(path.join(dir, `gates-${head}.json`), `\uFEFF${JSON.stringify({ sha: head, exit: 0 })}`);
        const inDir = readGates(head, { gatesArg: dir, env });
        const viaEnv = readGates(head, { env: { MICIRI_LOG_DIR: dir }, root: path.join(dir, "nowhere") });
        const other = path.join(dir, "other.json");
        fs.writeFileSync(other, "{ broken");
        const broken = readGates(head, { gatesArg: other, env });
        const denied = readGates(head, {
            gatesArg: other,
            env,
            read: (f) => {
                throw Object.assign(new Error(`EACCES: permission denied, open '${f}'`), { code: "EACCES" });
            },
        });
        return [
            {
                label: "readGates：没有结果文件报缺",
                bad: true,
                passed: !!missing.problem && !/[A-Za-z]:\\/.test(missing.problem),
            },
            {
                label: "readGates：目录里的 gates-<head>.json（带 BOM）读得出",
                bad: false,
                passed: inDir.data?.sha === head,
            },
            { label: "readGates：缺省读 MICIRI_LOG_DIR", bad: false, passed: viaEnv.from === "MICIRI_LOG_DIR" },
            {
                label: "readGates：坏 JSON 报读不出来，不当作没跑过",
                bad: true,
                passed: /读不出来/.test(broken.problem || ""),
            },
            {
                label: "readGates：读文件出错只报错误码，不带本机路径",
                bad: true,
                passed: /EACCES/.test(denied.problem || "") && !denied.problem.includes(dir),
            },
        ];
    } finally {
        cleanupTempDir(dir);
    }
}

// ---------- CLI

function main(argv) {
    if (argv.includes("--self-test")) {
        const r = selfTest();
        for (const l of r.lines) console.error(l);
        console.log(r.ok ? `pr-merge 自测通过（坏样例 ${r.bad}，正例 ${r.good}）` : "pr-merge 自测未通过");
        return r.ok ? 0 : 1;
    }
    const arg = (f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
    if (argv[0] !== "check" || !/^\d+$/.test(arg("--pr") || "")) {
        console.error(
            "用法：pr-merge.mjs check --pr <n> [--repo <owner/name>] [--gates <文件或目录>] [--out <文件>] | --self-test",
        );
        return 2;
    }
    assertNodeVersion();
    try {
        const repo = arg("--repo") || "synchain-oss/miciri";
        const result = {
            repo,
            pr: Number(arg("--pr")),
            ...evaluate(fetchAll(repo, arg("--pr"), { gatesArg: arg("--gates") })),
        };
        const text = JSON.stringify(result, null, 2);
        if (arg("--out")) fs.writeFileSync(arg("--out"), `${text}\n`);
        else console.log(text);
        console.error(
            result.ready
                ? "READY：六项判据全过（评论仍要人逐条核对）"
                : `NOT READY：${result.checks
                      .filter((c) => !c.ok)
                      .map((c) => c.id)
                      .join("、")}`,
        );
        for (const c of result.checks.filter((x) => !x.ok)) console.error(`  ${c.id}：${c.detail}`);
        return result.ready ? 0 : 1;
    } catch (e) {
        console.error(`pr-merge 出错：${e.message}`);
        return 2;
    }
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));

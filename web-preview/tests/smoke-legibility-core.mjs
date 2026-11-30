// SPDX-License-Identifier: GPL-3.0-or-later
//
// 小字可读性判读（不需要浏览器）：smallTextProblems 与 pillProblems 对正例给空表，对坏样例报出那一条；
// 再核对 tokens.css 里真有 --fw-ui，并且比 400 重。页面里的实际采集由 smoke-shell-page、smoke-flow-page
// 与 smoke-report-page 在各个状态下跑。
//
// 用法：node web-preview/tests/smoke-legibility-core.mjs [仓库根]

import { createRun, repoRoot } from "./lib/harness.mjs";
import { readText } from "./lib/files.mjs";
import { SMALL_TEXT_MAX_PX, pillProblems, smallTextProblems } from "./lib/legibility.mjs";

const ROOT = repoRoot();
const run = createRun("小字可读性判读");

const item = (size, weight, sig = "span.sc-eyebrow") => ({ sig, text: "输入", size, weight });

// ① 小字字重
run.eq(
    smallTextProblems({ token: "500", items: [item(9.5, 500), item(11.5, 600), item(13, 400), item(12, 400)] }),
    [],
    "正例：小字都不低于 --fw-ui，12px 以上的字不受约束",
);
run.eq(
    smallTextProblems({ token: "500", items: [item(9.5, 400), item(13, 400)] }).length,
    1,
    "反例：9.5px、400 的小标应当报，且只报它",
);
run.eq(
    smallTextProblems({ token: "500", items: [item(SMALL_TEXT_MAX_PX, 400)] }).length,
    1,
    "反例：正好在上限的字号也算小字",
);
run.eq(smallTextProblems({ token: "500", items: [item(11.6, 400)] }), [], "正例：比上限大的字号不算小字");
run.check(
    smallTextProblems({ token: "", items: [item(9.5, 500)] })[0]?.includes("--fw-ui"),
    "反例：读不到 --fw-ui（token 被删）要报",
);
run.eq(smallTextProblems({ token: "300", items: [] }).length, 1, "反例：--fw-ui 比 400 还轻也要报，否则判据形同虚设");

// ② 状态药丸
const ink = "color(srgb 0.208824 0.286471 0.261765)";
const slate = "rgba(255, 255, 255, 0.62)";
const pill = (o = {}) => ({ tone: "green", text: "信号正常", color: ink, ink, bg: slate, slate, ...o });
run.eq(pillProblems([pill()]), [], "正例：字色是语气墨、底色垫着 --slate-bg");
run.eq(
    pillProblems([pill({ color: "rgb(78, 122, 97)" })]).length,
    1,
    "反例：字色被按语气的规则盖成 --sem-green-ink 要报",
);
run.eq(pillProblems([pill({ bg: "rgba(120, 176, 142, 0.16)" })]).length, 1, "反例：底色没垫 --slate-bg 要报");
run.eq(
    pillProblems([pill(), pill({ tone: "amber", color: "rgb(94, 75, 33)", bg: "rgba(212, 176, 118, 0.16)" })]).length,
    2,
    "反例：两样都丢的药丸报两条，好的那个不报",
);

// tokens.css 里要有 --fw-ui，且是 400 以上的数字字重
const css = readText(ROOT, "web/shared/tokens.css").replace(/\/\*[\s\S]*?\*\//g, " ");
const decl = /--fw-ui\s*:\s*([^;]+);/.exec(css);
run.check(
    !!decl && Number(decl[1].trim()) > 400,
    `tokens.css 应声明比 400 重的 --fw-ui（实际 ${decl?.[1] ?? "没有"}）`,
);

run.finish();

// SPDX-License-Identifier: GPL-3.0-or-later
//
// 假桥与前端桥：mock 的快照形状必须与契约字段表逐项一致（字段与顺序）、回执按契约规则、
// createBridge 对缺名与拼错事件名要抛错。契约追加字段而 mock 没跟上时，这里先红。
//
// 用法：node web-preview/tests/smoke-bridge-mock.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { readText } from "./lib/files.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";

const ROOT = repoRoot();
const run = createRun("假桥与前端桥");
const at = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const api = await at("web/shared/bridge-api.js");
const { createMockBackend } = await at("web-preview/mock/backend.js");
const { buildSnapshot, fields } = await at("web-preview/mock/snapshot.js");
const { createBridge } = await at("web/shared/bridge.js");
const { EVIDENCE_LIMITS } = await at("web-preview/mock/evidence.js");
const { PHRASE_SCENES } = await at("web-preview/mock/phrase-fixtures.js");
const { STALE_SECTIONS } = await at("web-preview/mock/results.js");

// 对照原生 staleOnChange：增益与位置列出区段，房间使用 all.fill(true)。
const staleRules = readText(ROOT, "src/session/Session.cpp").split("SectionSet staleOnChange(")[1].split("\n}")[0];
const sectionNames = (source) =>
    [...source.matchAll(/Section::(\w+)/g)].map(([, name]) => name[0].toLowerCase() + name.slice(1)).sort();
for (const [kind, next] of [
    ["Gain", "Position"],
    ["Position", "Room"],
]) {
    const native = staleRules.split(`case core::ChangeKind::${kind}:`)[1].split(`case core::ChangeKind::${next}:`)[0];
    run.eq([...STALE_SECTIONS[kind.toLowerCase()]].sort(), sectionNames(native), `${kind} 过期规则与原生一致`);
}
run.check(
    staleRules.includes("all.fill(true)") &&
        JSON.stringify([...STALE_SECTIONS.room].sort()) === JSON.stringify([...api.RESULT_SECTIONS].sort()),
    "房间改动让全部结果区段过期",
);

// ---- 快照形状 ----
const snap = buildSnapshot({ lang: "en", uiScale: 0.8, layout: "stereo" });
run.eq(Object.keys(snap), api.SNAPSHOT_ROOT, "快照根的字段与顺序应与 SNAPSHOT_ROOT 一致");
run.eq(Object.keys(snap.device), api.SNAPSHOT_DEVICE, "device 的字段应与 SNAPSHOT_DEVICE 一致");
run.eq(Object.keys(snap.connect), api.SNAPSHOT_CONNECT, "connect 的字段应与 SNAPSHOT_CONNECT 一致");
run.eq(Object.keys(snap.steps), api.ENUM_STEP_ID, "steps 的键应是全部步骤");
for (const id of api.ENUM_STEP_ID)
    run.eq(Object.keys(snap.steps[id]), api.SNAPSHOT_STEP, `steps.${id} 的字段应与 SNAPSHOT_STEP 一致`);
run.eq(
    [snap.apiVersion, snap.lang, snap.uiScale, snap.device.layout],
    [api.BRIDGE_API_VERSION, "en", 0.8, "stereo"],
    "快照应带上调用方给的值",
);
run.eq(snap.results, {}, "没做过的步骤没有 results 的键");
for (const id of api.ENUM_STEP_ID) {
    run.check(api.ENUM_STEP_STATUS.includes(snap.steps[id].status), `steps.${id}.status 应是合法枚举`);
}
run.check(api.ENUM_SIGNAL_STATE.includes(snap.connect.signalState), "signalState 应是合法枚举");
// 反例：多一个或少一个字段都要抛错
let threw = false;
try {
    fields(["a", "b"], { a: 1 }, "x");
} catch {
    threw = true;
}
run.check(threw, "反例：缺字段应当抛错");
threw = false;
try {
    fields(["a"], { a: 1, b: 2 }, "x");
} catch {
    threw = true;
}
run.check(threw, "反例：多字段应当抛错");

// ---- 回执规则 ----
const resized = [];
const mock = createMockBackend({ uiScale: 1, onResize: (f) => resized.push(f) });
const pushed = [];
mock.addEventListener("miciri.state", (s) => pushed.push(s));
for (const name of api.BRIDGE_FUNCTIONS) run.check(typeof mock[name] === "function", `mock 应实现桥函数 ${name}`);

run.eq(await mock.setLang("de"), { ok: false, reason: "bad-lang" }, "不认识的语言回 bad-lang");
run.eq(await mock.setLang("fr-FR"), { ok: false, reason: "bad-lang" }, "带地区后缀的 fr-FR 不归一，回 bad-lang");
run.eq(await mock.setLang("FR"), { ok: false, reason: "bad-lang" }, "大写的 FR 不归一，回 bad-lang");
run.eq(await mock.setLang("fr"), { ok: true }, "setLang fr 应成功");
run.eq(pushed.at(-1).lang, "fr", "setLang fr 之后应推送带 fr 的快照");
run.eq(await mock.setLang("en"), { ok: true }, "setLang en 应成功");
run.eq(pushed.at(-1).lang, "en", "setLang 之后应推送新快照");
run.eq(await mock.setUiScale(0.7), { ok: false, reason: "bad-scale" }, "不在档位表的缩放回 bad-scale");
run.eq(await mock.commitUiScale(), { ok: false, reason: "no-pending" }, "没有待确认项时 commitUiScale 回 no-pending");
run.eq(await mock.setUiScale(0.8), { ok: true }, "setUiScale 0.8 应成功");
run.eq(
    [resized.at(-1), mock.hasPending(), pushed.at(-1).uiScale],
    [0.8, true, 0.8],
    "设置后应改窗口、记待确认、推快照",
);
run.eq(await mock.setUiScale(1), { ok: true }, "回到已提交的档位应成功");
run.eq(mock.hasPending(), false, "回到已提交的档位后待确认项应消失");
run.eq(await mock.commitUiScale(), { ok: false, reason: "no-pending" }, "回退之后不能再提交");
await mock.setUiScale(1.25);
run.eq(await mock.commitUiScale(), { ok: true }, "有待确认项时 commitUiScale 应成功");
run.eq([mock.committedScale(), mock.hasPending()], [1.25, false], "提交后已提交档位更新、待确认项清空");
run.eq(await mock.startStep("nope"), { ok: false, reason: "bad-step" }, "不认识的步骤回 bad-step");
run.eq(await mock.setMicType("ribbon"), { ok: false, reason: "bad-arg" }, "不认识的话筒类型回 bad-arg");
run.eq(await mock.setGuideSeen("yes"), { ok: false, reason: "bad-arg" }, "类型不符回 bad-arg");
const locked = createMockBackend({ scaleLocked: true });
run.eq(await locked.setUiScale(0.8), { ok: false, reason: "scale-locked" }, "缩放被锁时回 scale-locked");
run.check(
    mock.calls.every((c) => api.BRIDGE_FUNCTIONS.includes(c.name)),
    "calls 里只应有名表内的函数",
);

// ---- 导航状态（重开窗口回到上次的页面）：像处理器一样关窗不丢，校验与 NavState.h 相同 ----
{
    const nav = createMockBackend({});
    const pushedNav = [];
    nav.addEventListener("miciri.state", (s) => pushedNav.push(s));
    const first = await nav.requestInitialState();
    run.eq(
        first.nav,
        { page: "connect", retest: false, queue: [], armed: false, gainAck: null, dirSeen: false },
        "新实例的 nav：接通页，不是从报告发起的重测",
    );
    run.eq(Object.keys(first.nav), api.SNAPSHOT_NAV, "nav 的字段与顺序应与 SNAPSHOT_NAV 一致");
    run.eq(await nav.setNav({ page: "report" }), { ok: true }, "setNav 收下合法的页面");
    run.eq((await nav.requestInitialState()).nav.page, "report", "下一份快照带着页面上报的位置");
    run.eq(await nav.setNav({ page: "phrase" }), { ok: true }, "setNav 收下参考句页面");
    run.eq((await nav.requestInitialState()).nav.page, "phrase", "下一份快照带着参考句页面");
    run.eq(pushedNav.length, 0, "setNav 不推快照：页面是写的一方");
    run.eq(
        await nav.setNav({ page: "gain", retest: true, queue: ["quiet", "room"], armed: false }),
        { ok: true },
        "从报告发起的重测：当前页加队列",
    );
    run.eq(await nav.setNav({ page: "room", gainAck: 0 }), { ok: true }, "setNav 收下 gainAck：没测过增益时是 0");
    run.eq((await nav.requestInitialState()).nav.gainAck, 0, "gainAck 原样带回，0 不当成没有");
    run.eq(await nav.setNav({ page: "room", gainAck: null, dirSeen: false }), { ok: true }, "setNav 收下 null");
    run.eq((await nav.requestInitialState()).nav.gainAck, null, "gainAck 清掉");
    for (const bad of [-1, 1.5, "1", true, 2 ** 31, []])
        run.eq(
            await nav.setNav({ page: "room", gainAck: bad }),
            { ok: false, reason: "bad-arg" },
            `setNav 拒绝 gainAck：${JSON.stringify(bad)}`,
        );
    run.eq(await nav.setNav({ page: "direction", dirSeen: true }), { ok: true }, "setNav 收下 dirSeen");
    run.eq((await nav.requestInitialState()).nav.dirSeen, true, "dirSeen 原样带回");
    for (const bad of [null, 1, "true", []])
        run.eq(
            await nav.setNav({ page: "room", dirSeen: bad }),
            { ok: false, reason: "bad-arg" },
            `setNav 拒绝 dirSeen：${JSON.stringify(bad)}`,
        );
    run.eq((await nav.requestInitialState()).nav.dirSeen, true, "拒绝以后不改已记着的");
    await nav.setNav({ page: "direction" });
    run.eq((await nav.requestInitialState()).nav.dirSeen, false, "不带 dirSeen：没看过");
    await nav.setNav({ page: "gain", retest: true, queue: ["quiet", "room"], armed: false });
    nav.closeEditor();
    run.eq(
        (await nav.requestInitialState()).nav,
        { page: "gain", retest: true, queue: ["quiet", "room"], armed: false, gainAck: null, dirSeen: false },
        "关窗不丢：重开窗口的首份快照带着上次上报的位置",
    );
    const keep = nav.currentNav();
    const longName = "x".repeat(1000);
    const bad = {
        不认识的页面: { page: "settings" },
        页面不是字符串: { page: 3 },
        没有页面: { retest: false },
        超长的页面名: { page: longName },
        页面名多一个字符: { page: "g".repeat(17) },
        不是对象: "gain",
        空值: null,
        "retest 不是布尔": { page: "gain", retest: "true" },
        "armed 不是布尔": { page: "gain", retest: true, armed: 1 },
        "queue 不是数组": { page: "gain", retest: true, queue: "quiet" },
        队列里有不认识的步骤: { page: "gain", retest: true, queue: ["mixing"] },
        队列里有报告: { page: "gain", retest: true, queue: ["report"] },
        队列里有超长的名字: { page: "gain", retest: true, queue: [longName] },
        队列里有重复: { page: "gain", retest: true, queue: ["quiet", "quiet"] },
        队列里有当前页: { page: "gain", retest: true, queue: ["gain"] },
        队列里有接通: { page: "gain", retest: true, queue: ["connect"] },
        队列比步骤还长: {
            page: "gain",
            retest: true,
            queue: ["quiet", "room", "position", "direction", "quiet", "room"],
        },
        重测不能停在报告: { page: "report", retest: true },
        重测不能停在参考句: { page: "phrase", retest: true },
        没有重测却有队列: { page: "gain", queue: ["quiet"] },
        没有重测却是准备页等开始: { page: "gain", armed: true },
    };
    for (const [what, value] of Object.entries(bad))
        run.eq(await nav.setNav(value), { ok: false, reason: "bad-arg" }, `setNav 拒绝：${what}`);
    run.eq(await nav.setNav(), { ok: false, reason: "bad-arg" }, "setNav 没有参数回 bad-arg");
    run.eq(nav.currentNav(), keep, "被拒的 setNav 不改记着的位置");
}

// ---- 证据波形 ----
{
    const thr = JSON.parse(readText(ROOT, "thresholds.json")).session;
    run.eq(
        [EVIDENCE_LIMITS.hopMinS, EVIDENCE_LIMITS.cellsMax, EVIDENCE_LIMITS.eventsMax],
        [thr.evidence_hop_min_s.value, thr.evidence_cells_max.value, thr.evidence_events_max.value],
        "假证据的上限应与 thresholds.json 的 session 分组相等",
    );
    const ev = createMockBackend({});
    run.eq(await ev.getEvidence("nope"), { ok: false, reason: "bad-step" }, "getEvidence 不认识的步骤回 bad-step");
    run.eq(await ev.getEvidence("position"), { ok: false, reason: "no-evidence" }, "没做完过的步骤回 no-evidence");
    ev.sim.complete(["position", "gain"]);
    const snapNow = await ev.requestInitialState();
    run.eq(
        [snapNow.steps.position.runs, snapNow.steps.position.evidenceRev, snapNow.steps.quiet.evidenceRev],
        [1, 1, 0],
        "做完一步 runs 与 evidenceRev 各加 1，没做的仍是 0",
    );
    const got = await ev.getEvidence("position");
    run.eq(got.ok, true, "做完的步骤 getEvidence 应成功");
    const p = got.evidence;
    run.eq(Object.keys(got), ["ok", "evidence"], "回执是 {ok, evidence}");
    run.eq(Object.keys(p), api.EVIDENCE_PACK, "evidence 的字段应与 EVIDENCE_PACK 一致");
    run.eq(Object.keys(p.envelope), api.EVIDENCE_ENVELOPE, "envelope 的字段应与 EVIDENCE_ENVELOPE 一致");
    run.eq([p.stepId, p.rev], ["position", 1], "stepId 与 rev 应对上快照");
    const { hopSec, min, max } = p.envelope;
    run.check(
        min.length === max.length && min.length > 0 && min.length <= EVIDENCE_LIMITS.cellsMax,
        `包络 min、max 等长且不超过上限，实得 ${min.length}/${max.length}`,
    );
    run.check(
        hopSec >= Math.max(EVIDENCE_LIMITS.hopMinS, p.durationSec / EVIDENCE_LIMITS.cellsMax) - 1e-12 &&
            min.length * hopSec >= p.durationSec - 1e-9,
        "hopSec 不低于下限，格数盖住整段",
    );
    run.check(
        min.every(
            (v, i) => Number.isInteger(v) && Number.isInteger(max[i]) && v >= -1000 && max[i] <= 1000 && v <= max[i],
        ),
        "包络是 -1000..1000 的整数且每格 min ≤ max",
    );
    run.check(p.events.length > 0 && p.events.length <= EVIDENCE_LIMITS.eventsMax, "位置步有事件且不超过上限");
    run.check(
        p.events.every(
            (e) => Object.keys(e).join() === api.EVIDENCE_EVENT.join() && api.EVIDENCE_EVENT_KINDS.includes(e.kind),
        ),
        "每个事件的字段与种类都在名表里",
    );
    run.check(
        p.events.every(
            (e, i) => e.timeSec >= 0 && e.timeSec <= p.durationSec && (i === 0 || p.events[i - 1].timeSec <= e.timeSec),
        ),
        "事件在这一步的时长内且按时间排序",
    );
    run.eq([...new Set(p.events.map((e) => e.kind))].sort(), [...api.EVIDENCE_EVENT_KINDS].sort(), "三种事件都有");
    run.eq((await ev.getEvidence("gain")).evidence.events, [], "别的步骤没有这三种事件");
}

// ---- 前端桥 ----
const bridge = createBridge({ mockBackend: createMockBackend({}) });
run.eq([bridge.isPreview, typeof bridge.on], [true, "function"], "注入 mock 时应走预览分支");
for (const name of api.BRIDGE_FUNCTIONS) run.check(typeof bridge[name] === "function", `桥上应挂 ${name}`);
run.eq(await bridge.setLang("zh"), { ok: true }, "桥函数应原样透传回执");
threw = false;
try {
    bridge.on("miciri.nope", () => {});
} catch {
    threw = true;
}
run.check(threw, "订阅名表外的事件应当抛错");
const seen = [];
const be = createMockBackend({});
const b2 = createBridge({ mockBackend: be });
const off = b2.on("miciri.state", (s) => seen.push(s.lang));
await b2.setLang("en");
off();
await b2.setLang("zh");
run.eq(seen, ["en"], "事件应分发给订阅者，退订后不再收到");
const incomplete = createMockBackend({});
delete incomplete.showLicense;
let msg = "";
try {
    createBridge({ mockBackend: incomplete });
} catch (e) {
    msg = String(e.message);
}
run.check(msg.includes("showLicense"), `mock 缺函数时应抛错并列出缺失项，实得：${msg}`);
msg = "";
try {
    createBridge({});
} catch (e) {
    msg = String(e.message);
}
run.check(msg.includes("mock"), "既没有真宿主也没有 mock 时应抛错并给出指引");

// ---- 真宿主分支：JUCE 前端辅助脚本缺失时给出明确错误 ----
// 用 window 上的占位对象走真宿主分支；辅助脚本路径用 juceHelper 覆盖，测试不依赖 web/js/juce/ 是否已入库。
{
    const warn = console.warn;
    console.warn = () => {}; // 名表里有而占位对象没登记的函数会各告警一次，这里不关心
    globalThis.window = {
        __JUCE__: {
            backend: { addEventListener() {} },
            initialisationData: { __juce__functions: ["setLang"] },
        },
    };
    try {
        const missing = createBridge({ juceHelper: "../js/juce/__absent__.js" });
        run.eq(missing.isPreview, false, "有 native 函数登记时应走真宿主分支");
        let msg = "";
        try {
            await missing.setLang("en");
        } catch (e) {
            msg = String((e && e.message) || e);
        }
        run.check(
            msg.includes("JUCE 前端辅助脚本") && msg.includes("__absent__.js"),
            `辅助脚本缺失时，桥调用应给出点明文件的错误，实得：${msg || "（没有抛错）"}`,
        );
        // 正例：辅助脚本在位时调用原样转给 getNativeFunction
        const helper =
            "data:text/javascript,export const getNativeFunction = (n) => async (...a) => ({ ok: true, n, a });";
        const present = createBridge({ juceHelper: helper });
        run.eq(await present.setLang("en"), { ok: true, n: "setLang", a: ["en"] }, "辅助脚本在位时应转发调用");
    } finally {
        delete globalThis.window;
        console.warn = warn;
    }
}

// ---- 参考句对照假桥与场景夹具 ----
{
    const pm = createMockBackend({});
    run.eq(await pm.startPhraseCheck(), { ok: false, reason: "no-reference" }, "无参考时开始对照回 no-reference");
    run.eq(await pm.stopPhraseLoop(), { ok: false, reason: "no-phase" }, "未在循环中时结束循环回 no-phase");
    run.eq(await pm.startPhraseRef(), { ok: true }, "开始建参考成功");
    run.eq(await pm.startPhraseRef(), { ok: false, reason: "busy" }, "建参考中再开回 busy");
    run.eq(await pm.deletePhraseRef(), { ok: false, reason: "busy" }, "建参考中删参考回 busy");
    pm.sim.advance(1.4);
    run.eq(
        await pm.endPhase(),
        { ok: false, reason: "not-enough" },
        "扣除开头 silence_drop_s 和结尾 click_guard_s 后不足 1 s 时 endPhase 回 not-enough",
    );
    pm.sim.advance(0.4);
    run.eq(await pm.endPhase(), { ok: true }, "扣除两端点击保护后满 1 s 时 endPhase 结束第 1 遍");
    pm.sim.advance(2);
    run.eq(await pm.endPhase(), { ok: true }, "第 2 遍结束后完成建参考");
    const built = await pm.requestInitialState();
    run.eq(built.phrase.hasReference, true, "建参考两遍后 hasReference 为 true");
    run.eq(await pm.startPhraseCheck(), { ok: true }, "有参考后开始循环对照成功");
    for (let i = 1; i <= 3; i += 1) {
        pm.sim.advance(1.8);
        if (i === 2) await pm.reportChange("gain");
        run.eq(await pm.endPhase(), { ok: true }, `循环第 ${i} 遍结束成功`);
        const cur = await pm.requestInitialState();
        run.eq(cur.phrase.takeIndex, i, `循环第 ${i} 遍更新 takeIndex`);
        run.eq(cur.phrase.loopSeq, 1, "同一轮循环 loopSeq 保持 1");
        run.eq(cur.results.phrase.takeIndex, i, `循环第 ${i} 遍更新 results.phrase.takeIndex`);
        run.eq(cur.results.phrase.stale, i === 2, `只有报过改动的第 2 遍过期（当前第 ${i} 遍）`);
    }
    run.eq(await pm.stopPhraseLoop(), { ok: true }, "结束循环成功");
    const stopped = await pm.requestInitialState();
    run.eq(stopped.phrase.mode, "none", "结束循环后 mode 回到 none");
    run.eq(stopped.results.phrase.takeIndex, 3, "结束循环保留第 3 遍对照结果");
    // 新一轮循环的第 1 遍与旧循环的第 1 遍通过 loopSeq 区分；关窗停掉循环并保留结果
    run.eq(await pm.startPhraseCheck(), { ok: true }, "开启新一轮循环对照成功");
    pm.sim.advance(1.8);
    run.eq(await pm.endPhase(), { ok: true }, "新一轮循环第 1 遍结束成功");
    const loop2 = await pm.requestInitialState();
    run.eq([loop2.phrase.loopSeq, loop2.phrase.takeIndex], [2, 1], "新一轮循环第 1 遍 loopSeq 递增为 2");
    pm.closeEditor();
    const afterClose = await pm.requestInitialState();
    run.eq(afterClose.phrase.mode, "none", "关窗停掉进行中的对照循环");
    run.eq(afterClose.results.phrase.takeIndex, 1, "关窗后保留最近一遍对照结果");
    run.eq(await pm.deletePhraseRef(), { ok: true }, "删除参考成功");
    const cleared = await pm.requestInitialState();
    run.eq(cleared.phrase.hasReference, false, "删除参考后 hasReference 为 false");
    run.eq(cleared.results.phrase, undefined, "删除参考后清掉 results.phrase");

    await pm.startPhraseRef();
    for (let i = 1; i <= 2; i += 1) {
        pm.sim.advance(1.8);
        if (i === 1) await pm.reportChange("position");
        await pm.endPhase();
    }
    const changed = await pm.requestInitialState();
    run.eq(changed.phrase.hasReference, false, "建参考期间改动不保存参考");
    run.eq(changed.phrase.refError, "changed-during", "建参考失败快照给出改动原因");

    const requiredScenes = [
        "noRef",
        "buildingRefRound1",
        "refReady",
        "consistent",
        "different",
        "closer",
        "farther",
        "rejected",
        "unknownInsufficientPoints",
        "loopTake3",
    ];
    for (const name of requiredScenes) {
        const sc = PHRASE_SCENES[name]();
        run.eq(Object.keys(sc.phrase), api.SNAPSHOT_PHRASE, `场景 ${name} 的 phrase 字段符合 SNAPSHOT_PHRASE`);
        if (sc.results.phrase) {
            run.eq(
                Object.keys(sc.results.phrase),
                [...api.RESULT_PHRASE, ...api.RESULT_COMMON],
                `场景 ${name} 的 results.phrase 字段符合契约`,
            );
        }
    }
}

run.finish();

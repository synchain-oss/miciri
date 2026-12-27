// SPDX-License-Identifier: GPL-3.0-or-later
//
// 流程页与左栏输入卡的纯逻辑冒烟（不要浏览器）：
//   ① 假后端的档位边界与 thresholds.json 逐项相等（界面的区间、目标区间、文案里的数都从快照来，所以占位值不能漂）；
//   ② 步骤表：耳机麦没有方向步；“轻拍 3 次”是位置步表里独立的一行，源码里只有这一处提到它，删掉这一行就是删掉它；
//   ③ 接通页诊断、测试中视图（含五种重来、成功屏）、拍手槽位、结果页的数据模型；
//      一轮停下来算做完、取消还是作废（做过的步骤取消后原生恢复成 done，不能当成做完）；从报告发起的重测做完一步后去哪，
//      成功屏写的就是那里；预览的模拟取消时和插件一样恢复开始前的状态；
//   ④ 数字随快照走：改 bands，区间条、目标区间和建议里的数跟着变；
//   ⑤ 左栏：弹道、信号药丸的优先级、结果标记；
//   ⑥ 增益没过关：什么时候锁、“仍要继续”对哪次结果有效、哪些结论存疑（含增益调好之前测的）、警告的颜色、
//      存疑的结果页照常写结论、卡底写明原因；
//   ⑦ 反例：每一类检查都有一个会变红的坏样例。
//
// 用法：node web-preview/tests/smoke-flow-core.mjs [仓库根]

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { listFiles, readText } from "./lib/files.mjs";

const ROOT = repoRoot();
const run = createRun("流程页逻辑");
const at = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const flow = await at("web/app/flow/flow-core.js");
const api = await at("web/shared/bridge-api.js");
const meter = await at("web/app/meter/meter-core.js");
const { BANDS, buildSnapshot, PLAN_SEC, recommendedDistanceOf } = await at("web-preview/mock/snapshot.js");
const { resultsFor } = await at("web-preview/mock/results.js");
const { createFlowSim } = await at("web-preview/mock/flow-sim.js");
const thresholds = JSON.parse(readText(ROOT, "thresholds.json"));

// ---- ① 假后端的档位边界 = thresholds.json ----
const T = (section, name) => thresholds[section][name].value;
const WANT = {
    tpTooQuietDbfs: T("gain", "tp_too_quiet_below_dbfs"),
    tpQuietDbfs: T("gain", "tp_quiet_below_dbfs"),
    tpLoudDbfs: T("gain", "tp_loud_above_dbfs"),
    tpTooLoudDbfs: T("gain", "tp_too_loud_above_dbfs"),
    targetPeakDbfs: T("gain", "target_peak_dbfs"),
    clipAdviceDropDb: T("gain", "clip_advice_drop_db"),
    snrBadBelowDb: T("noise", "snr_bad_below_db"),
    snrGoodAboveDb: T("noise", "snr_good_above_db"),
    t20DryBelowS: T("reverb", "dry_below_s"),
    t20NormalBelowS: T("reverb", "normal_below_s"),
    t20BoomyBelowS: T("reverb", "boomy_below_s"),
    t20BandsHz: T("reverb", "bands_hz"),
    drResolutionDb: T("distance", "dr_resolution_db"),
    plosiveResolutionDb: T("distance", "plosive_resolution_db"),
    sibilanceResolutionDb: T("distance", "sibilance_resolution_db"),
    drModerateBelowDb: T("direct_ratio", "moderate_below_db"),
    drHeavyBelowDb: T("direct_ratio", "heavy_below_db"),
    plosiveModerateAboveDb: T("plosive", "moderate_above_db"),
    plosiveHeavyAboveDb: T("plosive", "heavy_above_db"),
    plosiveHeavyMinEvents: T("plosive", "heavy_min_events"),
    sibilanceModerateAboveDb: T("sibilance", "moderate_above_db"),
    sibilanceHeavyAboveDb: T("sibilance", "heavy_above_db"),
    clickModeratePerMin: T("click", "moderate_per_min"),
    clickHeavyPerMin: T("click", "heavy_per_min"),
    voiceHfRatioLackingDb: T("voice_bandwidth", "hf_ratio_boundary_db"),
    voiceSpectrumHz: T("voice_bandwidth", "spectrum_nominal_hz"),
};
const sorted = (o) =>
    Object.fromEntries(
        Object.keys(o)
            .sort()
            .map((k) => [k, o[k]]),
    );
run.eq(sorted(BANDS), sorted(WANT), "假后端的档位边界应与 thresholds.json 同名项逐项相等");
run.eq(Object.keys(WANT).sort(), Object.keys(BANDS).sort(), "bands 的每一项都要在对拍表里");

// ---- 造快照的小工具 ----
const snap = (patch = {}) => ({ ...buildSnapshot(), ...patch });
const withSteps = (s, status) => {
    for (const [id, st] of Object.entries(status)) s.steps[id] = { ...s.steps[id], status: st };
    return s;
};
const done = (s, ids) => {
    for (const id of ids) {
        s.steps[id].status = "done";
        Object.assign(s.results, resultsFor(id));
    }
    return s;
};

// ---- ② 步骤表 ----
run.eq(flow.visibleSteps(snap()), flow.STEP_IDS, "默认显示全部 6 步");
// 流程的先后：连接 → 指向（可选）→ 增益 → 底噪 → 房混 → 距离 → 报告。桥契约的 StepId 枚举（工程与回到上次页面存的）不动
run.eq(
    flow.STEP_IDS,
    ["connect", "direction", "gain", "quiet", "room", "position"],
    "步骤条的先后：指向紧跟在连接后面，在增益之前",
);
run.eq(
    api.ENUM_STEP_ID,
    ["connect", "gain", "quiet", "room", "position", "direction"],
    "桥契约的步骤枚举不随流程的先后动（存在工程里的是它）",
);
run.eq([...flow.STEP_IDS].sort(), [...api.ENUM_STEP_ID].sort(), "流程的步骤与桥契约的步骤是同一组");
run.eq(flow.visibleSteps(snap({ micType: "headset" })).includes("direction"), false, "耳机麦没有方向步");
// 接通的状态只看信号判断：接通观察每做完一轮都把接通记成 done，不管听到的是什么
const sig = (s, signalState, connectStatus = "done") => {
    s.connect.signalState = signalState;
    s.steps.connect.status = connectStatus;
    return s;
};
run.eq(flow.initialView(snap()), "connect", "没有任何结果时落在接通页");
run.eq(flow.initialView(sig(snap(), "ok")), "connect", "接通通过了、后面一步都没做：仍落在接通页");
run.eq(flow.initialView(sig(done(snap(), ["gain", "quiet"]), "ok")), "room", "落在第一个没做完的步骤");
run.eq(
    flow.initialView(sig(done(snap(), ["gain"]), "ok")),
    "quiet",
    "指向是可选的：没测过不算没做完，窗口不停在它上面",
);
run.eq(
    flow.initialView(sig(done(snap(), ["direction", "gain", "quiet", "room", "position"]), "ok")),
    "position",
    "全做完了落在最后一步（距离），不是指向",
);
{
    const stale = sig(done(snap(), ["direction", "gain"]), "ok");
    stale.steps.direction.status = "stale";
    run.eq(flow.initialView(stale), "direction", "测过的指向过期了：算没做完，落在它上面");
}
run.eq(
    flow.initialView(sig(done(snap(), ["gain"]), "very-low-noise")),
    "quiet",
    "信号极低（不挡开始）也算通过：落在第一个没做完的步骤",
);
for (const bad of ["all-zero-from-start", "all-zero-after-signal", "near-silence", "no-callback", "waiting"]) {
    run.eq(flow.initialView(sig(snap(), bad)), "connect", `接通做完一轮但信号是 ${bad}：再开窗落在接通页`);
    run.eq(
        flow.initialView(sig(done(snap(), ["gain", "quiet"]), bad)),
        "connect",
        `做过几步、信号现在是 ${bad}：再开窗也落在接通页`,
    );
}
const connectState = (signalState, connectStatus) => flow.stepState(sig(snap(), signalState, connectStatus), "connect");
run.eq(connectState("ok"), "done", "步骤条：信号正常的接通打勾");
run.eq(connectState("very-low-noise"), "done", "步骤条：信号极低也算通过");
run.eq(connectState("ok", "idle"), "done", "步骤条：信号正常就算通过，不看接通步自己的状态");
for (const bad of ["all-zero-from-start", "all-zero-after-signal", "near-silence", "no-callback"])
    run.eq(connectState(bad), "fail", `步骤条：${bad} 是失败，不打勾`);
run.eq(connectState("waiting", "idle"), "todo", "步骤条：还没听到声音是未做");
run.eq(
    flow.stepState(sig(done(snap(), ["gain"]), "waiting", "idle"), "connect"),
    "todo",
    "步骤条：后面的步骤做过，接通也不因此打勾",
);
const connectSum = (signalState, device = {}, c = {}) => {
    const s = sig(snap(), signalState);
    Object.assign(s.device, device);
    Object.assign(s.connect, c);
    return flow.peekSegments(s, "connect").map((g) => g.key);
};
run.eq(connectSum("ok"), ["flow.sum.connect"], "接通摘要：信号正常");
run.eq(connectSum("all-zero-from-start"), ["flow.dg.zero.t"], "接通摘要：全零时写诊断，不写信号正常");
run.eq(connectSum("all-zero-after-signal"), ["flow.dg.zero2.t"], "接通摘要：先有后零");
run.eq(connectSum("no-callback"), ["flow.dg.nocb.t"], "接通摘要：没收到音频");
run.eq(connectSum("very-low-noise"), ["flow.dg.low.t"], "接通摘要：信号极低");
run.eq(connectSum("near-silence"), ["flow.dg.zero.t"], "接通摘要：几乎没有声音，和全零同一句");
run.eq(connectSum("waiting"), ["flow.w.untested"], "连接摘要：还没测过");
run.eq(
    connectSum("ok", { layout: "stereo" }, { channelPrompt: "one-silent" }),
    ["flow.dg.st1.t"],
    "接通摘要：立体声一路无声写声道提示",
);
run.eq(
    connectSum("ok", { layout: "stereo" }, { channelPrompt: "identical" }),
    ["flow.sum.connect"],
    "接通摘要：两路相同不算问题，写信号正常",
);
run.eq(flow.neighbour(snap(), "position", 1), "report", "最后一步（距离）的下一页是报告");
run.eq(flow.neighbour(snap(), "connect", 1), "direction", "连接的下一页是指向");
run.eq(flow.neighbour(snap(), "direction", 1), "gain", "指向的下一页是增益（跳过指向也去增益）");
run.eq(flow.neighbour(snap(), "gain", -1), "direction", "增益的上一页是指向");
run.eq(flow.neighbour(snap({ micType: "headset" }), "connect", 1), "gain", "耳机麦没有指向：连接的下一页是增益");
run.eq(flow.neighbour(snap({ micType: "headset" }), "position", 1), "report", "耳机麦时位置步之后直接是报告");
run.eq(flow.neighbour(snap(), "connect", -1), null, "第一页没有上一页");

const clapRows = flow.POSITION_PHASES.filter((p) => p.id === "soft-clap");
run.eq(clapRows.length, 1, "位置步表里“轻拍 3 次”只有独立的一行");
// 界面代码（flow、meter）里只有位置步表一处；预览的流程模拟（web-preview/mock）模拟的是原生侧自己的阶段表，
// 不属于界面代码，但也扫进来，免得它悄悄多出一处而没人发现
const flowSrc = listFiles(ROOT, ["web/app/flow", "web/app/meter", "web-preview/mock"], [".js"])
    .filter((f) => !f.endsWith("-strings.js"))
    .map((f) => ({ f, src: readText(ROOT, f) }));
// 数“提到它的代码行”：一行表项里 id 和词条键各出现一次，只算一行；注释不算
const NL = String.fromCharCode(10);
const isComment = (l) => ["//", "*", "/*"].some((c) => l.trimStart().startsWith(c));
const codeLines = (src) => src.split(NL).filter((l) => !isComment(l));
const mentions = flowSrc.flatMap(({ f, src }) =>
    codeLines(src)
        .filter((l) => l.includes("soft-clap"))
        .map(() => f),
);
run.eq(
    [...mentions].sort(),
    ["web-preview/mock/flow-sim.js", "web/app/flow/flow-core.js"],
    "界面代码里只有位置步表那一行提到 soft-clap；预览模拟另有它自己的一行（模拟原生侧）",
);
run.eq(flow.prepModel(snap(), "position").how.length, flow.POSITION_PHASES.length, "准备页按表逐行列出阶段");

// ---- ③ 接通页诊断 ----
const conn = (c, device = {}) => {
    const s = snap();
    Object.assign(s.connect, c);
    Object.assign(s.device, device);
    return flow.connectModel(s);
};
run.eq(conn({ signalState: "waiting" }).mode, "first", "还没有声音是首次接通页");
run.eq(conn({ signalState: "ok" }).mode, "ok", "信号正常、单声道：正常接通页");
const nocb = conn({ signalState: "no-callback" });
run.check(
    nocb.mode === "nocb" && nocb.diag.tone === "red" && nocb.blocked && nocb.redBlock,
    "没收到音频：红色诊断，开始按钮不可用",
);
run.eq(conn({ signalState: "all-zero-from-start" }).mode, "zero", "全零（一开始）");
run.eq(conn({ signalState: "all-zero-after-signal" }).mode, "zero2", "全零（出过声之后）");
run.eq(conn({ signalState: "very-low-noise" }).diag.tone, "amber", "信号极低是琥珀色，仍可开始");
{
    const near = conn({ signalState: "near-silence" });
    run.eq(
        [near.mode, near.diag.tone, near.diag.t, near.diag.b, near.blocked, near.redBlock],
        ["near", "red", "flow.dg.zero.t", "flow.dg.near.b", true, true],
        "几乎没有声音：红色，标题同全零，正文另写，开始按钮不可用",
    );
    run.eq(
        near.seen,
        [
            ["flow.dg.l.cb", "flow.dg.v.normal"],
            ["flow.dg.l.lvl", "flow.dg.v.nosig"],
        ],
        "几乎没有声音：检测结果写音频流正常、电平没有信号",
    );
}
// 桥上每个信号状态都有自己的页面，以后追加的取值不会悄悄落回“还没有声音”；红色的几种听到声音后药丸与页面一起换
for (const signalState of api.ENUM_SIGNAL_STATE) {
    const s = snap();
    s.connect.signalState = signalState;
    run.eq(flow.connectModel(s).mode === "first", signalState === "waiting", `${signalState}：有对应的连接页`);
    run.eq(
        meter.signalPill(s, true).key === "sig.back",
        flow.connectModel(s, true).mode === "back",
        `${signalState}：听到声音后药丸与连接页一致`,
    );
}
// 上次检测是红色、电平表上现在有声音：连接页换成琥珀的“请重新检测”，锁照旧，步骤条照旧按上次检测
for (const signalState of ["no-callback", "all-zero-from-start", "all-zero-after-signal", "near-silence"]) {
    const s = snap();
    s.connect.signalState = signalState;
    const m = flow.connectModel(s, true);
    run.eq(
        [m.mode, m.diag.tone, m.blocked, m.redBlock],
        ["back", "amber", true, true],
        `${signalState}：听到声音后请重新检测`,
    );
    run.eq([flow.stepState(s, "connect"), flow.connectModel(s).diag.tone], ["fail", "red"], `${signalState}：结论不变`);
    run.eq(
        [meter.signalPill(s, true).key, meter.signalPill(s, true).tone],
        ["sig.back", "amber"],
        `${signalState}：药丸写检测到信号`,
    );
}
for (const signalState of ["ok", "waiting", "very-low-noise"]) {
    const s = snap();
    s.connect.signalState = signalState;
    run.eq(flow.connectModel(s, true), flow.connectModel(s), `${signalState}：有没有声音都一样`);
    run.eq(meter.signalPill(s, true), meter.signalPill(s), `${signalState}：药丸也一样`);
}
const st = { layout: "stereo" };
run.eq(conn({ signalState: "ok", channelPrompt: "one-silent" }, st).mode, "st1", "立体声一路无声");
run.eq(conn({ signalState: "ok", channelPrompt: "one-silent-host" }, st).mode, "st1fl", "宿主把单声道当立体声");
run.eq(conn({ signalState: "ok", channelPrompt: "antiphase" }, st).mode, "anti", "两路反相");
run.eq(conn({ signalState: "ok", channelPrompt: "identical" }, st).mode, "same", "两路完全相同");
run.eq(
    conn({ signalState: "ok", channelPrompt: "identical", channelPromptDismissed: true }, st).mode,
    "ok",
    "“不再提醒”之后回到正常接通页",
);
run.eq(conn({ signalState: "ok", channelPrompt: "one-silent" }).mode, "ok", "单声道时不显示声道提示");
run.eq(conn({ signalState: "ok" }, { offlineRender: true }).blocked, true, "宿主离线渲染时不能开始");

// ---- ③ 测试中视图 ----
const running = (id, live, steps = {}) => {
    const s = snap();
    s.steps[id].status = "running";
    Object.assign(s.steps[id], steps);
    Object.assign(s.live, live);
    return s;
};
run.eq(flow.remoteModel(snap()), null, "没有步骤在跑时没有测试中视图");
const gainRun = flow.remoteModel(running("gain", { phaseDurationSec: 8, phaseElapsedSec: 3 }));
run.check(
    gainRun.tone === "violet" && gainRun.count === 5 && gainRun.zone && gainRun.bar,
    "增益：紫色，倒计时来自阶段，显示目标区间",
);
const success = flow.remoteModel(done(snap(), ["gain"]), { justFinished: "gain" });
run.check(success.tone === "green" && success.icon === "check", "刚完成：绿色成功屏");
run.eq(
    success.sub,
    { key: "flow.rm.next", vars: { name: { word: "flow.step.quiet" } } },
    "照常的流程：成功屏写步骤条上的下一步",
);
{
    // 从报告发起的重测：成功屏写界面接下来真的去的地方（队列的下一步，或回到报告），不是步骤条上的邻居
    const pages = [...flow.visibleSteps(snap()), flow.REPORT];
    run.eq(
        [
            flow.afterRetest(["quiet"], pages),
            flow.afterRetest([], pages),
            flow.afterRetest(
                ["direction"],
                pages.filter((id) => id !== "direction"),
            ),
        ],
        ["quiet", flow.REPORT, flow.REPORT],
        "报告发起的重测：队列还有就去下一步，没有了（或那一步不在步骤条上，比如耳机麦的方向）就回报告",
    );
    const pos = done(snap(), ["gain", "quiet", "room", "position"]);
    run.eq(
        flow.remoteModel(pos, { justFinished: "position" }).sub.vars.name.word,
        "flow.step.report",
        "照常的流程做完位置（最后一步）：下一步写报告",
    );
    run.eq(
        flow.remoteModel(done(snap(), ["direction"]), { justFinished: "direction" }).sub.vars.name.word,
        "flow.step.gain",
        "做完指向：下一步写增益",
    );
    run.eq(
        flow.remoteModel(pos, { justFinished: "position", toResult: true }).sub,
        { key: "flow.rm.result" },
        "从报告重测位置：成功屏写“下一步：查看这一项的结果”，不写方向，也不写回报告（先停在这一步的结果页）",
    );
    run.eq(
        flow.remoteModel(done(snap(), ["gain"]), { justFinished: "gain", toResult: true }).sub,
        { key: "flow.rm.result" },
        "从报告重测增益加安静：每一步的成功屏都先说去查看这一项的结果，不直接说队列的下一步",
    );
    const strings = (await at("web/app/flow/flow-strings.js")).default;
    run.eq(
        [strings.zh["flow.rm.result"], strings.en["flow.rm.result"]],
        ["下一步：查看这一项的结果", "Next: the result of this step"],
        "“查看这一项的结果”的词条",
    );
    run.eq(
        [
            strings.zh["flow.btn.retest.next"],
            strings.zh["flow.btn.retest.back"],
            strings.en["flow.btn.retest.next"],
            strings.en["flow.btn.retest.back"],
        ],
        ["继续重测：{name}", "回到报告", "Continue re-testing: {name}", "Back to the report"],
        "结果页上继续按钮的词条",
    );
}
{
    // 一轮停下来：做完、取消还是作废。runsAtStart 是这一轮开始时的 runs
    const after = (status, runs) => {
        const s = snap();
        s.steps.gain = { ...s.steps.gain, status, runs };
        return s;
    };
    const cases = [
        ["没做过、做完了", after("done", 1), { runsAtStart: 0 }, "done"],
        ["重测做完了（runs 加 1）", after("done", 3), { runsAtStart: 2 }, "done"],
        ["重测时取消：原生恢复成 done、runs 不变", after("done", 2), { runsAtStart: 2 }, "cancelled"],
        ["界面发过取消、原生那边恰好同时收完", after("done", 3), { runsAtStart: 2, cancelSent: true }, "cancelled"],
        ["过期的步骤重测时取消：恢复成 stale", after("stale", 2), { runsAtStart: 2 }, "cancelled"],
        ["没做过的步骤取消：回到 idle", after("idle", 0), { runsAtStart: 0 }, "cancelled"],
        ["作废：runs 不变、状态 invalid", after("invalid", 2), { runsAtStart: 2 }, "stopped"],
        ["做完时报过改动：runs 加 1 但仍过期", after("stale", 3), { runsAtStart: 2 }, "stopped"],
        ["旧的原生端没有 runs：done 算做完", after("done", undefined), { runsAtStart: null }, "done"],
        [
            "旧的原生端没有 runs：界面发过取消",
            after("done", undefined),
            { runsAtStart: null, cancelSent: true },
            "cancelled",
        ],
    ];
    for (const [label, s, o, want] of cases) run.eq(flow.runEnd(s, "gain", o), want, `停下来：${label}`);
}
{
    const s = snap();
    const view = (retesting, cancelSent, end = "cancelled") =>
        flow.stoppedView(s, "gain", { end, cancelSent, retesting });
    s.connect.signalState = "all-zero-after-signal";
    run.eq(view(true, false), "connect", "报告重测遇到全零：回连接页");
    run.eq(view(false, false), "connect", "步骤页开始遇到全零：回连接页");
    run.eq(view(true, true), flow.REPORT, "红色诊断时主动取消重测：回报告");
    run.eq(view(false, true), "gain", "红色诊断时主动取消：回原步骤");
    s.connect.signalState = "no-callback";
    run.eq(view(false, false, "stopped"), "connect", "没有回调而作废：回连接页");
    s.connect.signalState = "ok";
    run.eq(view(true, false), flow.REPORT, "信号正常时取消重测：回报告");
    run.eq(view(true, false, "stopped"), "gain", "信号正常时作废：留在原步骤看原因");
}
{
    // 重开窗口：由 nav 算首屏和“从报告发起的重测”的去处（restoreNav）。nav 来自处理器，不可信，坏值回接通页
    const base = (patch = {}) => ({ page: "connect", retest: false, queue: [], armed: false, ...patch });
    const view = (s, nav) => flow.restoreNav(s, nav);
    const plainAt = (v) => ({
        view: v,
        retest: false,
        queue: [],
        armed: null,
        prep: false,
        hold: false,
        gainAck: null,
        dirSeen: false,
    });
    // 停在刚重测完的这一步的结果页、继续按钮还在
    const holdAt = (v, queue = []) => ({
        view: v,
        retest: true,
        queue,
        armed: null,
        prep: false,
        hold: true,
        gainAck: null,
        dirSeen: false,
    });
    const measuredAll = done(snap(), ["gain", "quiet", "room", "position"]);
    measuredAll.connect.signalState = "ok";
    run.eq(view(snap(), base()), plainAt("connect"), "新实例：接通页");
    for (const page of ["connect", "gain", "quiet", "room", "position", "direction", "report"])
        run.eq(view(measuredAll, base({ page })).view, page, `停在 ${page} 再开窗：首屏就是 ${page}`);
    run.eq(
        view(measuredAll, undefined),
        plainAt(flow.initialView(measuredAll)),
        "旧的原生端没有 nav：照旧按结果挑首屏",
    );
    for (const bad of [
        { page: "elsewhere" },
        { page: 3 },
        { page: null },
        {},
        { page: "Report" },
        { page: "x".repeat(500) },
    ])
        run.eq(view(measuredAll, bad), plainAt("connect"), `坏值回到接通页：${JSON.stringify(bad).slice(0, 30)}`);
    for (const bad of ["report", 7, null, ["gain"]])
        run.eq(view(measuredAll, bad), plainAt("connect"), `nav 写成了 ${JSON.stringify(bad)}：回到接通页`);
    run.eq(
        view({ ...measuredAll, micType: "headset" }, base({ page: "direction" })),
        plainAt("connect"),
        "这一页现在没有（耳机麦没有方向步）：接通页",
    );
    // 页面回退到接通页时，重测的去处（retest、队列、armed）跟着整个作废：它们是按那一页算的，页面没了就没有意义
    // 接通的观察每一轮都记 done：回退到接通页后，没有这条就会把“接通做完了”误当成重测的这一步做完了
    const headset = { ...measuredAll, micType: "headset" };
    headset.steps = { ...headset.steps, connect: { ...headset.steps.connect, status: "done" } };
    for (const armed of [false, true])
        run.eq(
            view(headset, base({ retest: true, queue: ["gain"], armed })),
            plainAt("connect"),
            `接通页不属于重测，接通已完成也只恢复页面（armed=${armed}）`,
        );
    for (const [label, nav] of [
        ["等开始", base({ page: "direction", retest: true, armed: true })],
        ["带队列", base({ page: "direction", retest: true, queue: ["gain"] })],
        ["带队列又等开始", base({ page: "direction", retest: true, queue: ["gain", "quiet"], armed: true })],
    ])
        run.eq(
            view(headset, nav),
            plainAt("connect"),
            `页面没有（耳机麦没有方向步）、nav 记着重测（${label}）：回接通页，整个重测的去处作废`,
        );
    // 有一步在跑：首屏是这一步，不管 nav 记着哪一页；从报告发起的重测只在那一步就是 nav 记的那一页时接着算
    const gainRunning = running("gain", {}, {});
    run.eq(
        view(gainRunning, base({ page: "gain", retest: true, queue: ["quiet"] })),
        {
            view: "gain",
            retest: true,
            queue: ["quiet"],
            armed: null,
            prep: false,
            hold: false,
            gainAck: null,
            dirSeen: false,
        },
        "关窗时从报告重测的增益还在跑：首屏是增益，回报告的去处与队列都在",
    );
    run.eq(
        view(gainRunning, base({ page: "report" })),
        plainAt("gain"),
        "关窗时停在报告、别处开的一步在跑：首屏是这一步",
    );
    run.eq(
        view(gainRunning, base({ page: "quiet", retest: true })),
        plainAt("gain"),
        "在跑的不是 nav 记的那一页：不恢复重测",
    );
    run.eq(
        view(gainRunning, base({ page: "gain", retest: true, armed: true })).armed,
        null,
        "在准备页点了开始、窗口随即关了：这一步在跑，不再是等开始",
    );
    run.eq(view(running("connect", {}, {}), base({ page: "report" })).view, "connect", "连接步在跑：首屏是连接页");
    // 没有步骤在跑，nav 记着从报告发起的重测
    run.eq(
        view(measuredAll, base({ page: "quiet", retest: true, queue: ["room"], armed: true })),
        {
            view: "quiet",
            retest: true,
            queue: ["room"],
            armed: "quiet",
            prep: true,
            hold: false,
            gainAck: null,
            dirSeen: false,
        },
        "停在队列下一步的准备页等开始：回到那一页的准备页，队列照旧",
    );
    const finishedNav = base({ page: "gain", retest: true, queue: ["quiet"] });
    run.eq(
        view(measuredAll, finishedNav),
        holdAt("gain", ["quiet"]),
        "窗口关着时增益做完了、队列还有安静：落在增益的结果页，继续按钮还在（去安静的准备页）",
    );
    run.eq(
        view(measuredAll, base({ page: "gain", retest: true })),
        holdAt("gain"),
        "窗口关着时单项重测做完了：落在这一步的结果页，继续按钮写回到报告，不直接回报告",
    );
    run.eq(
        view(measuredAll, base({ page: "position", retest: true, queue: ["quiet"] })),
        holdAt("position", ["quiet"]),
        "做完的是别的一步（位置）：同样落在它的结果页，队列照旧",
    );
    const gainFailed = {
        ...measuredAll,
        steps: { ...measuredAll.steps, gain: { ...measuredAll.steps.gain, status: "invalid" } },
    };
    run.eq(view(gainFailed, finishedNav), plainAt("gain"), "窗口关着时这一步作废了：停在这一页，不再算重测");
    run.eq(
        view(measuredAll, base({ page: "report", retest: true, queue: ["quiet"] })),
        plainAt("report"),
        "报告页上的重测（第一步还没开始）不恢复",
    );
    for (const queue of [["gain"], ["report"], ["connect"], ["quiet", "quiet"], ["x"], [3], [null]])
        run.eq(
            view(measuredAll, base({ page: "gain", retest: true, queue })),
            plainAt("gain"),
            `队列写坏了（${JSON.stringify(queue)}）：整个重测的去处作废，只留页面`,
        );
    run.eq(
        view(
            { ...measuredAll, micType: "headset" },
            base({ page: "gain", retest: true, queue: ["direction", "quiet"] }),
        ),
        holdAt("gain", ["quiet"]),
        "队列里的步骤此刻不在步骤条上（耳机麦没有方向）：留着的队列跳过它，不算写坏",
    );
    run.eq(
        view(measuredAll, base({ page: "gain", retest: true, queue: "quiet" })).retest,
        false,
        "队列不是数组：不当重测",
    );
    // 页面此刻的位置 -> setNav 的参数
    const here = { view: "gain", retesting: true, queue: ["quiet", "room"], armed: null };
    run.eq(
        flow.navPayload(here),
        { page: "gain", retest: true, queue: ["quiet", "room"], armed: false, gainAck: null, dirSeen: false },
        "上报：从报告重测增益加队列",
    );
    run.eq(
        flow.navPayload({ ...here, view: "quiet", armed: "quiet", queue: ["room"] }),
        { page: "quiet", retest: true, queue: ["room"], armed: true, gainAck: null, dirSeen: false },
        "上报：停在准备页等开始",
    );
    run.eq(
        flow.navPayload({ ...here, view: flow.REPORT }),
        { page: "report", retest: false, queue: [], armed: false, gainAck: null, dirSeen: false },
        "上报：报告页上没有重测",
    );
    run.eq(
        flow.navPayload({ ...here, view: "connect", armed: "connect" }),
        { page: "connect", retest: false, queue: [], armed: false, gainAck: null, dirSeen: false },
        "上报：接通页上没有重测",
    );
    run.eq(
        flow.navPayload({ view: "room", retesting: false, queue: ["quiet"], armed: "quiet" }),
        { page: "room", retest: false, queue: [], armed: false, gainAck: null, dirSeen: false },
        "上报：不是重测时没有队列也没有 armed",
    );
    run.eq(
        flow.navPayload({ ...here, queue: ["gain", "connect", "quiet", "quiet", "x"] }).queue,
        ["quiet"],
        "上报：队列里的当前页、接通、重复、不认识的都不报",
    );
    run.eq(
        Object.keys(flow.navPayload(here)),
        (await at("web/shared/bridge-api.js")).SNAPSHOT_NAV,
        "上报的字段与顺序是 SNAPSHOT_NAV",
    );
}
{
    const connRun = flow.remoteModel(running("connect", {}, { progressSec: 2, durationSec: 6 }));
    run.check(
        connRun &&
            connRun.step === "connect" &&
            connRun.tone === "violet" &&
            connRun.cmd.key === "flow.rm.connect.cmd" &&
            connRun.words === "flow.cn.sentence" &&
            connRun.sub.key === "flow.rm.connect.sub" &&
            connRun.count === 4 &&
            connRun.bar,
        "连接步运行中：进入大字朗读视图，显示例句与剩余秒数",
    );
    const optimistic = flow.remoteModel(
        { ...snap(), steps: { ...snap().steps, connect: { ...snap().steps.connect, status: "done", progressSec: 6 } } },
        { connectStarting: true },
    );
    run.check(
        optimistic &&
            optimistic.step === "connect" &&
            optimistic.count === 6 &&
            optimistic.words === "flow.cn.sentence",
        "连接步点了按钮但快照还没到：立刻切到大字视图且倒计时从满时长起",
    );
    run.eq(flow.remoteModel(done(snap(), ["connect"]), { justFinished: "connect" }), null, "连接步结束不插成功屏");
}
const NOTICES = {
    spoiled: "quiet",
    "clap-clipped": "position",
    "too-quiet": "position",
    gated: "room",
    redo: "gain",
};
for (const [notice, step] of Object.entries(NOTICES)) {
    const m = flow.remoteModel(
        running(step, { notice, noticeSec: 3, phase: step === "position" ? "plosive" : "none" }),
    );
    run.check(
        m.tone === "red" && m.count === 3 && m.sub2 && m.struct === `notice:${notice}`,
        `重来（${notice}）：红色，带重新开始的倒计时`,
    );
}
const roomLive = {
    claps: ["valid", "too-soft", "valid", "noisy"],
    clapsNeeded: 4,
    clapsMax: 8,
    phaseDurationSec: 20,
    phaseElapsedSec: 8,
};
const roomRun = flow.remoteModel(running("room", roomLive));
run.eq(
    roomRun.slots,
    ["valid", "soft", "valid", "noisy", "wait", "wait", "wait", "wait"],
    "房间：槽位按每一下的判定，没拍的补成待拍",
);
run.eq(roomRun.aux.vars.n, 2, "房间：还差几下 = 需要的 − 有效的");
run.eq(
    flow.clapSlots({ claps: ["truncated", "valid"], clapsMax: 3 }),
    ["gate", "valid", "wait"],
    "被门限截断的一下显示为门限槽位",
);
const pos = (phase, extra = {}) =>
    flow.remoteModel(
        running("position", { phase, round: 1, rounds: 3, phaseDurationSec: 10, phaseElapsedSec: 2, ...extra }),
    );
run.check(pos("soft-clap").dots.total === 3, "位置·轻拍：三个点");
run.check(!pos("soft-clap").slots, "自动推进的轻拍按遍画点，不画逐下的槽位");
run.check(
    pos("plosive", { rounds: 2 }).words && pos("plosive", { rounds: 2 }).aux.key === "flow.rm.round",
    "位置·喷麦：念的字和第几遍",
);
run.check(pos("natural", { rounds: 1 }).aux.key === "flow.rm.part", "位置·自然说话：第几部分");
run.eq(
    pos("natural", { rounds: 1, phaseDurationSec: 30 }).cmd,
    { key: "flow.rm.pos.n", vars: { n: 1, sec: 30 } },
    "位置·自然说话：主句写念多少秒（念完从头再念）",
);
const dirRun = flow.remoteModel(
    running("direction", { phase: "direction", directionIndex: 1, rounds: 4, phaseDurationSec: 3, phaseElapsedSec: 1 }),
);
run.eq(dirRun.dots, { total: 4, on: 1, cur: 2 }, "方向：四个点，第 2 个进行中");
run.check(
    flow.remoteModel(running("direction", { phase: "confirm", phaseDurationSec: 6, phaseElapsedSec: 0 })).struct ===
        "direction:confirm",
    "方向·确认阶段",
);

// ---- 方向步：回到上一个、收完停住、重测最后一个、距离和音量的提醒 ----
{
    const dir = (extra) =>
        flow.remoteModel(
            running("direction", {
                phase: "direction",
                round: 1,
                rounds: 4,
                directionIndex: 0,
                phaseDurationSec: 3,
                phaseElapsedSec: 0,
                need: "voice-seconds",
                needLeft: 1.5,
                ...extra,
            }),
        );
    const first = dir({ waiting: true });
    run.eq(first.keep, { key: "flow.rm.dir.keep.first" }, "方向 1：提醒记住现在的距离和音量");
    run.check(!first.back, "方向 1：没有“回到上一个”");
    const second = dir({ round: 2, directionIndex: 1, waiting: true, canBack: true });
    run.eq(second.keep, { key: "flow.rm.dir.keep" }, "方向 2：提醒距离和音量与第一个方向一样");
    run.check(second.back === true && second.go === true, "方向 2 待开始：“开始”旁边有“回到上一个”");
    const rec = dir({ round: 2, directionIndex: 1, canBack: true, phaseElapsedSec: 1 });
    run.check(rec.back === true && !!rec.end, "录音中也能回到上一个");
    run.eq(
        rec.cmd,
        { key: "flow.rm.dir.at", vars: { d: { word: "flow.dir.side" }, sec: 3 } },
        "念的时候只说哪一面朝你、念几秒，不再说转",
    );
    const back = dir({ waiting: true, again: "back" });
    run.eq(back.struct, "direction:direction:back:wait", "回到上一个：结构里带 back，换结构时焦点回到“开始”");
    run.eq(
        back.cmd,
        { key: "flow.rm.dir.back", vars: { d: { word: "flow.dir.front" } } },
        "回到上一个：只说哪一面朝你，不说怎么转",
    );
    run.eq(
        dir({ again: "back", phaseElapsedSec: 1 }).cmd,
        { key: "flow.rm.dir.at", vars: { d: { word: "flow.dir.front" }, sec: 3 } },
        "回到上一个之后开始了：仍按叫法写，不写转动",
    );
    const redo = dir({ round: 4, directionIndex: 3, waiting: true, again: "redo", canBack: true });
    run.eq(
        redo.cmd,
        { key: "flow.rm.dir.redo", vars: { d: { word: "flow.dir.other" } } },
        "重测最后一个：原地再念，不用转",
    );
    run.eq(redo.keep, { key: "flow.rm.dir.keep" }, "重测最后一个也提醒距离和音量");
    const held = dir({ round: 4, directionIndex: 3, held: true, canEnd: false, need: "voice-seconds", needLeft: 0 });
    run.check(
        held.struct === "direction:direction:held" &&
            held.finish === true &&
            held.redo === true &&
            !held.go &&
            !held.end &&
            !held.back &&
            held.count === null &&
            held.bar === false,
        "收完停住：只有“完成”和“重测最后一个”，不倒数、不画电平表",
    );
    run.eq(held.cmd, { key: "flow.rm.dir.held" }, "收完停住：四个方向都念完了");
    run.eq(held.dots, { total: 4, on: 4, cur: 0 }, "收完停住：四个点都勾上");
    const confirmHeld = flow.remoteModel(
        running("direction", { phase: "confirm", round: 2, rounds: 2, directionIndex: 2, held: true }),
    );
    run.eq(confirmHeld.cmd, { key: "flow.rm.dir.held.confirm" }, "确认的两遍念完同样停住");
    run.eq(confirmHeld.dots, { total: 2, on: 2, cur: 0 }, "确认停住：两个点都勾上");
    const confirmBack = flow.remoteModel(
        running("direction", {
            phase: "confirm",
            round: 1,
            rounds: 2,
            directionIndex: 0,
            waiting: true,
            again: "back",
            need: "voice-seconds",
            needLeft: 1.5,
        }),
    );
    run.eq(confirmBack.cmd.key, "flow.rm.dir.back", "确认的第二遍可以回到第一遍");
    run.eq(confirmBack.aux, { key: "flow.rm.dir.cf.n", vars: { n: 1, total: 2 } }, "回到确认的第 1 遍：写明是第几遍");
    run.eq(confirmBack.keep, { key: "flow.rm.dir.keep" }, "确认的那一对也提醒距离和音量");
    run.check(!confirmBack.back, "确认的第一遍不回到四个方向（快照说不能回）");
    // 自动推进（宿主测试的探针）：没有这三样，照旧倒数
    const auto = dir({ need: "none", needLeft: 0, phaseElapsedSec: 1 });
    run.check(!auto.back && !auto.finish && !auto.redo && auto.count === 2, "自动推进：没有回到上一个和停住");
    // 自动推进没有待开始：念的这一页仍写怎么转
    const autoSecond = dir({ need: "none", needLeft: 0, phaseElapsedSec: 1, directionIndex: 1 });
    // “不用担心倒计时”只在四个方向的等开始屏写在底栏左边：开始以后底栏左边要写还差几秒，中间一栏也不加
    const relax = { key: "flow.rm.dir.relax" };
    run.eq(
        [first.need, second.need, back.need, redo.need],
        [relax, relax, relax, relax],
        "四个方向的等开始屏（含回到上一个、重测最后一个）：底栏左边写不用担心倒计时",
    );
    run.check(
        [first, second, back, redo, rec, auto, autoSecond, held].every((m) => m.sub?.key !== "flow.rm.dir.relax"),
        "中间一栏从不写不用担心倒计时",
    );
    run.eq(
        [rec.need.key, rec.need.vars.n, auto.need?.key, autoSecond.need?.key, held.need?.key],
        ["flow.rm.need.voice", 2, undefined, undefined, undefined],
        "正在录（含自动推进、收完停住）：底栏不写不用担心倒计时，手动分段仍写还差几秒",
    );
    for (const waiting of [true, false]) {
        const confirm = dir({ phase: "confirm", rounds: 2, waiting });
        run.check(
            confirm.sub.key === "flow.rm.dir.sub" && confirm.need?.key !== "flow.rm.dir.relax",
            `确认那一对（${waiting ? "等开始" : "正在录"}）：只保留确认说明，不写不用担心倒计时`,
        );
    }
    run.eq(autoSecond.cmd.key, "flow.rm.dir.cmd", "自动推进：念的时候仍写转动的说法");
}

// ---- 手动分段：待开始给“开始”、不倒数；进行中给“结束”和还差什么；够了写“够了”；重来退回待开始 ----
{
    const wait = flow.remoteModel(
        running("position", { phase: "plosive", round: 1, rounds: 1, waiting: true, need: "syllables", needLeft: 6 }),
    );
    run.check(
        wait.go === true && wait.count === null && !wait.end && wait.struct === "position:plosive:wait",
        "待开始：有“开始”，不倒数，没有“结束”",
    );
    run.check(!!wait.words && wait.sub2.key === "flow.rm.wait", "待开始：先给出念的字，再请用户点开始");
    const NEEDS = {
        seconds: ["quiet", "flow.rm.need.seconds"],
        "voice-seconds": ["gain", "flow.rm.need.voice"],
        syllables: ["position", "flow.rm.need.syllables"],
    };
    for (const [need, [step, key]] of Object.entries(NEEDS)) {
        const m = flow.remoteModel(
            running(step, {
                phase: step === "position" ? "plosive" : "none",
                need,
                needLeft: 2.2,
                canEnd: false,
                phaseDurationSec: 8,
                phaseElapsedSec: 1,
            }),
        );
        run.check(
            m.end && m.end.can === false && m.need.key === key && m.need.vars.n === 3 && m.count === 7,
            `进行中（${need}）：“结束”不可用，还差的量向上取整，倒计时照旧`,
        );
    }
    const ready = flow.remoteModel(running("gain", { need: "voice-seconds", needLeft: 0, canEnd: true }));
    run.check(ready.end.can === true && ready.need.key === "flow.rm.need.ready", "收够之后：“结束”可用，写“够了”");
    run.eq(
        pos("plosive", { rounds: 1, need: "syllables", needLeft: 0, canEnd: true }).need.key,
        "flow.rm.need.ready",
        "字表不会自己结束：收够了仍写“够了”",
    );
    const soft = pos("soft-clap", { rounds: 1, need: "claps", needLeft: 2 });
    run.check(!soft.dots && soft.aux.key === "flow.rm.part", "手动分段的轻拍是一段：不画遍数的点，写第几部分");
    run.check(
        pos("plosive", { rounds: 1, need: "syllables", needLeft: 6 }).aux.key === "flow.rm.part",
        "手动分段的字表是一段：写第几部分，不写第 1 遍 / 共 1 遍",
    );
    const room = flow.remoteModel(running("room", { ...roomLive, need: "claps", needLeft: 1 }));
    run.check(!room.aux && !room.need, "手动分段的房间步：不另写还差几下，也没有“够了”那一行");
    run.check(
        room.count === "2 / 4" && room.unit.key === "flow.rm.valid" && room.cmd.key === "flow.rm.room.cmd",
        "房间步的大字是有效几下 / 凑够几下自动结束，不倒数秒",
    );
    const room3 = flow.remoteModel(
        running("room", { ...roomLive, claps: ["valid", "valid", "noisy", "valid"], need: "claps", canEnd: true }),
    );
    run.check(
        room3.end.can === true &&
            room3.count === "3 / 4" &&
            room3.cmd.key === "flow.rm.one.end" &&
            room3.sub.key === "flow.rm.one.sub" &&
            !room3.need,
        "房间步第 3 下有效：主句说再拍一下就自动结束，下面一句说拍不出来也可以现在点结束，不写“够了”",
    );
    const room3n = flow.remoteModel(
        running("room", { ...roomLive, claps: ["valid", "valid", "valid"], need: "claps", needLeft: 1 }),
    );
    run.check(
        room3n.cmd.key === "flow.rm.one.end" && room3n.sub.key === "flow.rm.room.sub",
        "差一下但还不能结束时：只说再拍一下，不说可以点结束",
    );

    // 手动分段的轻拍：一直听，每一下都有反馈，凑够 tapsNeeded 下有效自己往下走
    const tap = (extra) => pos("soft-clap", { rounds: 1, need: "claps", needLeft: 2, tapsNeeded: 3, ...extra });
    const tap0 = tap({ taps: [] });
    run.eq(tap0.slots, ["wait", "wait", "wait"], "轻拍刚开始：画出要凑的三下");
    run.check(tap0.slotsKind === "taps" && tap0.cmd.vars.n === 3, "轻拍的槽位单独排版，要拍几下取自 tapsNeeded");
    run.check(
        !tap0.need &&
            tap0.count === "0 / 3" &&
            tap0.unit.key === "flow.rm.valid" &&
            tap0.cmd.key === "flow.rm.pos.clap",
        "轻拍的大字是有效 0 / 3，不倒数秒",
    );
    const tap2 = tap({ taps: ["clipped", "valid", "unmeasured"] });
    run.eq(
        tap2.slots,
        ["clip", "valid", "miss", "wait", "wait"],
        "削波的一下写“拍轻一点”，量不出的写“没量出”，都不算数",
    );
    run.eq(tap2.count, "1 / 3", "只数有效的");
    const tapReady = tap({ taps: ["valid", "valid"], canEnd: true, needLeft: 0 });
    run.check(
        tapReady.end.can === true &&
            tapReady.count === "2 / 3" &&
            tapReady.cmd.key === "flow.rm.one.next" &&
            tapReady.sub.key === "flow.rm.one.sub",
        "轻拍收够两下：主句说再拍一下就自动继续，下面说拍不出来也可以现在点结束",
    );
    run.eq(
        flow.tapSlots({ taps: Array(10).fill("clipped"), tapsNeeded: 3 }),
        [...Array(5).fill("clip"), "wait", "wait", "wait"],
        "一行最多 8 个：拍多了只留最近的几下，要凑的几下总在",
    );
    const few = flow.remoteModel(
        running("position", { phase: "soft-clap", notice: "redo", waiting: true, need: "claps", tapsNeeded: 3 }),
    );
    run.check(
        few.cmd.key === "flow.rm.clap.again" && few.sub.key === "flow.rm.clap.few" && few.go === true,
        "轻拍到上限有效的不够：请用户再拍一组，说明原因，等“开始”",
    );
    run.eq(
        flow.remoteModel(running("gain", { notice: "redo", waiting: true, need: "voice-seconds" })).cmd.key,
        "flow.rm.redo.gen",
        "别的部分的 redo 仍用通用的“要重来”",
    );
    const redo = flow.remoteModel(
        running("position", { phase: "soft-clap", notice: "clap-clipped", noticeSec: 0, waiting: true, need: "claps" }),
    );
    run.check(
        redo.tone === "red" && redo.go === true && redo.count === null && redo.sub2.key === "flow.rm.wait.redo",
        "手动分段的重来：红色，有“开始”，不倒数",
    );
    run.eq(redo.struct, "notice:clap-clipped:wait", "手动分段的重来：结构与倒数的重来不同（换按钮时重建）");
    const auto = flow.remoteModel(running("gain", { phaseDurationSec: 8, phaseElapsedSec: 3 }));
    run.check(!auto.go && !auto.end && !auto.need, "自动推进（need 是 none）：没有开始、结束");
    run.eq(flow.manualPhase({ need: "none", waiting: false }), false, "need 是 none 且不在等：自动推进");
}

// ---- ③ 结果页 ----
// 底噪、房混、距离的结论建立在增益上：没有特意去测增益时，按增益合适来看这几页
const R = (id, ids, edit) => {
    const s = done(snap(), flow.GAIN_LOCKED_STEPS.includes(id) ? ["gain", ...ids] : ids);
    if (edit) edit(s);
    return flow.resultModel(s, id);
};
const gainOk = R("gain", ["gain"]);
run.check(
    gainOk.cards[0].tone === "green" && gainOk.ctas.length === 1 && gainOk.ctas[0].primary,
    "增益合适：只有“下一步”",
);
const gainClip = R("gain", ["gain"], (s) => {
    s.results.gain = { ...s.results.gain, digitalClip: true, band: "too-loud", tone: "red" };
});
run.check(gainClip.cards[0].note && gainClip.ctas[0].retest === "gain", "增益削波：带说明，主按钮是重测");
// 步骤自己的结果页上重测的就是这一步，按钮与建议不带步骤名；报告与详情里仍写步骤名（flow.btn.retest.<步骤> 与 flow.gr.retest）
{
    const fs2 = (await at("web/app/flow/flow-strings.js")).default;
    const pages = [
        [
            "gain",
            R(
                "gain",
                ["gain"],
                (s) => (s.results.gain = { ...s.results.gain, digitalClip: true, band: "too-loud", tone: "red" }),
            ),
        ],
        ["quiet", R("quiet", ["quiet"])],
        ["room", R("room", ["room"])],
    ];
    for (const [id, m] of pages) {
        const keys = m.ctas.filter((c) => c.retest).map((c) => c.key);
        run.eq(keys, ["flow.btn.retest.here"], `${id} 结果页：重测按钮只用不带步骤名的 flow.btn.retest.here`);
    }
    run.eq(
        pages[0][1].acts.map((a) => a.key).filter((k) => k.startsWith("flow.gr.retest")),
        ["flow.gr.retest.here"],
        "增益结果页的“调完后重测”建议用不带步骤名的 flow.gr.retest.here",
    );
    run.eq(
        [
            fs2.zh["flow.btn.retest.here"],
            fs2.zh["flow.gr.retest.here"],
            fs2.zh["flow.btn.retest.gain"],
            fs2.zh["flow.gr.retest"],
        ],
        ["重新测试", "调完后重新测试", "重测增益", "调完后重测增益"],
        "步骤结果页写“重新测试”，报告里带步骤名的“重测增益”“调完后重测增益”保留",
    );
}
run.eq(
    R("quiet", ["quiet"]).cards.map((c) => c.id),
    ["noise", "hum"],
    "安静：底噪与电流声两张卡",
);
// 增益偏低时，调好以后底噪可能会变大：底噪结果页写一句，并给出“重测增益和底噪”（走增益的准备页，不是报告发起的重测）
{
    const lowGain = (band, extra = {}) =>
        R("quiet", ["gain", "quiet"], (s) => {
            s.results.gain = { ...s.results.gain, band, ...extra };
        });
    const keysOf = (m) => m.ctas.map((c) => c.key);
    run.eq(
        [flow.gainIsLow(null), flow.gainIsLow({ band: "good" }), flow.gainIsLow({ band: "loud" })],
        [false, false, false],
        "增益合适、偏响或没有结果：不算偏低",
    );
    run.eq(
        [
            flow.gainIsLow({ band: "quiet" }),
            flow.gainIsLow({ band: "too-quiet" }),
            flow.gainIsLow({ band: "quiet", stale: true }),
            flow.gainIsLow({ band: "quiet", maybeFlatTop: true }),
            flow.gainIsLow({ band: "too-quiet", digitalClip: true }),
        ],
        [true, true, false, false, false],
        "增益偏低或过低都算偏低；这一项已经过期（重测过别的、结果不再算数）或削了波（增益卡写削波）不算",
    );
    run.eq(R("quiet", ["gain", "quiet"]).doubt, null, "增益合适：底噪结果页没有偏低的说明");
    for (const band of ["quiet", "too-quiet"]) {
        const m = lowGain(band);
        const normal = R("quiet", ["gain", "quiet"]);
        run.eq(
            [m.cards[0].word, m.cards[0].tone, m.cards[0].nums, m.acts, m.ctas[0]],
            ["flow.w.snr.mid", "gray", normal.cards[0].nums, normal.acts, normal.ctas[0]],
            `增益${band}：底噪卡变灰，结论词、读数、建议和主按钮照常`,
        );
        run.eq(
            [m.cards[0].doubt, m.cards[0].doubtWhy, normal.cards[0].doubt, normal.cards[0].doubtWhy],
            [true, `flow.cf.doubt.${band === "quiet" ? "quiet" : "low"}`, undefined, undefined],
            `增益${band}：底噪卡带存疑标记和原因（卡底据此写“存疑：……”），增益合适时没有`,
        );
        run.eq(
            m.doubt && m.doubt.key,
            band === "quiet" ? "flow.qr.lowgain" : "flow.qr.toolowgain",
            `增益${band}：底噪结果页写“这次增益${band === "quiet" ? "偏低" : "过低"}……”，和增益卡上的档位一致`,
        );
        // 没有电流声时结果页那句结论带底噪的档位：存疑时照样写原来的档位，和卡顶一致
        const noHum = R("quiet", ["gain", "quiet"], (s) => {
            s.results.gain = { ...s.results.gain, band };
            s.results.hum = { ...s.results.hum, kind: "none", slight: false };
        });
        run.eq(
            [noHum.expl.key, noHum.expl.vars.w],
            ["flow.qr.none.e", { word: "flow.w.snr.mid" }],
            `增益${band}：结果页那句结论照常写档位，和卡顶一致`,
        );
        run.eq(
            keysOf(m),
            ["flow.btn.next.room", "flow.btn.retest.gainQuiet", "flow.btn.retest.here"],
            `增益${band}：按钮是下一步（主）、重测增益和底噪、重新测试`,
        );
        const gq = m.ctas[1];
        run.check(
            gq.prep === "gain" && !gq.retest && !gq.primary,
            "“重测增益和底噪”打开增益的准备页，不是直接重测，也不是主按钮",
        );
    }
    {
        const m = lowGain("quiet", { stale: true });
        run.eq(
            [m.doubt.key, m.cards[0].word, m.cards[0].doubtWhy, keysOf(m).includes("flow.btn.retest.gainQuiet")],
            ["flow.doubt.stale", "flow.w.snr.mid", "flow.cf.doubt.stale", true],
            "增益结果已过期：不再说增益偏低，说增益结果已过期；底噪卡仍存疑，照样给“重测增益和底噪”",
        );
    }
    // 过高、削波：底噪、房混、距离三页都不说偏低或过低；电平不高却削了波的也一样，增益卡写的是削波
    for (const extra of [
        { band: "too-loud" },
        { band: "too-loud", digitalClip: true },
        { band: "good", maybeFlatTop: true },
        { band: "quiet", maybeFlatTop: true },
        { band: "too-quiet", maybeFlatTop: true },
    ])
        run.eq(
            ["quiet", "room", "position"].map(
                (id) =>
                    R(id, ["gain", "quiet", "room", "position"], (s) => {
                        s.results.gain = { ...s.results.gain, ...extra };
                    }).doubt.key,
            ),
            Array(3).fill("flow.doubt.bad"),
            `增益 ${JSON.stringify(extra)}：三页都写“增益没有调好”，不写偏低`,
        );
    run.eq(
        R("quiet", ["gain", "quiet"], (s) => {
            s.results.gain = { ...s.results.gain, band: "quiet" };
            s.results.noise = { ...s.results.noise, stale: true };
        }).cards[0].doubt,
        undefined,
        "底噪本身已过期：卡写“已过期”，不带存疑标记",
    );
    run.eq(R("gain", ["gain"]).doubt, undefined, "增益自己的结果页没有存疑的说明");
    const strings = (await at("web/app/flow/flow-strings.js")).default;
    run.eq(
        strings.zh["flow.qr.lowgain"],
        "这次增益偏低。增益调好以后，底噪可能会变大，请调好增益后重测底噪。",
        "增益偏低的说明（中文）",
    );
    run.eq(
        strings.zh["flow.qr.toolowgain"],
        strings.zh["flow.qr.lowgain"].replace("偏低", "过低"),
        "增益过低的说明（中文）：只有档位的词不同",
    );
    run.eq(
        ["zh", "en", "fr"].map((lang) => [strings[lang]["flow.w.doubt"], strings[lang]["flow.cf.doubt"]]),
        [
            ["存疑", "存疑"],
            ["Uncertain", "Uncertain"],
            ["Incertain", "Incertain"],
        ],
        "三语：报告的卡，卡顶的结论词和卡底的可信度同写存疑",
    );
    run.check(
        ["flow.qr.lowgain", "flow.qr.toolowgain"].every(
            (k) => !/高估|低估|overestimat|underestimat/i.test(strings.zh[k] + strings.en[k]),
        ),
        "说明不下“高估”“低估”的结论，只说结果可能会变",
    );
}
// 从报告发起的重测停在结果页：继续按钮取代“下一步”，排第一、是主按钮；其余按钮降为次要
{
    const quietPage = R("quiet", ["gain", "quiet"]);
    const toRoom = flow.holdCtas(quietPage.ctas, "room");
    run.eq(
        toRoom[0],
        {
            key: "flow.btn.retest.next",
            vars: { name: { word: "flow.step.room" } },
            icon: "arrow-r",
            primary: true,
            cont: "room",
        },
        "队列还有下一步：继续按钮写“继续重测：{下一项}”，去那一项的准备页",
    );
    run.eq(
        toRoom.slice(1).map((c) => [c.key, c.primary]),
        [["flow.btn.retest.here", false]],
        "原来的“下一步”被取代、重新测试留着并降为次要",
    );
    run.check(
        toRoom.every((c) => !c.to),
        "停在结果页时没有别的“去别页”的按钮，只有继续按钮一个出口",
    );
    const last = flow.holdCtas(quietPage.ctas, flow.REPORT)[0];
    run.eq(
        [last.key, last.cont, last.vars, last.primary],
        ["flow.btn.retest.back", flow.REPORT, undefined, true],
        "队列空了：继续按钮写“回到报告”",
    );
    const lowCtas = R("quiet", ["gain", "quiet"], (s) => {
        s.results.gain = { ...s.results.gain, band: "quiet" };
    }).ctas;
    run.eq(
        flow.holdCtas(lowCtas, flow.REPORT).map((c) => c.key),
        ["flow.btn.retest.back", "flow.btn.retest.gainQuiet", "flow.btn.retest.here"],
        "增益偏低的底噪页停着时：继续按钮第一，其余按钮跟在后面",
    );
    run.eq(flow.holdCtas(quietPage.ctas, "room").length, quietPage.ctas.length, "按钮个数不变（继续按钮顶替“下一步”）");
    run.check(
        quietPage.ctas.every((c) => c.key !== "flow.btn.retest.next"),
        "没有改动传进来的按钮数组",
    );
}
// 增益的大字页：大字例子加一行小字；方向开始前的等开始屏（底栏左边）：不用担心倒计时、读不完也没关系
{
    const g = flow.remoteModel(running("gain", { phaseDurationSec: 8, phaseElapsedSec: 3 }));
    run.eq(
        [g.words, g.keep, g.sub],
        ["flow.rm.gain.eg", { key: "flow.rm.gain.also" }, { key: "flow.rm.gain.sub" }],
        "增益测试中：大字例子“哇哈哈哈哈哈哈哈”、下面一行小字“也可以唱或读你自己的”、再下面是原来的副句",
    );
    const gainPrep = flow.prepModel(snap(), "gain");
    const strings = (await at("web/app/flow/flow-strings.js")).default;
    run.eq(
        ["zh", "en", "fr"].map((lang) => strings[lang][gainPrep.how[1].key]),
        ["尽可能大声地发声", "Use your voice as loudly as you can", "Utilisez votre voix le plus fort possible"],
        "三语增益准备页只说尽可能大声，不给例子",
    );
    run.eq(
        [gainPrep.notes, flow.prepModel(snap(), "quiet").notes, flow.prepModel(snap(), "direction").notes],
        [["flow.pp.stay"], [], ["flow.pp.dir.opt"]],
        "准备页右栏的补充说明：增益页写别动位置，方向页只写可选，其余没有",
    );
    run.eq(
        flow.prepModel(snap(), "direction").how.map((h) => h.key),
        ["flow.pp.dir.1", "flow.pp.dir.2", "flow.pp.dir.3"],
        "方向准备页左栏的“怎么做”仍是三条（法语放不下第四条，补充的句子在右栏）",
    );
}
// 电流声的说明以“高出本底 X dB”为主，占噪声能量的百分比放在括号里作参考
{
    const strings = (await at("web/app/flow/flow-strings.js")).default;
    for (const [slight, key] of [
        [false, "flow.qr.hum.e"],
        [true, "flow.qr.humweak.e"],
    ]) {
        const m = R("quiet", ["quiet"], (s) => {
            s.results.hum = { ...s.results.hum, kind: "hum", slight, overFloorDb: 9.4, energySharePct: 18 };
        });
        run.eq(
            [m.expl.key, m.expl.vars.v, m.expl.vars.p],
            [key, meter.fmtDb(9.4), 18],
            `${key}：带上高出本底的 dB 与占比`,
        );
        for (const lang of ["zh", "en", "fr"]) {
            const text = strings[lang][key];
            run.check(
                text.includes("{v}") && text.includes("{p}") && text.indexOf("{v}") < text.indexOf("{p}"),
                `${key}（${lang}）：先写高出本底的数，占比在后面作参考`,
            );
        }
    }
}
// 轻微：hum 和 buzz 都用轻微的词、说明和做法；不轻微时各说各的；啸叫没有轻微这一档
for (const [kind, slight, word, expl, acts] of [
    ["hum", false, "flow.w.hum", "flow.qr.hum.e", ["flow.qr.hum.a1", "flow.qr.hum.a2"]],
    ["hum", true, "flow.w.hum.weak", "flow.qr.humweak.e", ["flow.qr.humweak.a1"]],
    ["buzz", false, "flow.w.buzz", "flow.qr.buzz.e", ["flow.qr.buzz.a1", "flow.qr.buzz.a2"]],
    ["buzz", true, "flow.w.hum.weak", "flow.qr.humweak.e", ["flow.qr.humweak.a1"]],
    ["whistle", true, "flow.w.whine", "flow.qr.whine.e", ["flow.qr.whine.a1", "flow.qr.whine.a2"]],
]) {
    const m = R("quiet", ["quiet"], (s) => {
        s.results.hum = { ...s.results.hum, kind, slight, fundamentalHz: 60, overFloorDb: 14.5, energySharePct: 5 };
    });
    const card = m.cards.find((c) => c.id === "hum");
    run.eq(
        [card.word, m.expl.key, m.acts.map((a) => a.key)],
        [word, expl, acts],
        `电流声 ${kind}${slight ? "（轻微）" : ""}：卡上的词、说明和做法`,
    );
}
const roomOk = R("room", ["room"]);
run.eq(roomOk.viz.kind, "bands", "房间：区间条");
run.eq(roomOk.bars.length, BANDS.t20BandsHz.length, "房间：每个频段一根小条，频段来自 bands");
const roomFail = R("room", ["room"], (s) => {
    s.steps.room.status = "invalid";
    s.results.reverb = { ...s.results.reverb, gated: true, tMidSec: null };
    s.live.claps = ["valid", "too-soft", "truncated"];
    s.live.clapsNeeded = 4;
});
run.check(roomFail.viz.kind === "slots" && roomFail.cards[0].none, "房间失败：没有读数，显示拍手槽位");
const dirRes = R("direction", ["direction"], (s) => {
    s.results.direction = { ...s.results.direction, levelDb: [-6, -2, 0, -3], currentIndex: 1 };
});
run.eq(dirRes.viz.rel, [-2, 0, -3, -6], "方向雷达：把当前方向转到第一位，再取相对最响的差");

// 指向的电平保护：削波、正面那一遍声音太小时原生不比，卡上没有数字也没有雷达，结果页给“去增益”与“重新测试”
for (const [reason, why, kind] of [
    ["clipped", "flow.cf.why.clipped", "clip"],
    ["too-quiet", "flow.cf.why.quiet", "quiet"],
]) {
    const m = R("direction", ["direction"], (st) => {
        st.results.direction = {
            ...st.results.direction,
            kind: "uncertain",
            reliability: "retest",
            retestReason: reason,
            tone: "none",
        };
    });
    const c = m.cards[0];
    run.check(
        c.none && c.retest && c.why === why && c.nums.length === 0 && c.word === "flow.w.unk",
        `指向 ${reason}：灰卡，没有数字，写原因“${why}”，词是“无法判断”`,
    );
    run.eq([m.viz, m.side], [null, true], `指向 ${reason}：不画雷达（没有比），说明放右栏、不留空框`);
    run.eq(
        [m.expl.key, m.acts.map((x) => x.key)],
        [`flow.dr.${kind}.e`, [`flow.dr.${kind}.a`]],
        `指向 ${reason}：说明与建议按原因写`,
    );
    run.eq(
        m.ctas.map((b) => [b.key, b.to || b.retest, !!b.primary]),
        [
            ["flow.btn.go.gain", "gain", true],
            ["flow.btn.retest.here", "direction", false],
        ],
        `指向 ${reason}：主按钮“去增益”，再给“重新测试”`,
    );
    {
        const st = done(snap(), ["direction"]);
        st.results.direction = { ...st.results.direction, reliability: "retest", retestReason: reason, tone: "none" };
        run.eq(
            flow.peekSegments(st, "direction"),
            [{ key: "flow.w.unk" }],
            `指向 ${reason}：摘要卡写“无法判断”，不写“不确定”`,
        );
    }
}
{
    // 别的再测原因（比如某一遍太短）不走保护：照常有卡有雷达
    const m = R("direction", ["direction"], (st) => {
        st.results.direction = {
            ...st.results.direction,
            kind: "uncertain",
            reliability: "retest",
            retestReason: "too-short",
            tone: "none",
        };
    });
    run.check(!m.cards[0].none && m.viz && m.viz.kind === "radar", "指向：别的再测原因不走电平保护");
    run.eq(m.ctas[0].key, "flow.btn.next.gain", "指向的结果页：下一步是增益");
}

// 方向卡的数：和词同向，数字写成正的；说明写当前方向领先，还是哪一面朝你时更响
{
    const card = (patch) =>
        flow.resultCards.dir({ levelDb: [-3, -9, -10, -8], currentIndex: 0, repeatIndex: 3, ...patch });
    const best = card({ kind: "best", bestOtherAdvantageDb: -5 });
    run.check(
        best.nums[0].text === "+5.0" && best.note.key === "flow.cd.dir.best",
        "方向对：+5.0 dB，比其他方向里最响的还响",
    );
    run.eq(
        card({ kind: "best", bestOtherAdvantageDb: -5.7 }).nums[0].text,
        "+5.0",
        "数从第一遍的电平现算（−3 与 −8），不用和电平对不上的 bestOtherAdvantageDb",
    );
    run.eq(
        card({ kind: "uncertain", levelDb: [-3, null, -10, -8], bestOtherAdvantageDb: 2 }).nums[0].text,
        "+2.0",
        "电平不全时不从剩下的几个现算（不画雷达，也可能漏掉没量到的方向），退回原生的 bestOtherAdvantageDb",
    );
    run.eq(
        card({ kind: "maybe-reversed", levelDb: [-9, -8, -2.8, -10], repeatIndex: 1, confirmedAdvantageDb: 5 }).note
            .vars.d.word,
        "flow.dir.back",
        "说明里的“哪一面”和数用同一组电平：四个都在时取第一遍里最响的，不用对不上的 repeatIndex",
    );
    const flip = card({
        kind: "maybe-reversed",
        levelDb: [-9, -8, -2.8, -10],
        bestOtherAdvantageDb: 6.2,
        confirmedAdvantageDb: 5.9,
        repeatIndex: 2,
    });
    run.check(
        flip.nums[0].text === "+6.2" &&
            flip.note.key === "flow.cd.dir.other.confirmed" &&
            flip.note.vars.d.word === "flow.dir.back",
        "可能放反：数是第一遍的 6.2 dB（和雷达一样），不用复测那一对的 5.9；说明写背面朝你时更响，已复测确认",
    );
    const unsure = card({
        kind: "uncertain",
        levelDb: [-6, -1.9, -9, -8],
        bestOtherAdvantageDb: 4.1,
        confirmedAdvantageDb: 0,
        repeatIndex: 1,
    });
    run.check(
        unsure.nums[0].text === "+4.1" &&
            unsure.note.key === "flow.cd.dir.other.first" &&
            unsure.note.vars.d.word === "flow.dir.side",
        "没确认成立：不用原生写的 0，仍是第一遍的 4.1 dB，说明写“第一遍里侧面朝你时更响”",
    );
    run.eq(
        card({ kind: "small-difference", levelDb: [-3, -9, -1.8, -8], bestOtherAdvantageDb: 1.2, repeatIndex: 2 }).note
            .key,
        "flow.cd.dir.other.small",
        "差别小：说明写“略响”",
    );
    run.eq(
        card({
            kind: "uncertain",
            bestOtherAdvantageDb: 3,
            repeatIndex: -1,
            currentIndex: 1,
            levelDb: [-4, -7, -9, -8],
        }).note.vars.d.word,
        "flow.dir.front",
        "没有 repeatIndex 时按电平找最响的其他方向；叫法跟着录音的先后（第 1 个方向是正面朝你），不按当前方向重数",
    );
    const tie = card({ kind: "small-difference", levelDb: [-3, -2.98, -9, -8], bestOtherAdvantageDb: 0.02 });
    run.eq([tie.nums[0].text, tie.note.key], ["+0.0", "flow.cd.dir.tie"], "差不到 0.05 dB：写一样响，数是 +0.0");
    run.check(
        best.cmp.by !== flip.cmp.by &&
            best.cmp.by === card({ kind: "best", levelDb: [-3, -4, -10, -8], bestOtherAdvantageDb: -1 }).cmp.by,
        "上次 → 现在只在两次的意思相同（都是当前方向领先，或同一面更响）时才比",
    );
    const dr = R("direction", ["direction"], (s) => {
        s.results.direction = {
            ...s.results.direction,
            kind: "maybe-reversed",
            levelDb: [-9, -8, -3, -10],
            currentIndex: 0,
            repeatIndex: 2,
            bestOtherAdvantageDb: 6,
            confirmedAdvantageDb: 5.5,
        };
    });
    run.eq(
        [dr.expl.key, dr.expl.vars.d, dr.expl.vars.c],
        ["flow.dr1.e", { word: "flow.dir.back" }, { word: "flow.dir.front" }],
        "可能放反的说明用叫法写是哪一面更响、比哪一面响，不写方向编号",
    );
    const gen = R("direction", ["direction"], (s) => {
        s.results.direction = {
            ...s.results.direction,
            kind: "maybe-reversed",
            levelDb: [-9, null, null, null],
            currentIndex: 0,
            repeatIndex: -1,
            bestOtherAdvantageDb: 6,
            confirmedAdvantageDb: 5.5,
        };
    });
    run.eq(gen.expl.key, "flow.dr1.e.gen", "找不到更响的是哪一面时不编一个，写“另一个方向”");
    // 卡上的数就是雷达上的差：当前方向最响时是最响的其他方向离它多远，别的方向更响时是当前方向离最响的多远
    const fromRadar = (m) => {
        const rel = m.viz.rel;
        return "+" + meter.fmtDb(Math.abs(rel[0] === 0 ? Math.max(...rel.slice(1)) : rel[0]));
    };
    for (const [label, dir] of [
        ["方向对", { kind: "best", levelDb: [-3, -9, -10, -8], currentIndex: 0, bestOtherAdvantageDb: -5.7 }],
        [
            "可能放反（复测那一对的差更小）",
            {
                kind: "maybe-reversed",
                levelDb: [-9, -8, -2.8, -10],
                currentIndex: 0,
                repeatIndex: 2,
                bestOtherAdvantageDb: 6.2,
                confirmedAdvantageDb: 5.9,
            },
        ],
        [
            "没确认成立",
            {
                kind: "uncertain",
                levelDb: [-6, -1.9, -9, -8],
                currentIndex: 0,
                bestOtherAdvantageDb: 4.1,
                confirmedAdvantageDb: 0,
            },
        ],
        [
            "当前方向不是第 1 个",
            { kind: "uncertain", levelDb: [-4, -7, -9, -8], currentIndex: 1, bestOtherAdvantageDb: 3 },
        ],
        [
            "正好在舍入的边上",
            { kind: "best", levelDb: [-3.25, -8.3, -10, -9], currentIndex: 0, bestOtherAdvantageDb: -5.05 },
        ],
    ]) {
        const m = R("direction", ["direction"], (s) => {
            s.results.direction = { ...s.results.direction, repeatIndex: -1, confirmedAdvantageDb: null, ...dir };
        });
        run.eq(m.cards[0].nums[0].text, fromRadar(m), `${label}：卡上的数和雷达上的差一样`);
    }
    run.eq(gen.viz, null, "电平不全时不画雷达：缺读数的方向不当成 0 dB");
    const turned = R("direction", ["direction"], (s) => {
        s.results.direction = { ...s.results.direction, levelDb: [-6, -2, -9, -8], currentIndex: 1 };
    });
    run.eq(
        [turned.viz.rel, turned.viz.names],
        [
            [0, -7, -6, -4],
            ["flow.dir.side", "flow.dir.back", "flow.dir.other", "flow.dir.front"],
        ],
        "当前方向不是第 1 个时：雷达把它转到最上面，每个点的叫法仍跟着录音的先后",
    );
}
run.eq(R("position", ["position"]).cards.length, 4, "位置：四张结果卡");

// 位置结果页：四张卡都不分档；距离只有前后对比与一条弱提示；推荐距离取自快照
{
    const dist = (kind, patch = {}, advice = {}) =>
        R("position", ["position"], (s) => {
            s.results.distance = { ...s.results.distance, kind, ...patch };
            s.advice = { ...s.advice, ...advice };
        });
    const kinds = ["unknown", "conflicting", "maybe-too-far", "closer", "farther", "no-change"];
    run.eq(
        kinds.map((k) => dist(k, { closeEvidence: 2, farEvidence: 2 }).expl.key),
        kinds.map((k) => `flow.pr.e.${k}`),
        "位置结果页：每一种距离情形各有一句说明",
    );
    run.eq(
        [dist("closer", { closeEvidence: 2 }).expl.vars.n, dist("farther", { farEvidence: 1 }).expl.vars.n],
        [2, 1],
        "更近、更远：写指向它的项数，取自快照",
    );
    run.eq(dist("no-change").acts, [], "没有明显变化：不给动作");
    run.eq(
        dist("maybe-too-far", {}, { distance: "move-closer" }).acts.map((a) => a.key),
        ["flow.pr.a.closer"],
        "可能离远了：动作跟着原生侧的 move-closer",
    );
    run.eq(dist("maybe-too-far").acts, [], "不给 move-closer 时界面不自己加动作");
    run.eq(
        R("position", ["position"], (s) => {
            s.results.plosive = { ...s.results.plosive, severity: "heavy", tone: "red" };
            s.advice = { ...s.advice, plosive: "constructor", sibilance: "__proto__" };
        }).acts,
        [],
        "原生端给了原型上的名字当建议：当作没有建议，不报错",
    );
    run.eq(
        ["closer", "farther", "no-change"].map((k) => dist(k, {}, { distance: "move-closer" }).acts.length),
        [0, 0, 0],
        "move-closer 只在“可能离远了”时出现：别的情形即使收到也不加动作",
    );
    run.eq(
        [
            dist("closer", { closeEvidence: undefined }).expl.key,
            dist("farther", { farEvidence: Number.NaN }).expl.key,
            dist("farther", { farEvidence: 0 }).expl.key,
            dist("closer", { closeEvidence: 1 }).expl.key,
        ],
        ["flow.pr.e.unknown", "flow.pr.e.unknown", "flow.pr.e.unknown", "flow.pr.e.closer"],
        "更近、更远的项数缺失、不是数或为 0：按“还不够判断”写，不露出占位符，也不写“0 项指向它”；1 项起照写",
    );
    // 较差时的提示按卡的顺序列在动作里；喷麦、齿音、口水音的建议只来自 advice，不影响距离那一格
    const tips = R("position", ["position"], (s) => {
        s.results.plosive = { ...s.results.plosive, severity: "heavy", tone: "red" };
        s.results.click = { ...s.results.click, severity: "heavy", tone: "red" };
        s.advice = { ...s.advice, plosive: "pop-filter-or-back-off", click: "drink-water" };
    });
    run.eq(
        tips.acts.map((a) => a.key),
        ["flow.tip.s.pop-filter-or-back-off", "flow.tip.s.drink-water"],
        "位置结果页：喷麦、口水音较差的提示按卡的顺序列在动作里（右栏用短句，完整的在详情里）",
    );
    // D/R 没有建议键：较差（原生给红）时界面给固定的提示，排在最前；一般、过期、要再测都不给
    const drPoor = (patch) =>
        R("position", ["position"], (s) => {
            s.results.directRatio = { ...s.results.directRatio, drDb: 3.3, severity: "heavy", tone: "red", ...patch };
        });
    run.eq(
        drPoor().acts.map((a) => a.key),
        ["flow.tip.s.dr"],
        "D/R 较差：位置结果页给“靠近一点”的提示",
    );
    run.eq(
        R("position", ["position"], (s) => {
            s.results.plosive = { ...s.results.plosive, severity: "moderate", tone: "amber" };
            s.advice = { ...s.advice, plosive: "pop-filter-or-back-off" };
        }).acts,
        [],
        "原生给了建议键但卡不是较差（一般）：不给提示，提示只跟着较差走",
    );
    const drFar = R("position", ["position"], (s) => {
        s.results.directRatio = { ...s.results.directRatio, drDb: 3.3, severity: "heavy", tone: "red" };
        s.results.distance = { ...s.results.distance, kind: "maybe-too-far" };
        s.advice = { ...s.advice, distance: "move-closer" };
    });
    run.eq(
        drFar.acts.map((a) => a.key),
        ["flow.pr.a.closer"],
        "已经说了可能离远了、靠近：D/R 的“靠近一点”不再重复",
    );
    run.eq(
        [
            drPoor({ drDb: 8, severity: "moderate", tone: "amber" }).acts,
            drPoor({ stale: true }).acts,
            drPoor({ reliability: "retest", retestReason: "too-short", tone: "none" }).acts,
        ],
        [[], [], []],
        "D/R 一般、过期、要再测：不给提示",
    );
    const both = R("position", ["position"], (s) => {
        s.results.sibilance = { ...s.results.sibilance, severity: "heavy", tone: "red" };
        s.advice = { ...s.advice, distance: "move-closer", sibilance: "angle-soften-de-ess" };
        s.results.distance = { ...s.results.distance, kind: "maybe-too-far" };
    });
    run.eq(
        both.acts.map((a) => a.key),
        ["flow.pr.a.closer", "flow.tip.s.angle-soften-de-ess"],
        "可能离远了的动作在前，轻提示在后",
    );
    run.eq(both.more, null, "两条建议：都列出来，没有“另有”那一行");
    // 右栏最多列两条：“靠近一点”总在第一条，其余按卡的顺序；多出来的只写条数（一条和两条各用一个键，英文分单复数）
    const poorAll = (closer) =>
        R("position", ["position"], (s) => {
            s.results.directRatio = { ...s.results.directRatio, drDb: 3.3, severity: "heavy", tone: "red" };
            for (const sec of ["plosive", "sibilance", "click"])
                s.results[sec] = { ...s.results[sec], severity: "heavy", tone: "red" };
            s.advice = {
                ...s.advice,
                plosive: "pop-filter-or-back-off",
                sibilance: "angle-soften-de-ess",
                click: "drink-water",
                ...(closer ? { distance: "move-closer" } : {}),
            };
            if (closer) s.results.distance = { ...s.results.distance, kind: "maybe-too-far" };
        });
    run.eq(
        [poorAll(false).acts.map((a) => a.key), poorAll(false).more],
        [["flow.tip.s.dr", "flow.tip.s.pop-filter-or-back-off"], { key: "flow.rs.more", vars: { n: 2 } }],
        "四项较差：右栏只列 D/R 与喷麦两条，另有 2 条（齿音、口水音）",
    );
    run.eq(
        [poorAll(true).acts.map((a) => a.key), poorAll(true).more],
        [["flow.pr.a.closer", "flow.tip.s.pop-filter-or-back-off"], { key: "flow.rs.more", vars: { n: 2 } }],
        "可能离远了加三项较差：“靠近一点”在第一条（D/R 不重复），另有 2 条",
    );
    const three = R("position", ["position"], (s) => {
        for (const sec of ["plosive", "sibilance", "click"])
            s.results[sec] = { ...s.results[sec], severity: "heavy", tone: "red" };
        s.advice = {
            ...s.advice,
            plosive: "pop-filter-or-back-off",
            sibilance: "angle-soften-de-ess",
            click: "drink-water",
        };
    });
    run.eq(
        [three.acts.map((a) => a.key), three.more],
        [
            ["flow.tip.s.pop-filter-or-back-off", "flow.tip.s.angle-soften-de-ess"],
            { key: "flow.rs.more.one", vars: { n: 1 } },
        ],
        "三条建议：列前两条，另有 1 条用单数的键",
    );
    run.eq([tips.more, dist("no-change").more], [null, null], "两条及以下：没有“另有”那一行");
    run.eq(
        R("position", ["position"], (s) => {
            s.results.distance = { ...s.results.distance, kind: "too-close" };
        }).expl.key,
        "flow.pr.e.unknown",
        "不认识的距离情形（旧的原生端）：按“还不够判断”写，不留键名",
    );
    run.eq(
        R("position", ["position"], (s) => {
            delete s.results.distance;
        }).expl.key,
        "flow.pr.e.unknown",
        "没有距离结果：按“还不够判断”写",
    );
    const p = R("position", ["position"]);
    run.eq(
        p.cards.map((c) => [c.id, c.word, c.tone]),
        ["dr", "plosive", "sib", "mouth"].map((id) => [id, "flow.w.v.good", "green"]),
        "位置：四张卡按 severity 写词，颜色用原生给的 tone（这里都是优秀、绿）",
    );
    // 三档的词：light、moderate、heavy 是优秀、一般、较差；要再测是“无法判断”；没分档或不认识的 severity 是“未分档”
    const card = (id, sec, patch) =>
        R("position", ["position"], (s) => {
            s.results[sec] = { ...s.results[sec], ...patch };
        }).cards.find((c) => c.id === id);
    run.eq(
        [
            card("plosive", "plosive", { severity: "moderate", tone: "amber" }),
            card("sib", "sibilance", { severity: "heavy", tone: "red" }),
            card("mouth", "click", { reliability: "retest", retestReason: "too-short", tone: "none" }),
            card("mouth", "click", { severity: "constructor" }),
            card("sib", "sibilance", { graded: false, tone: "none" }),
            card("dr", "directRatio", { lowerBoundOnly: true, drDb: 7, graded: false, tone: "none" }),
        ].map((c) => [c.word, c.tone]),
        [
            ["flow.w.v.fair", "amber"],
            ["flow.w.v.poor", "red"],
            ["flow.w.unk", "none"],
            ["flow.w.ungraded", "green"],
            ["flow.w.ungraded", "none"],
            ["flow.w.ungraded", "none"],
        ],
        "三档的词与颜色：一般琥珀、较差红；要再测是“无法判断”；没分档（D/R 下限低于优秀的线、齿音比不了）是“未分档”",
    );
    // 三档的线只在详情里写，数值取自 bands；没分档的卡不写线，缺 bands 也不写
    run.eq(
        p.cards.map((c) => c.lines),
        [
            { key: "flow.lines.dr", vars: { a: "+12", b: "+5" } },
            { key: "flow.lines.plosive", vars: { a: "+9", b: "+15", m: 2 } },
            { key: "flow.lines.db", vars: { a: "−3", b: "+2" } },
            { key: "flow.lines.mouth", vars: { a: "45", b: "75" } },
        ],
        "三档的线取自 bands：D/R 12/5、喷麦 9/15（较差要至少两下）、齿音 −3/+2、口水音每分钟 45/75",
    );
    run.eq(
        [
            card("sib", "sibilance", { graded: false, tone: "none" }).lines,
            R("position", ["position"], (s) => {
                delete s.bands;
            }).cards.map((c) => c.lines),
        ],
        [null, [null, null, null, null]],
        "没分档的卡不写线；旧的原生端没有 bands 也不写",
    );
    run.eq(
        card("plosive", "plosive", { reliability: "retest", retestReason: "too-short", tone: "none" }).lines,
        null,
        "要再测的卡没有结论，不写线",
    );
    run.eq(card("plosive", "plosive", {}).note, { key: "flow.cd.plosive.note" }, "喷麦卡写明“取最重的一下”");
    run.eq(
        [
            card("plosive", "plosive", {}).count,
            card("plosive", "plosive", { severity: "moderate", eventsOverModerate: 2, eventsOverHeavy: 0 }).count,
            card("plosive", "plosive", { severity: "heavy", eventsOverModerate: 4, eventsOverHeavy: 2 }).count,
            card("plosive", "plosive", { severity: "moderate", eventsOverModerate: 3, eventsOverHeavy: 1 }).count,
            card("plosive", "plosive", { eventsOverModerate: undefined }).count,
            card("plosive", "plosive", { reliability: "retest", retestReason: "too-short", tone: "none" }).count,
            card("plosive", "plosive", { severity: "constructor" }).count,
        ],
        [
            { key: "flow.cd.plosive.over.m", vars: { k: 0, n: 6 } },
            { key: "flow.cd.plosive.over.m", vars: { k: 2, n: 6 } },
            { key: "flow.cd.plosive.over.h", vars: { k: 2, n: 6 } },
            { key: "flow.cd.plosive.over.h", vars: { k: 1, n: 6 } },
            null,
            null,
            null,
        ],
        "喷麦卡上的个数：有字超过较差线就数它（只有一下时卡是一般），其余数超过一般线的字；计数缺了、要再测或没分档时不写",
    );
}

// 推荐距离：数值全取自快照，耳机麦没有
{
    const rd = (patch) => flow.recDistance(snap(patch));
    run.eq(
        rd({}),
        { key: "flow.rd.r", vars: { a: "15", min: "10", max: "30" } },
        "电容、USB、不确定：约一个数，再写不小于、不大于",
    );
    run.eq(
        rd({ micType: "dynamic", recommendedDistance: recommendedDistanceOf("dynamic") }),
        { key: "flow.rd", vars: { a: "5–10" } },
        "动圈：约一段，范围与它相同时不重复写",
    );
    run.eq(rd({ micType: "headset", recommendedDistance: null }), null, "耳机麦（null）：不显示");
    run.eq(rd({ recommendedDistance: undefined }), null, "旧的原生端没有这一项：不显示");
    run.eq(
        rd({ recommendedDistance: { aroundLowCm: 20, aroundHighCm: 20, minCm: 12, maxCm: 40 } }),
        { key: "flow.rd.r", vars: { a: "20", min: "12", max: "40" } },
        "数值随快照走，不是写死的 15/10/30",
    );
    run.eq(
        rd({ recommendedDistance: { aroundLowCm: 15, aroundHighCm: 15, minCm: 10 } }),
        null,
        "字段不全（缺 maxCm）：不显示，不写 undefined",
    );
    run.eq(flow.prepModel(snap(), "position").rec, rd({}), "位置步的准备页带推荐距离");
    run.eq(flow.prepModel(snap(), "gain").rec, null, "其他步的准备页没有推荐距离");
    run.eq(
        flow.prepModel(snap({ micType: "headset", recommendedDistance: null }), "position").rec,
        null,
        "耳机麦：准备页不显示",
    );
    run.eq(R("position", ["position"]).rec, rd({}), "位置结果页带推荐距离");
}

// 叠卡摘要：位置步写读数，不写档位词
{
    const sum = flow.peekSegments(done(snap(), ["gain", "position"]), "position").map((g) => [g.key, g.vars.n]);
    run.eq(
        sum,
        [
            ["flow.sum.dr", "+13.8"],
            ["flow.sum.plosive", "+2.0"],
            ["flow.sum.sib", "−6.0"],
            ["flow.sum.mouth", "3"],
        ],
        "位置摘要：D/R、喷麦、齿音、口水音只写读数；齿音写卡上的主数字，6-12 kHz 比元音",
    );
    const low = done(snap(), ["gain", "position"]);
    low.results.gain = { ...low.results.gain, band: "too-quiet" };
    run.eq(
        flow.peekSegments(low, "position").map((g) => g.key),
        ["flow.sum.dr.doubt", "flow.sum.plosive", "flow.sum.sib", "flow.sum.mouth"],
        "增益过低：位置摘要只在 D/R 后面写“存疑”",
    );
    const narrow = done(snap(), ["position"]);
    narrow.results.sibilance = { ...narrow.results.sibilance, highBandDisabled: true };
    const seg = flow.peekSegments(narrow, "position")[2];
    run.eq([seg.key, seg.vars.n], ["flow.sum.sib.lv", "−12.0"], "高频项关闭：齿音摘要写 3-6 kHz 的电平");
}
run.eq(flow.resultModel(snap(), "gain"), null, "没有结果时结果页没有数据");

// 评审补的边界：旧的原生端没有 bands 或 live 时不进测试中视图；已完成的房间结果读数为空时摘要卡不崩；
// “有效拍手不够”的原因里要有数字（原因词条里有 {need} 占位符）
{
    const noLive = running("gain", {});
    delete noLive.live;
    run.eq(flow.remoteModel(noLive), null, "快照没有 live：不进测试中视图");
    const noBands = running("gain", {});
    delete noBands.bands;
    run.eq(flow.remoteModel(noBands), null, "快照没有 bands：不进测试中视图");
    const gated = done(snap(), ["room"]);
    gated.results.reverb = { ...gated.results.reverb, gated: true, tMidSec: null };
    let seg = null;
    let threw = false;
    try {
        seg = flow.peekSegments(gated, "room");
    } catch {
        threw = true;
    }
    run.check(!threw && seg.length === 1, "房间已完成但读数为空：摘要卡不抛错");
    const few = done(snap(), ["room"]);
    few.results.reverb = {
        ...few.results.reverb,
        gated: true,
        tMidSec: null,
        reliability: "retest",
        retestReason: "few-claps",
    };
    few.steps.room.status = "invalid";
    few.live.clapsNeeded = 4;
    const fm = flow.resultModel(few, "room");
    run.check(
        fm.cards[0].why === "flow.cf.why.fewclaps" && fm.cards[0].need === 4,
        "房间失败：原因里的“需要几次”取自 live.clapsNeeded",
    );
    // 有读数但原生要再测（confidence 为 retest）：band 仍可能写着 normal，不写档位、不写房间建议
    const unsure = done(snap(), ["room"]);
    unsure.results.reverb = {
        ...unsure.results.reverb,
        band: "normal",
        tMidSec: 0.35,
        gated: false,
        reliability: "retest",
        retestReason: "low-pnr",
    };
    const um = flow.resultModel(unsure, "room");
    run.eq(
        [um.cards[0].word, um.cards[0].nums.length, um.cards[0].retest, um.cards[0].why, um.expl.key],
        ["flow.w.unk", 0, true, "flow.cf.why.tail", "flow.rf.e.retest"],
        "房间读数要再测：卡上不写档位与 T20，写原因，说明句只说不够确定",
    );
    run.check(
        !um.acts.some((a) => a.key === "flow.rr.a.ok") && um.ctas[0].retest === "room",
        "房间读数要再测：不给“房间正常”的动作，主按钮重测房间",
    );
    run.eq(
        [um.side, um.acts.length, "more" in um],
        [true, 3, false],
        "房混失败、没有拍手小图时右栏照旧列三条建议：“最多两条”只管距离页",
    );
    // 重开工程读回来的房间失败结果：逐下的判定只在测的时候有、不存，live.claps 是空的。说明句不能写“0 次里只有 0 次有效”，
    // 也不画空的拍手小图
    const saved = done(snap({ restored: true }), ["room"]);
    saved.results.reverb = { ...saved.results.reverb, gated: true, tMidSec: null };
    saved.live = { ...saved.live, claps: [], clapDetails: [] };
    const sm = flow.resultModel(saved, "room");
    run.eq(
        [sm.expl.key, sm.viz, sm.side],
        ["flow.rf.e.retest", null, true],
        "读回来的房间失败结果：说明句不写次数，不画空的拍手小图，说明放到右栏",
    );
    const counted = done(snap(), ["room"]);
    counted.results.reverb = { ...counted.results.reverb, gated: true, tMidSec: null };
    counted.live = { ...counted.live, claps: ["valid", "too-soft", "valid"] };
    const cm = flow.resultModel(counted, "room");
    run.eq(
        [cm.expl.key, cm.expl.vars.total, cm.expl.vars.valid, cm.viz.kind, cm.side],
        ["flow.rf.e", 3, 2, "slots", false],
        "刚测完的房间失败结果：说明句写几次里几次有效，画拍手小图",
    );
    const unsure2 = done(snap(), ["room"]);
    unsure2.results.reverb = { ...unsure2.results.reverb, reliability: "retest", retestReason: "ambiguous" };
    run.eq(
        flow.resultModel(unsure2, "room").cards[0].why,
        "flow.cf.why.unsure",
        "原生要再测但没给我们认识的原因：写通用的“读数不够确定”，不编具体原因",
    );
}

{
    const bare = snap();
    delete bare.bands;
    run.check(
        !flow.prepModel(bare, "gain").items.includes("flow.ms.target"),
        "快照没有 bands：增益准备页不列目标区间一条",
    );
    run.check(flow.prepModel(snap(), "gain").items.includes("flow.ms.target"), "有 bands 时增益准备页列出目标区间");
}

// ---- ④ 数字随快照走 ----
const alt = {
    ...BANDS,
    tpQuietDbfs: -20,
    tpLoudDbfs: -10,
    tpTooQuietDbfs: -30,
    tpTooLoudDbfs: -4,
    targetPeakDbfs: -15,
};
const viz1 = flow.gainViz(BANDS, -8.4);
const viz2 = flow.gainViz(alt, -8.4);
run.check(JSON.stringify(viz1.segs) !== JSON.stringify(viz2.segs), "改 bands，增益区间条的边界跟着变");
run.eq(viz2.segs.find((s) => s[3] === "flow.w.fit").slice(0, 2), [-20, -10], "“合适”一段正好是 bands 里的下限到上限");
const lowAt = (bands) => {
    const s = done(snap(), ["gain"]);
    s.bands = bands;
    s.results.gain = { ...s.results.gain, band: "quiet", tone: "amber", truePeakDbfsL: -14.6, truePeakDbfsR: -14.6 };
    return flow.resultModel(s, "gain").acts[0].vars.n;
};
run.check(lowAt(BANDS) !== lowAt(alt), "改目标峰值，“要调多少 dB”的数跟着变");
run.eq(flow.t20Viz(BANDS, 0.62).dom[0], 0, "T20 区间条从 0 起");
run.eq(flow.snrViz(alt, 40).segs.length, 3, "信噪比区间条三段");

// ---- ⑤ 左栏 ----
run.eq(meter.ratio(-80), 0, "刻度底是 −80 dB");
run.eq(meter.ratio(0), meter.ratio(0, -80) * 1, "0 dB 在刻度上的位置");
run.check(meter.ratio(6) === 1 && meter.ratio(Number.NaN) === 0, "超过上限画满，非数值当作底");
let lv = meter.rest();
lv = meter.advance(lv, -8, 16);
run.check(lv.db === -8 && lv.peakDb === -8, "液面瞬时升到峰值，峰值线跟着");
const fall = meter.advance(lv, -80, 100);
run.check(fall.db < -8 && fall.db > -80 && fall.peakDb === -8, "回落有速度，峰值保持");
const held = meter.advance({ ...fall, heldMs: 3000 }, -80, 100);
run.check(held.peakDb < -8, "保持时间过后峰值才回落");
run.eq(meter.fmtDb(-6.04), "−6.0", "负号用 U+2212");
run.eq(meter.fmtDb(-0.04), "0.0", "舍入到 0 不带负号");
run.eq(meter.targetZone(BANDS), { lo: -12, hi: -6 }, "目标区间取自 bands");
run.eq(meter.targetZone(null), null, "没有 bands 就不画目标区间");
const pill = (c, device) => {
    const s = snap();
    Object.assign(s.connect, c);
    Object.assign(s.device, device);
    return meter.signalPill(s);
};
run.eq(pill({ signalState: "no-callback" }).tone, "red", "药丸：没收到音频是红色");
run.eq(pill({ signalState: "very-low-noise" }).tone, "amber", "药丸：信号极低是琥珀色");
run.eq(
    pill({ signalState: "near-silence" }),
    pill({ signalState: "all-zero-from-start" }),
    "药丸：几乎没有声音和全零一样，红色、同一句",
);
run.eq(pill({ signalState: "waiting" }).tone, "gray", "药丸：等你出声是灰色");
run.check(
    pill({ signalState: "ok", channelPrompt: "one-silent", analysedChannel: "right" }, st).act,
    "药丸：声道提示可点",
);
run.check(
    pill({ signalState: "no-callback", channelPrompt: "one-silent" }, st).tone === "red",
    "药丸：红色压过声道提示",
);
run.eq(pill({ signalState: "ok" }).tone, "green", "药丸：信号正常是绿色");
const marks = meter.markList(done(snap(), ["quiet", "position"]));
run.check(marks.length > 0 && marks.every((m) => Number.isFinite(m.mean ?? m.at ?? 0)), "结果标记：测完后管上有标记");
run.eq(meter.markList(snap()), [], "没有结果时没有标记");

// ---- 流程模拟：时间到了才出结果，取消回到空闲 ----
{
    const s = snap();
    let pushes = 0;
    const sim = createFlowSim(s, { push: () => pushes++ });
    run.eq(sim.begin("gain"), true, "模拟：开始增益");
    run.eq(sim.begin("quiet"), false, "模拟：已有步骤在跑时再开始回 busy");
    sim.advance(PLAN_SEC.gain - 1);
    run.eq(s.steps.gain.status, "running", "模拟：时间没到仍在跑");
    sim.advance(1);
    run.check(s.steps.gain.status === "done" && !!s.results.gain, "模拟：时间到了出结果");
    sim.begin("room");
    sim.advance(20);
    run.check(s.live.claps.length > 0, "模拟：房间步结束后拍手记录保留");
    sim.begin("position");
    sim.cancel();
    run.check(s.steps.position.status === "idle" && sim.runningStep() === null, "模拟：没做过的步骤取消，回到空闲");
    run.check(pushes > 0, "模拟：每次变化都推送");
    // 和插件一样（桥契约 cancelStep）：做过的步骤重测时取消，回到开始前的状态，旧结果不动，runs 与证据版本不加
    const before = { runs: s.steps.gain.runs, rev: s.steps.gain.evidenceRev, result: JSON.stringify(s.results.gain) };
    sim.begin("gain");
    sim.advance(1);
    sim.cancel();
    run.eq(
        [s.steps.gain.status, s.steps.gain.runs, s.steps.gain.evidenceRev, JSON.stringify(s.results.gain)],
        ["done", before.runs, before.rev, before.result],
        "模拟：做过的步骤重测时取消，仍是 done，runs、证据版本与旧结果不变",
    );
    // 进行中报了改动：假桥只标区段、不动进行中的这一步；插件取消只恢复步骤状态，过期按区段算，所以是 stale
    sim.begin("gain");
    s.results.gain.stale = true;
    sim.cancel();
    run.eq(
        s.steps.gain.status,
        "stale",
        "模拟：进行中报了改动再取消，旧结果已过期，这一步是 stale（不是开始前的 done）",
    );
    s.results.gain.stale = false;
    s.steps.gain.status = "stale";
    sim.begin("gain");
    sim.cancel();
    run.eq(s.steps.gain.status, "stale", "模拟：过期的步骤重测时取消，仍是 stale");
    const doneOnce = s.steps.gain.runs;
    sim.begin("gain");
    sim.advance(PLAN_SEC.gain);
    run.eq([s.steps.gain.status, s.steps.gain.runs], ["done", doneOnce + 1], "模拟：重测做完，runs 加 1");
}

// ---- 流程模拟：手动分段（缺省）与自动推进 ----
{
    const s = snap();
    const sim = createFlowSim(s, { push: () => {} });
    sim.begin("position");
    run.check(!s.live.waiting && s.live.need === "claps" && !s.live.canEnd, "模拟·手动：第一段随开始直接开始");
    run.eq(sim.endPhase(), "not-enough", "模拟·手动：没收够不能结束");
    run.eq(sim.startPhase(), "no-phase", "模拟·手动：进行中不能再开始");
    sim.advance(8);
    run.eq(s.live.taps, ["clipped", "valid", "unmeasured", "valid"], "模拟·手动：轻拍每一下都有判定");
    run.check(s.live.canEnd && s.live.needLeft === 0, "模拟·手动：收够之后可以结束");
    sim.advance(2);
    run.check(
        s.live.waiting && s.live.phase === "plosive" && s.live.rounds === 1 && s.live.taps.length === 0,
        "模拟·手动：轻拍凑够三下有效自己往下走，下一段（字表合成一段）等开始",
    );
    const before = s.steps.position.progressSec;
    sim.advance(30);
    run.check(s.live.waiting && s.steps.position.progressSec === before, "模拟·手动：待开始时不推进");
    run.eq(sim.startPhase(), "ok", "模拟·手动：开始下一段");
    sim.advance(7);
    run.eq(sim.endPhase(), "ok", "模拟·手动：结束");
    run.check(s.live.waiting && s.live.phase === "sibilant", "模拟·手动：结束后下一段等开始");
    sim.startPhase();
    sim.advance(20);
    run.check(s.live.waiting && s.live.phase === "natural", "模拟·手动：到上限自动结束");
    sim.cancel();
    // 轻拍到上限有效的不够：退回待开始重拍；削波的几下本来够数时说“拍轻一点”
    for (const [taps, notice] of [
        [["valid"], "redo"],
        [["clipped", "valid"], "clap-clipped"],
    ]) {
        sim.setTaps(taps);
        sim.begin("position");
        sim.advance(20);
        run.check(
            s.live.waiting && s.live.phase === "soft-clap" && s.live.notice === notice && s.live.taps.length === 0,
            `模拟·手动：轻拍到上限有效的不够，退回待开始重拍（${notice}）`,
        );
        sim.cancel();
    }
    const a = snap();
    const auto = createFlowSim(a, { push: () => {} }, { phases: "auto" });
    auto.begin("position");
    run.eq(auto.endPhase(), "no-phase", "模拟·自动：没有可以结束的段");
    run.eq(
        [auto.backPhase(), auto.redoPhase(), auto.finishPhase()],
        ["no-phase", "no-phase", "no-phase"],
        "模拟·自动：不能回到上一段、没有停住",
    );
    auto.advance(6);
    run.check(!a.live.waiting && a.live.phase === "plosive" && a.live.need === "none", "模拟·自动：段与段首尾相接");
    // 接通是一轮观察窗：按时长结束；setInput 给了信号状态才写进快照
    const c = snap();
    const obs = createFlowSim(c, { push: () => {} });
    obs.begin("connect");
    obs.advance(5);
    run.eq(obs.runningStep(), "connect", "模拟·接通：一轮观察没到时长还在跑");
    obs.advance(1);
    run.check(obs.runningStep() === null && c.connect.signalState === "waiting", "模拟·接通：没给输入，信号状态不变");
    obs.setInput("ok");
    obs.begin("connect");
    obs.advance(6);
    run.eq(c.connect.signalState, "ok", "模拟·接通：给了输入，一轮结束时写进快照");
    // “最该改”里的无信号和插件一样：waiting、ok 之外都算（Advice.cpp 的 signalProblem），固定排第一，恢复后拿掉
    for (const state of api.ENUM_SIGNAL_STATE) {
        const problem = state !== "waiting" && state !== "ok";
        for (const old of [["room"], ["no-signal", "room"], ["room", "no-signal"]]) {
            const f = snap({ fixes: [...old] });
            const sim = createFlowSim(f, { push: () => {} });
            sim.setInput(state);
            sim.begin("connect");
            sim.advance(6);
            run.eq(f.fixes, problem ? ["no-signal", "room"] : ["room"], `模拟·接通 ${state}：原有 ${old.join("、")}`);
        }
    }
}

// ---- ⑥ 增益没过关 ----
{
    // 四步都做完；gain 改增益的读数
    const four = (gain = {}) => {
        const s = done(snap(), ["gain", "quiet", "room", "position"]);
        for (const id of ["gain", "quiet", "room", "position"]) Object.assign(s.steps[id], { runs: 1, doneAtMs: 1000 });
        Object.assign(s.results.gain, gain);
        return s;
    };
    const locked = (gain) => flow.gainLock(four(gain));
    run.eq(flow.gainLock(snap()), "untested", "没有增益结果：锁");
    run.eq(
        [
            locked({ stale: true }),
            locked({ band: "too-quiet" }),
            locked({ band: "too-loud" }),
            locked({ digitalClip: true }),
            locked({ maybeFlatTop: true }),
            locked({ band: "too-loud", digitalClip: true }),
            locked({ band: "too-quiet", stale: true }),
        ],
        ["stale", "low", "high", "clip", "clip", "clip", "stale"],
        "锁的原因：过期、过低、过高、削波（疑似削顶也算），过期排在读数前面，削波排在档位前面",
    );
    run.eq(
        [locked({ band: "quiet" }), locked({ band: "loud" }), locked({})],
        [null, null, null],
        "偏低、偏高、合适：不锁",
    );
    const high = four({ band: "too-loud" });
    run.eq(
        flow.STEP_IDS.filter((id) => flow.stepGate(high, id)),
        ["quiet", "room", "position"],
        "只锁底噪、房混、距离；接通、指向、增益不锁",
    );
    run.eq(
        [flow.stepGate(high, "room", 2), flow.stepGate(high, "position", 2), flow.stepGate(high, "room", 0)],
        [null, null, "high"],
        "已知悉记的是按下时的那次结果（gainMark）：和现在的是同一次才算，三步一起解锁",
    );
    high.results.gain.stale = true;
    run.eq(
        [flow.stepGate(high, "room", 2), flow.stepGate(high, "room", flow.gainMark(high))],
        ["stale", null],
        "按下以后结果才过期：之前的已知悉不算（窗口关着时过期的，重开也一样）；过期以后按的才算",
    );
    high.results.gain.stale = false;
    high.steps.gain.runs = 2;
    run.eq(flow.stepGate(high, "room", 2), "high", "增益重测过：之前的已知悉不算");
    run.eq(
        [flow.stepGate(snap(), "quiet", 0), flow.stepGate(snap(), "quiet", null)],
        [null, "untested"],
        "没测过增益也能知悉（记 0），0 和没按过不是一回事",
    );
    run.eq(
        ["untested", "stale", "low", "high", "clip"].map(flow.gateTitle),
        ["flow.gate.t.untested", "flow.gate.t.stale", "flow.gate.t", "flow.gate.t", "flow.gate.t"],
        "警告标题：没测过、过期各一句，其余同一句",
    );
    run.eq(
        ["untested", "stale", "before", "low", "high", "clip", "quiet"].map(flow.gateTone),
        ["amber", "amber", "amber", "red", "red", "red", "red"],
        "警告颜色：没测过、过期、增益调好之前测的是琥珀；测出来不合格和偏低是红",
    );
    const id0 = flow.gainIdentity(four());
    const later = four();
    later.steps.gain.doneAtMs += 1;
    run.eq(
        [
            flow.gainIdentity(four({ stale: true })) !== id0,
            flow.gainIdentity(later) !== id0,
            flow.gainIdentity(four({ band: "loud" })) === id0,
        ],
        [true, true, true],
        "增益结果的身份：过期、换了一次测量都变；同一次测量不变",
    );

    // 存疑
    const why = (s) => ["quiet", "room", "position"].map((id) => flow.gainDoubt(s, id));
    run.eq(why(four()), [null, null, null], "增益合适、先测增益：都不存疑");
    run.eq(why(four({ band: "too-loud" })), ["high", "high", "high"], "增益过高：三项都存疑");
    run.eq(why(four({ stale: true })), ["stale", "stale", "stale"], "增益过期：三项都存疑");
    run.eq(why(four({ band: "quiet" })), ["quiet", null, null], "增益偏低：只有底噪存疑（原来的规则）");
    run.eq(why(four({ band: "loud" })), [null, null, null], "增益偏高：不存疑");
    {
        const s = four({ band: "too-quiet" });
        s.results.noise.stale = true;
        s.results.reverb.stale = true;
        s.results.directRatio.stale = true;
        run.eq(why(s), [null, null, null], "结果自己过期了：仍写已过期，不写存疑");
        const r = four({ band: "too-quiet" });
        r.results.reverb.reliability = "retest";
        r.results.directRatio.reliability = "retest";
        run.eq(why(r).slice(1), [null, null], "房混、直混比本来就无法判断：不写存疑");
    }
    // 增益不好时测的（原生记在那一步上），之后只重测增益并且合格：旧结果不能变回没有存疑
    const past = (ids, gain = {}) => {
        const s = four(gain);
        for (const id of ids) s.steps[id].badGain = true;
        return s;
    };
    run.eq(
        why(past(["quiet", "room", "position"])),
        ["before", "before", "before"],
        "增益合格、三步是之前测的：仍存疑",
    );
    run.eq(why(past(["quiet"])), ["before", null, null], "只有底噪是之前测的：只有它存疑");
    run.eq(
        why(past(["quiet", "room"], { band: "quiet" })),
        ["quiet", "before", null],
        "现在的增益偏低：底噪按偏低说，房混仍是之前测的",
    );
    run.eq(why(past(["room"], { band: "too-loud" })), ["high", "high", "high"], "现在的增益没过关：先说现在的");
    {
        const s = past(["quiet", "room", "position"]);
        s.steps.gain.runs = 5;
        s.previous = { gain: { ...s.results.gain } };
        run.eq(why(s), ["before", "before", "before"], "增益之后又重测合格了几次：照样存疑，直到它们自己重测");
        s.results.reverb.stale = true;
        run.eq(why(s), ["before", null, "before"], "结果过期了的写已过期");
        for (const id of ["quiet", "room", "position"]) delete s.steps[id].badGain;
        run.eq(why(s), [null, null, null], "旧的原生端没有这个字段：不猜");
    }
    {
        // 预览里的模拟按同一套规则记：增益没过关时三步都记，偏低只记底噪
        const { badGainNow } = await at("web-preview/mock/results.js");
        for (const gain of [
            {},
            { band: "quiet" },
            { band: "loud" },
            { band: "too-quiet" },
            { band: "too-loud" },
            { digitalClip: true },
            { maybeFlatTop: true },
            { stale: true },
        ]) {
            const s = four(gain);
            run.eq(
                flow.STEP_IDS.filter((id) => badGainNow(s, id)),
                ["quiet", "room", "position"].filter((id) => flow.gainDoubt(s, id)),
                `增益 ${JSON.stringify(gain)}：此刻做完的步骤，记的和界面标的一致`,
            );
        }
        run.eq(badGainNow(snap(), "room"), true, "没有增益结果时做完：记");
    }
    // “可能离远了”由信噪比和 T20 推出来：底噪或房混存疑时不拿它当结论
    {
        const far = (s) => {
            Object.assign(s.results.distance, { kind: "maybe-too-far", empiricalLimitM: 0.4 });
            s.advice = { ...s.advice, distance: "move-closer" };
            const m = flow.resultModel(s, "position");
            return [m.expl.key, m.acts.some((a) => a.key === "flow.pr.a.closer")];
        };
        const yes = ["flow.pr.e.maybe-too-far", true];
        const no = ["flow.pr.e.unknown", false];
        run.eq(far(four()), yes, "增益合适：可能离远了，给靠近的动作");
        run.eq(far(four({ band: "quiet" })), yes, "增益偏低：照旧给");
        for (const gain of [{ band: "too-quiet" }, { band: "too-loud" }, { maybeFlatTop: true }, { stale: true }])
            run.eq(far(four(gain)), no, `增益 ${JSON.stringify(gain)}：底噪和房混存疑，不说可能离远了，也不让人挪话筒`);
        run.eq(far(past(["quiet"])), no, "底噪是增益调好之前测的：同样");
        run.eq(far(past(["room"])), no, "房混是增益调好之前测的：同样");
        run.eq(far(past(["position"])), yes, "只有距离是之前测的：信噪比和 T20 都可信，照旧给");
        const nearer = four({ band: "too-quiet" });
        Object.assign(nearer.results.distance, { kind: "closer", closeEvidence: 2 });
        run.eq(flow.distanceReading(nearer).shown, "closer", "前后对比不是推断，不受影响");
    }
    run.eq(
        [flow.doubtLine("high", ["quiet", "room"]).key, flow.doubtLine("before", ["position"]).vars],
        ["flow.doubt.bad", { items: { words: ["flow.doubt.i.dr"] } }],
        "说明的句子：过低、过高、削波同一句；写明是哪几项",
    );
    {
        // 三项写在句子中间：英文用小写；D/R 前面写明是距离，D/R 本身对得上卡名
        const { default: S } = await at("web/app/flow/flow-strings.js");
        const { words } = flow.doubtLine("bad", ["quiet", "room", "position"]).vars.items;
        run.eq(
            ["zh", "en", "fr"].map((lang) => words.map((k) => S[lang][k])),
            [
                ["底噪", "房混", "距离（D/R）"],
                ["noise floor", "room reverb", "distance (D/R)"],
                ["bruit de fond", "réverbération", "distance (D/R)"],
            ],
            "说明里三项的叫法",
        );
        run.check(
            ["zh", "en", "fr"].every((lang) => S[lang]["flow.card.dr"].includes("D/R")),
            "卡名里有 D/R，和说明里的叫法对得上",
        );
        // 增益过期不只是用户改过增益：挪了位置、宿主换了采样率也会，标题不说原因
        const titles = (key) => ["zh", "en", "fr"].map((lang) => S[lang][key].replace(/\u202f/g, " "));
        run.eq(
            titles("flow.gate.t.stale"),
            [
                "增益设置结果已过时，测试结果可能不准确",
                "The gain result is stale, so the test results may be inaccurate",
                "Le résultat du gain est obsolète : les résultats des tests peuvent être inexacts",
            ],
            "过期的标题只说结果过时，不说增益改过",
        );
        run.eq(
            titles("flow.gate.t.untested"),
            [
                "暂无增益测试结果，测试结果可能不准确",
                "No gain result yet, so the test results may be inaccurate",
                "Aucun résultat de gain pour l’instant : les résultats des tests peuvent être inexacts",
            ],
            "没测过增益的标题：说还没有增益的结果",
        );
        run.eq(
            S.zh["flow.doubt.before"],
            "以下结果是在增益调好之前测试的，存疑：{items}。请重测。",
            "增益调好之前测的那几项的说明（中文）",
        );
    }

    // 结果页
    const model = (s, id) => flow.resultModel(s, id);
    for (const [gain, tag] of [
        [{ band: "too-quiet" }, "过低"],
        [{ band: "too-loud" }, "过高"],
        [{ band: "too-loud", digitalClip: true }, "削波"],
        [{ maybeFlatTop: true }, "疑似削顶"],
    ]) {
        const m = model(four(gain), "gain");
        run.eq(
            [
                m.gate?.title.key,
                m.gate?.body.key,
                m.gate?.tone,
                m.ctas.map((c) => [c.key, !!c.primary, c.to ?? null]),
                m.acts.length > 0,
            ],
            [
                "flow.gate.t",
                "flow.gate.body",
                "red",
                [
                    ["flow.btn.retest.here", true, null],
                    ["flow.gate.go", false, "quiet"],
                ],
                true,
            ],
            `增益${tag}：结果页有同样的警告（红色），主按钮重新测试，“仍要继续”去下一步，要调多少的说明还在`,
        );
        run.eq(
            flow.holdCtas(m.ctas, "room").map((c) => [c.key, c.cont ?? null]),
            [
                ["flow.btn.retest.here", null],
                ["flow.gate.go", "room"],
            ],
            `增益${tag}：从报告发起的重测停在这一页时，“仍要继续”按队列走`,
        );
    }
    for (const gain of [{}, { band: "quiet" }, { band: "loud" }, { band: "too-loud", stale: true }])
        run.eq(!model(four(gain), "gain").gate, true, `增益 ${JSON.stringify(gain)}：结果页没有这条警告`);
    // 结果页上因增益存疑的卡：结论、读数、说明句和增益合适时一样，只有颜色和卡底那一行不同；跟着结论走的建议不给
    {
        const { default: S } = await at("web/app/flow/flow-strings.js");
        const { makeT } = await at("web/shared/dom.js");
        const { tv } = await at("web/app/flow/flow-ui.js");
        const { installDicts } = await at("web/shared/i18n.js");
        installDicts((await at("web/shared/strings-common.js")).default, S);
        const untested = () => {
            const s = four();
            delete s.results.gain;
            Object.assign(s.steps.gain, { status: "idle", runs: 0 });
            return s;
        };
        const REASONS = [
            // [原因, 快照, 说明条的颜色, 中文, 英文, 法文, 哪几步]
            [
                "low",
                four({ band: "too-quiet" }),
                "red",
                "存疑：增益过低",
                "Uncertain: gain too low",
                "Incertain : gain trop bas",
            ],
            [
                "quiet",
                four({ band: "quiet" }),
                "red",
                "存疑：增益偏低",
                "Uncertain: gain low",
                "Incertain : gain bas",
                ["quiet"],
            ],
            [
                "high",
                four({ band: "too-loud" }),
                "red",
                "存疑：增益过高",
                "Uncertain: gain too high",
                "Incertain : gain trop élevé",
            ],
            [
                "clip",
                four({ band: "too-loud", digitalClip: true }),
                "red",
                "存疑：增益削波",
                "Uncertain: clipped",
                "Incertain : écrêtage",
            ],
            [
                "flat",
                four({ maybeFlatTop: true }),
                "red",
                "存疑：增益可能削波",
                "Uncertain: may be clipped",
                "Incertain : peut-être écrêté",
            ],
            [
                "untested",
                untested(),
                "amber",
                "存疑：还没测增益",
                "Uncertain: gain not tested",
                "Incertain : gain non testé",
            ],
            [
                "stale",
                four({ stale: true }),
                "amber",
                "存疑：增益需要重测",
                "Uncertain: re-test the gain",
                "Incertain : gain à retester",
            ],
            [
                "before",
                past(["quiet", "room", "position"]),
                "amber",
                "存疑：增益调好之前测的",
                "Uncertain: measured before the gain was set",
                "Incertain : mesuré avant le réglage du gain",
            ],
        ];
        // 三项的结论都调成“差”的一档：卡上照写，跟着它走的建议不给
        const worst = (s) => {
            const o = structuredClone(s);
            Object.assign(o.results.noise, { band: "bad", tone: "red", snrDb: 14.2 });
            Object.assign(o.results.hum, { kind: "none", slight: false, tone: "green" });
            Object.assign(o.results.reverb, { band: "very-boomy", tone: "red", tMidSec: 1.12 });
            Object.assign(o.results.directRatio, { severity: "heavy", tone: "red", drDb: 1.4 });
            Object.assign(o.results.distance, { kind: "unknown" });
            return o;
        };
        const plainOf = (id) => model(worst(four()), id);
        run.eq(
            ["quiet", "room", "position"].map((id) => [plainOf(id).cards[0].word, plainOf(id).cards[0].tone]),
            [
                ["flow.w.snr.bad", "red"],
                ["flow.w.verymixed", "red"],
                ["flow.w.v.poor", "red"],
            ],
            "对照：增益合适时三张卡都是红色的“差”",
        );
        run.eq(
            ["quiet", "room", "position"].map((id) => plainOf(id).acts.map((a) => a.key)),
            [["flow.qr.bad.a1"], ["flow.rr.a1", "flow.rr.a2"], ["flow.tip.s.dr"]],
            "对照：增益合适时三页都有跟着“差”走的建议",
        );
        for (const [why, snapshot, tone, zh, en, fr, steps = ["quiet", "room", "position"]] of REASONS) {
            const s = worst(snapshot);
            for (const id of steps) {
                const plain = plainOf(id);
                const m = model(s, id);
                const label = `${why} ${id} 结果页`;
                run.eq(
                    m.cards[0],
                    {
                        ...plain.cards[0],
                        tone: "gray",
                        doubt: true,
                        doubtWhy: `flow.cf.doubt.${why}`,
                        ...(plain.cards[0].tip ? { tip: null } : {}),
                    },
                    `${label}：结论词和读数照常，卡是灰的，带上原因`,
                );
                run.eq(m.cards.slice(1), plain.cards.slice(1), `${label}：别的卡不变`);
                run.eq(m.expl, plain.expl, `${label}：说明句照常写结论`);
                run.eq(
                    m.acts,
                    why === "quiet" ? plain.acts : [],
                    `${label}：跟着结论走的建议${why === "quiet" ? "照给" : "不给"}`,
                );
                run.eq(m.doubt.tone, tone, `${label}：说明条的颜色`);
                run.eq(
                    ["zh", "en", "fr"].map((lang) => makeT(lang)(m.cards[0].doubtWhy).replace(/\u202f/g, " ")),
                    [zh, en, fr],
                    `${label}：卡底的文字`,
                );
            }
        }
        // 底部的“存疑”和报告上的是同一个词；档位词和增益卡一致的核对在 smoke-i18n
        for (const lang of ["zh", "en", "fr"])
            for (const [why] of REASONS)
                run.check(
                    S[lang][`flow.cf.doubt.${why}`].startsWith(S[lang]["flow.cf.doubt"]),
                    `${lang} ${why}：以“${S[lang]["flow.cf.doubt"]}”开头`,
                );

        // 叠卡上下露出的摘要：结论词和读数照常，后面写存疑；存疑的是底噪，不写到电流声后面
        const peek = (st, id, lang) =>
            flow
                .peekSegments(st, id)
                .map((g) => makeT(lang)(g.key, tv(makeT(lang), g.vars)))
                .join(" · ")
                .replace(/\u00a0/g, " ");
        run.eq(
            ["quiet", "room"].map((id) => ["zh", "en", "fr"].map((lang) => peek(four(), id, lang))),
            [
                [
                    "一般 41.0 dB(A) · 电流声 9.0 dB",
                    "Fair 41.0 dB(A) · hum 9.0 dB",
                    "Acceptable 41.0 dB(A) · ronflement 9.0 dB",
                ],
                ["房混较大 0.62 s", "Strong reverb 0.62 s", "Réverb forte 0.62 s"],
            ],
            "摘要：增益合适时照旧",
        );
        for (const [why, snapshot, , , , , steps = ["quiet", "room", "position"]] of REASONS)
            run.eq(
                ["quiet", "room"].map((id) => ["zh", "en", "fr"].map((lang) => peek(snapshot, id, lang))),
                [
                    [
                        "一般 41.0 dB(A) · 存疑 · 电流声 9.0 dB",
                        "Fair 41.0 dB(A) · uncertain · hum 9.0 dB",
                        "Acceptable 41.0 dB(A) · incertain · ronflement 9.0 dB",
                    ],
                    steps.includes("room")
                        ? [
                              "房混较大 0.62 s · 存疑",
                              "Strong reverb 0.62 s · uncertain",
                              "Réverb forte 0.62 s · incertain",
                          ]
                        : ["房混较大 0.62 s", "Strong reverb 0.62 s", "Réverb forte 0.62 s"],
                ],
                `${why} 摘要：结论词、读数，后面写存疑`,
            );

        // 不是因为增益存疑的，和增益合适时一字不差：过期、要重测、无法判断
        const others = {
            过期: (s) => ["noise", "reverb", "directRatio"].forEach((k) => (s.results[k].stale = true)),
            "房混、直混比要重测": (s) =>
                ["reverb", "directRatio"].forEach((k) =>
                    Object.assign(s.results[k], { reliability: "retest", retestReason: "too-few-claps" }),
                ),
        };
        for (const [label, edit] of Object.entries(others)) {
            const [bad, ok] = [four({ band: "too-loud" }), four()];
            edit(bad);
            edit(ok);
            for (const id of label === "过期" ? ["quiet", "room", "position"] : ["room", "position"])
                run.eq(
                    [model(bad, id).cards[0], flow.peekSegments(bad, id)],
                    [model(ok, id).cards[0], flow.peekSegments(ok, id)],
                    `${label}：${id} 的卡和摘要不受增益影响`,
                );
        }
        // 底噪既要重测（设备在处理声音），增益又没过关：两个原因都在卡上
        const dev = four({ band: "too-loud" });
        dev.results.deviceProcessing = { detected: true, longestZeroMs: 180 };
        const devCard = model(dev, "quiet").cards[0];
        run.eq(
            [devCard.word, devCard.tone, devCard.retest, devCard.why, devCard.doubtWhy],
            ["flow.w.snr.mid", "gray", true, "flow.cf.why.device", "flow.cf.doubt.high"],
            "设备在处理声音、增益又过高：卡底两个原因都写",
        );
    }
    const roomPage = model(four({ band: "too-loud" }), "room");
    run.eq(
        [roomPage.cards[0].word, roomPage.expl.key, roomPage.acts, roomPage.doubt.key],
        ["flow.w.mixed", "flow.rr.e.boomy", [], "flow.doubt.bad"],
        "增益过高时的房混：照常写结论，不给按结论来的建议",
    );
    // 底噪“差”时才有“关掉风扇”那条；它跟着结论走，结论存疑就不给，只是偏低时照原来的给
    const noisyActs = (s) => {
        s.results.noise.band = "bad";
        s.results.hum = null;
        return model(s, "quiet").acts.map((a) => a.key);
    };
    run.eq(noisyActs(four()), ["flow.qr.bad.a1"], "增益合适、底噪差：给降噪声的建议");
    run.eq(noisyActs(four({ band: "quiet" })), ["flow.qr.bad.a1"], "增益偏低、底噪差：照样给");
    for (const gain of [{ band: "too-loud" }, { band: "too-quiet" }, { maybeFlatTop: true }, { stale: true }])
        run.eq(noisyActs(four(gain)), [], `增益 ${JSON.stringify(gain)}、底噪差：结论存疑，不给`);
    run.eq(noisyActs(past(["quiet"])), [], "底噪是增益调好之前测的：结论存疑，不给");
    const posPage = model(four({ band: "too-loud" }), "position");
    run.eq(
        [posPage.cards.map((c) => c.doubt === true), posPage.doubt.vars.items.words],
        [[true, false, false, false], ["flow.doubt.i.dr"]],
        "增益过高时的距离：只有直混比存疑，喷麦、齿音、口水音不标",
    );

    // 上报与读回
    const ack = (v) =>
        flow.restoreNav(high, { page: "room", retest: false, queue: [], armed: false, gainAck: v }).gainAck;
    run.eq([ack(0), ack(2)], [0, 2], "读回已知悉");
    run.eq(
        [ack(null), ack(undefined), ack(-1), ack(1.5), ack("1"), ack(true)],
        Array(6).fill(null),
        "没有或写坏了的已知悉：当没按过",
    );
    run.eq(
        [flow.restoreNav(high, undefined).gainAck, flow.restoreNav(high, { page: "x", gainAck: 1 }).gainAck],
        [null, 1],
        "旧的原生端没有 nav：没按过；页面写坏了不影响已知悉",
    );
    run.eq(
        flow.navPayload({ view: "room", retesting: false, queue: [], armed: null, gainAck: 0 }).gainAck,
        0,
        "上报：带上已知悉，0 不丢",
    );
}
{
    // 指向的提示卡：第一次进指向、还没测过时先出；看过一次、测过、别的步骤都不出
    const fresh = snap();
    run.eq(
        flow.STEP_IDS.filter((id) => flow.dirIntro(fresh, id, false)),
        ["direction"],
        "没看过、没测过：只有指向先出提示卡",
    );
    run.eq(flow.dirIntro(fresh, "direction", true), false, "看过一次：不再出");
    const at = (status, result) => {
        const s = snap();
        s.steps.direction.status = status;
        if (result) s.results.direction = { kind: "best", stale: status === "stale" };
        return flow.dirIntro(s, "direction", false);
    };
    run.eq(
        [at("running"), at("done", true), at("stale", true), at("invalid"), at("idle", true)],
        Array(5).fill(false),
        "正在测、有结果、过期、作废都算测过：不出",
    );
    run.eq(at("idle"), true, "对照：没测过就出");
    // 看过没有随 nav 读回、报上去；坏值和旧的原生端都当没看过
    const seen = (nav) => flow.restoreNav(fresh, nav).dirSeen;
    const nav = (dirSeen) => ({ page: "direction", retest: false, queue: [], armed: false, gainAck: null, dirSeen });
    run.eq([seen(nav(true)), seen(nav(false))], [true, false], "读回看过没有");
    run.eq(
        [seen(nav(undefined)), seen(nav(1)), seen(nav("true")), seen(nav(null)), seen(null), seen(undefined)],
        Array(6).fill(false),
        "没有或写坏了：当没看过",
    );
    run.eq(seen({ page: "x", dirSeen: true }), true, "页面写坏了不影响看过没有");
    const measured = done(snap(), ["gain", "quiet"]);
    run.eq(
        [
            flow.restoreNav(running("gain", {}, {}), { ...nav(true), page: "gain", retest: true }).dirSeen,
            flow.restoreNav(measured, { ...nav(true), page: "gain", retest: true, armed: true }).dirSeen,
            flow.restoreNav(measured, { ...nav(true), page: "gain", retest: true }).dirSeen,
        ],
        [true, true, true],
        "从报告发起的重测在跑、等开始、等继续时重开：看过没有照样带回",
    );
    run.eq(
        flow.navPayload({ view: "direction", retesting: false, queue: [], armed: null, dirSeen: true }),
        nav(true),
        "上报：带上看过没有",
    );
}

// ---- ⑦ 反例：检查要能变红 ----
run.check(
    JSON.stringify({ ...BANDS, tpQuietDbfs: -13 }) !== JSON.stringify(WANT),
    "反例：边界漂一点就对不上 thresholds.json",
);
run.check(
    codeLines(["a soft-clap", "b soft-clap"].join(NL)).filter((l) => l.includes("soft-clap")).length !== 1,
    "反例：两行代码提到 soft-clap 会被查出",
);
run.check(codeLines(["// soft-clap", " * soft-clap"].join(NL)).length === 0, "正例：注释里提到 soft-clap 不算");
run.check(flow.visibleSteps(snap({ micType: "condenser" })).includes("direction"), "反例：非耳机麦应当有方向步");
run.check(
    flow.connectModel({ ...snap(), connect: { ...snap().connect, signalState: "ok" } }).diag === null,
    "反例：信号正常时不应有诊断",
);
run.check(fs.existsSync(path.join(ROOT, "web/app/flow/flow-core.js")), "自检：被测文件存在");

run.finish();

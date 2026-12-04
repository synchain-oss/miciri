// SPDX-License-Identifier: GPL-3.0-or-later

import { bannersFor, resultModel } from "../../web/app/flow/flow-core.js";
import * as report from "../../web/app/report/report-core.js";
import { createRun } from "./lib/harness.mjs";
import { SCENES, staled, withSection } from "../mock/report-fixtures.js";

const run = createRun("高频上限（模型）");
for (const state of ["ok", "unknown", "cutoff"]) {
    const snap = { ok: SCENES.bandwidthOk, unknown: SCENES.bandwidthUnknown, cutoff: SCENES.bandwidthCutoff }[state]();
    run.eq(resultModel(snap, "quiet").bandwidth?.state, state, `底噪结果：${state}`);
    run.eq(!!report.bandwidthNotice?.(snap), state === "cutoff", `报告：${state}`);
}
for (const source of ["sentence", "speech"]) {
    for (const state of ["ok", "lacking"]) {
        const snap = withSection(SCENES.ready(), "bandwidth", { state, source, cutoffHz: 0 });
        run.eq(resultModel(snap, "quiet").bandwidth, null, `${source} ${state} 不画底噪谱`);
        snap.quietBandwidth = SCENES.bandwidthCutoff().results.bandwidth;
        run.eq(resultModel(snap, "quiet").bandwidth?.state, "cutoff", "安静断崖独立于人声结论");
    }
}
const speech = SCENES.bandwidthSpeech();
run.eq(resultModel(speech, "quiet").bandwidth?.state, "fromSpeech", "底噪页说明由朗读判断，不画朗读谱");
for (const count of [0, 25, 27]) {
    const partial = withSection(SCENES.bandwidthCutoff(), "bandwidth", { levelDb: Array(count).fill(-60) });
    run.eq(resultModel(partial, "quiet").bandwidth?.state, "unknown", `频带数为 ${count} 时显示测不出`);
}
run.eq(report.bandwidthNotice?.(speech)?.key, "flow.bw.reportSpeech", "报告标明朗读补报");
run.eq(report.bandwidthNotice?.(staled(speech, "gain")), null, "过期结果不显示报告提醒");
speech.results.deviceProcessing = { detected: true, longestZeroMs: 120 };
run.eq(bannersFor(speech, "report"), [], "报告页不生成横幅");
run.check(
    bannersFor(speech, "quiet").some((b) => b.key === "flow.bn.device"),
    "底噪页仍显示设备处理横幅",
);
run.finish();

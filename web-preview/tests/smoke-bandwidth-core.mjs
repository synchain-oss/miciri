// SPDX-License-Identifier: GPL-3.0-or-later

import { bannersFor, resultModel } from "../../web/app/flow/flow-core.js";
import * as report from "../../web/app/report/report-core.js";
import { createRun } from "./lib/harness.mjs";
import { SCENES, staled, withSection } from "../mock/report-fixtures.js";

const run = createRun("高频上限（模型）");
for (const state of ["ok", "unknown", "cutoff"]) {
    const snap = withSection(SCENES.ready(), "bandwidth", { state, cutoffHz: state === "cutoff" ? 8000 : 0 });
    run.eq(resultModel(snap, "quiet").bandwidth?.state, state, `底噪结果：${state}`);
    run.eq(!!report.bandwidthNotice?.(snap), state === "cutoff", `报告：${state}`);
}
const speech = withSection(SCENES.ready(), "bandwidth", { state: "cutoff", source: "speech", cutoffHz: 11000 });
run.eq(resultModel(speech, "quiet").bandwidth?.state, "unknown", "朗读谱不画在底噪页");
run.eq(report.bandwidthNotice?.(speech)?.key, "flow.bw.reportSpeech", "报告标明朗读补报");
run.eq(report.bandwidthNotice?.(staled(speech, "gain")), null, "过期结果不显示报告提醒");
speech.results.deviceProcessing = { detected: true, longestZeroMs: 120 };
run.eq(bannersFor(speech, "report"), [], "报告页不生成横幅");
run.check(
    bannersFor(speech, "quiet").some((b) => b.key === "flow.bn.device"),
    "底噪页仍显示设备处理横幅",
);
run.finish();

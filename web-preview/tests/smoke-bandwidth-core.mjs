// SPDX-License-Identifier: GPL-3.0-or-later

import { bannersFor, resultModel, voiceBandwidthMessage } from "../../web/app/flow/flow-core.js";
import { bandwidthNotice } from "../../web/app/report/report-core.js";
import { detailOf } from "../../web/app/detail/detail-core.js";
import { createRun } from "./lib/harness.mjs";
import { SCENES, staled } from "../mock/report-fixtures.js";

const run = createRun("人声高频（模型）");
const snap = SCENES.bandwidthCutoff();
run.eq(resultModel(snap, "quiet").bandwidth?.state, "cutoff", "底噪断崖显示频谱");
run.eq(bandwidthNotice(snap)?.key, "flow.bw.report", "报告保留底噪断崖提示");
for (const state of ["ok", "unknown"]) {
    run.eq(bandwidthNotice({ results: { bandwidth: { state } } }), null, `报告隐藏 ${state}`);
    snap.quietBandwidth = { ...snap.quietBandwidth, state };
    run.eq(resultModel(snap, "quiet").bandwidth, null, `安静步隐藏 ${state}`);
}
for (const cause of ["path", "mic", "unknown"]) {
    snap.results.bandwidth = { state: "lacking", source: "speech", cause };
    run.eq(resultModel(snap, "position").voiceBandwidth?.key, `flow.bw.voice.${cause}`, "朗读结果显示归因");
    run.eq(
        bandwidthNotice(snap)?.key,
        cause === "unknown" ? "flow.bw.voice.unknown" : `flow.bw.report.${cause}`,
        "报告显示归因",
    );
    run.eq(bandwidthNotice(staled(snap, "position")), null, "报告隐藏过期结果");
}
snap.quietBandwidth = SCENES.bandwidthCutoff().quietBandwidth;
run.eq(resultModel(snap, "quiet").bandwidth?.state, "cutoff", "安静断崖独立于合成的人声结论");
snap.results.bandwidth.source = "sentence";
run.eq(resultModel(snap, "position").voiceBandwidth, null, "位置页不借用测试句结论");
for (const [reason, key] of Object.entries({
    "sample-rate": "rate",
    "low-level": "level",
    "no-pause": "other",
    "invalid-input": "other",
    future: "other",
})) {
    run.eq(voiceBandwidthMessage({ state: "unknown", unknownReason: reason })?.key, `flow.bw.unknown.${key}`, reason);
}
run.eq(bannersFor(snap, "report"), [], "报告页不生成横幅");
run.eq(voiceBandwidthMessage({ state: "ok", stale: true }), null, "连接页不显示过期的结论");
run.eq(voiceBandwidthMessage({ state: "lacking", cause: "mic", stale: true }), null, "连接页不显示过期的偏少");
const voiceNote = (hfRatioDb) => {
    const s = SCENES.bandwidthOk();
    s.results.bandwidth.hfRatioDb = hfRatioDb;
    return detailOf("noise", s)?.notes?.find((n) => n.key.startsWith("flow.bw.details.voice"));
};
run.check(
    voiceNote(3)?.key === "flow.bw.details.voiceAbove" && !String(voiceNote(3)?.vars?.r).includes("-"),
    "高频高于中频时写“高出”",
);
run.check(
    voiceNote(-38)?.key === "flow.bw.details.voice" && !String(voiceNote(-38)?.vars?.r).includes("-"),
    "高频低于中频时写“低”",
);
run.finish();

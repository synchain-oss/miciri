// SPDX-License-Identifier: GPL-3.0-or-later

import { bannersFor, resultModel, voiceBandwidthMessage } from "../../web/app/flow/flow-core.js";
import { hasVoiceSpectrum, voiceSpectrumAria, voiceSpectrumModel } from "../../web/app/flow/voice-spectrum.js";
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

// 人声截止频率与 10–15 kHz 高频异常（cutoff）文案
const path4k = SCENES.bandwidthPath4k();
run.eq(
    voiceBandwidthMessage(path4k.connect.bandwidth),
    { key: "flow.bw.voice.path.khz", vars: { khz: "4.2" } },
    "4 kHz 路径截断带截止频率",
);
run.eq(
    bandwidthNotice(path4k),
    { key: "flow.bw.report.path.khz", vars: { khz: "4.2" } },
    "报告 4 kHz 路径截断带截止频率",
);
const voiceCut = SCENES.bandwidthVoiceCutoff();
run.eq(
    voiceBandwidthMessage(voiceCut.connect.bandwidth),
    { key: "flow.bw.voice.cutoff", vars: { khz: "13" } },
    "13 kHz 高频异常用 cutoff 词条",
);
run.eq(
    bandwidthNotice(voiceCut),
    { key: "flow.bw.report.cutoff", vars: { khz: "13" } },
    "报告 13 kHz 高频异常用 cutoff 词条",
);
run.eq(
    voiceBandwidthMessage({ state: "cutoff", source: "noise", cutoffHz: 8000, voiceCutoffHz: 0 }),
    null,
    "底噪断崖不走人声文案",
);
run.eq(
    voiceBandwidthMessage({ state: "cutoff", source: "sentence", voiceCutoffHz: 13000, stale: true }),
    null,
    "过期的 cutoff 不显示",
);

// 位置步朗读结果也支持 cutoff 与人声频谱
const speechCut = SCENES.bandwidthSpeech();
speechCut.results.bandwidth = { ...voiceCut.results.bandwidth, source: "speech" };
run.eq(resultModel(speechCut, "position").voiceBandwidth?.key, "flow.bw.voice.cutoff", "位置步支持朗读 cutoff");
run.check(!!resultModel(speechCut, "position").voiceSpectrum, "位置步朗读有频谱时透传频谱数据");

// 人声频谱图纯模型：正常、截断、缺失、过期、全 null
run.check(hasVoiceSpectrum(path4k.connect.bandwidth, path4k.bands), "4 kHz 场景具备有效人声频谱");
run.eq(voiceSpectrumModel(path4k.connect.bandwidth, path4k.bands)?.cutoffHz, 4200, "频谱模型保留 voiceCutoffHz");
run.eq(voiceSpectrumAria(SCENES.bandwidthOk().connect.bandwidth), { key: "flow.bw.spec.aria.ok" }, "正常频谱 aria");
run.eq(
    voiceSpectrumAria(path4k.connect.bandwidth),
    { key: "flow.bw.spec.aria.cutoff", vars: { khz: "4.2" } },
    "截断频谱 aria",
);
run.eq(
    voiceSpectrumAria(SCENES.bandwidthMic().connect.bandwidth),
    { key: "flow.bw.spec.aria.cutoff", vars: { khz: "8" } },
    "话筒缺高频按 lackingFromHz 写 aria",
);
run.eq(
    voiceSpectrumAria(SCENES.bandwidthUnknown().connect.bandwidth),
    { key: "flow.bw.spec.aria.unknown" },
    "unknown 频谱 aria",
);
run.eq(
    voiceSpectrumAria({ ...SCENES.bandwidthUnknown().connect.bandwidth, lackingFromHz: 8000 }),
    { key: "flow.bw.spec.aria.unknown" },
    "unknown 即使带 lackingFromHz 也读“无法判断”",
);
run.eq(voiceSpectrumModel({ ...path4k.connect.bandwidth, stale: true }, path4k.bands), null, "过期频谱不画图");
run.eq(
    voiceSpectrumModel({ ...path4k.connect.bandwidth, spectrumSpeechDb: Array(30).fill(null) }, path4k.bands),
    null,
    "全 null 频谱不画图",
);
run.eq(voiceSpectrumModel({ state: "ok" }, path4k.bands), null, "缺频谱字段不画图、不报错");
run.eq(voiceSpectrumModel(path4k.connect.bandwidth, {}), null, "缺频率轴不画图、不报错");
run.check(!!detailOf("noise", voiceCut).voiceSpectrum, "报告详情透传人声频谱");
run.eq(detailOf("noise", SCENES.bandwidthCutoff()).voiceSpectrum, null, "纯底噪断崖详情不画人声频谱");
const noiseWithSpectrum = SCENES.bandwidthVoiceCutoff();
noiseWithSpectrum.results.bandwidth = { ...noiseWithSpectrum.results.bandwidth, source: "noise" };
run.eq(detailOf("noise", noiseWithSpectrum).voiceSpectrum, null, "底噪来源即使带频谱数组，详情也不画人声图");
run.finish();

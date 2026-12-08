// SPDX-License-Identifier: GPL-3.0-or-later

import {
    bandwidthTone,
    bannersFor,
    lowCutMessage,
    resultModel,
    shortBandwidthMessage,
    voiceBandwidthMessage,
} from "../../web/app/flow/flow-core.js";
import flowStrings from "../../web/app/flow/flow-strings.js";
import {
    REF_HI_HZ,
    REF_LO_HZ,
    hasVoiceSpectrum,
    voiceSpectrumAria,
    voiceSpectrumModel,
} from "../../web/app/flow/voice-spectrum.js";
import { bandwidthNotice, reportHasFixes } from "../../web/app/report/report-core.js";
import { detailOf } from "../../web/app/detail/detail-core.js";
import { readText } from "./lib/files.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { SCENES, staled } from "../mock/report-fixtures.js";

const run = createRun("人声带宽（模型）");
const snap = SCENES.bandwidthCutoff();
run.eq(resultModel(snap, "quiet").bandwidth?.state, "cutoff", "底噪断崖显示频谱");
run.eq(bandwidthNotice(snap)[0]?.key, "flow.bw.report", "报告保留底噪断崖提示");
for (const state of ["ok", "unknown"]) {
    run.eq(bandwidthNotice({ results: { bandwidth: { state } } }), [], `报告隐藏 ${state}`);
    snap.quietBandwidth = { ...snap.quietBandwidth, state };
    run.eq(resultModel(snap, "quiet").bandwidth, null, `安静步隐藏 ${state}`);
}
for (const cause of ["path", "mic", "unknown"]) {
    snap.results.bandwidth = { state: "lacking", source: "speech", cause };
    snap.speechBandwidth = { ...snap.results.bandwidth };
    run.eq(resultModel(snap, "position").voiceBandwidth?.key, `flow.bw.voice.${cause}`, "朗读结果显示归因");
    run.eq(
        bandwidthNotice(snap)[0]?.key,
        cause === "unknown" ? "flow.bw.voice.unknown" : `flow.bw.report.${cause}`,
        "报告显示归因",
    );
    run.eq(bandwidthNotice(staled(snap, "position")), [], "报告隐藏过期结果");
}
snap.quietBandwidth = SCENES.bandwidthCutoff().quietBandwidth;
run.eq(resultModel(snap, "quiet").bandwidth?.state, "cutoff", "安静断崖独立于合成的人声结论");
snap.results.bandwidth.source = "sentence";
snap.speechBandwidth = null;
run.eq(resultModel(snap, "position").voiceBandwidth, null, "位置页不借用例句结论");
for (const [reason, key] of Object.entries({
    "sample-rate": "rate",
    "low-level": "level",
    "no-pause": "other",
    "invalid-input": "other",
    "hf-masked": "masked",
    future: "other",
})) {
    run.eq(voiceBandwidthMessage({ state: "unknown", unknownReason: reason })?.key, `flow.bw.unknown.${key}`, reason);
}
// 连接页与距离页结论的颜色：高频正常是普通文字；无法判断的四条不算毛病，用琥珀色；
// 其余是真问题，用红色（flow.bw.voice.unknown 是“高频明显偏少、原因不明”，也是红色）。
const TONES = {
    "flow.bw.voice.ok": null,
    "flow.bw.voice.ok.dark": "red",
    "flow.bw.voice.cutoff": "red",
    "flow.bw.voice.path": "red",
    "flow.bw.voice.path.khz": "red",
    "flow.bw.voice.mic": "red",
    "flow.bw.voice.unknown": "red",
    "flow.bw.unknown.rate": "amber",
    "flow.bw.unknown.level": "amber",
    "flow.bw.unknown.other": "amber",
    "flow.bw.unknown.masked": "amber",
    "flow.bw.lowcut.path": "red",
    "flow.bw.lowcut.voice": "red",
};
for (const [key, tone] of Object.entries(TONES)) run.eq(bandwidthTone(key), tone, `${key} 的颜色`);
run.eq(
    Object.keys(flowStrings.zh)
        .filter((key) => /^flow\.bw\.(voice|unknown|lowcut)\./.test(key))
        .sort(),
    Object.keys(TONES).sort(),
    "两页结论的每个词条都定了颜色",
);
// 距离页右栏的短句：每条红色的结论都有短句，变量沿用原句；高频正常与无法判断没有短句（照原句显示）。
// 短句的键三种语言都要有，占位符与原句一致（原句带频率的，短句也带）
const SHORT = {
    "flow.bw.voice.ok.dark": "flow.bw.s.dark",
    "flow.bw.voice.cutoff": "flow.bw.s.cutoff",
    "flow.bw.voice.path": "flow.bw.s.lacking",
    "flow.bw.voice.mic": "flow.bw.s.lacking",
    "flow.bw.voice.unknown": "flow.bw.s.lacking",
    "flow.bw.voice.path.khz": "flow.bw.s.lacking.khz",
    "flow.bw.lowcut.path": "flow.bw.s.lowcut",
    "flow.bw.lowcut.voice": "flow.bw.s.lowcut",
};
const holes = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
for (const [key, tone] of Object.entries(TONES)) {
    const vars = { khz: "7.5", hz: 300 };
    const short = shortBandwidthMessage({ key, vars });
    run.eq(short, tone === "red" ? { key: SHORT[key], vars } : null, `${key} 的短句`);
    if (!short) continue;
    for (const lang of ["zh", "en", "fr"]) {
        const text = flowStrings[lang][short.key];
        run.check(typeof text === "string" && text.length > 0, `${short.key} 有 ${lang} 词条`);
        run.eq(holes(text ?? ""), holes(flowStrings[lang][key]), `${short.key} 的 ${lang} 占位符与 ${key} 一致`);
    }
}
run.eq(
    Object.keys(flowStrings.zh)
        .filter((key) => key.startsWith("flow.bw.s."))
        .sort(),
    [...new Set(Object.values(SHORT))].sort(),
    "每个短句词条都有对应的结论",
);
run.eq(bannersFor(snap, "report"), [], "报告页不生成横幅");
run.eq(voiceBandwidthMessage({ state: "ok", stale: true }), null, "连接页不显示过期的结论");
const dark = SCENES.bandwidthDark();
run.eq(voiceBandwidthMessage(dark.connect.bandwidth)?.key, "flow.bw.voice.ok.dark", "正常但偏暗时替换提示");
run.eq(voiceBandwidthMessage(SCENES.bandwidthOk().connect.bandwidth)?.key, "flow.bw.voice.ok", "不偏暗时照旧");
run.eq(voiceBandwidthMessage({ state: "ok" })?.key, "flow.bw.voice.ok", "兼容没有偏暗字段的快照");
run.eq(voiceBandwidthMessage({ ...dark.connect.bandwidth, stale: true }), null, "过期时隐藏偏暗提示");
run.eq(bandwidthNotice(dark), [], "高频偏暗单独出现时，报告不加提示");
run.check(!reportHasFixes(dark), "高频偏暗不算待改项");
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
    bandwidthNotice(path4k)[0],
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
    bandwidthNotice(voiceCut)[0],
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

// 频谱图参考段与 thresholds.json 的 voice_bandwidth.spectrum_ref_band_hz 一致
const thresholds = JSON.parse(readText(repoRoot(), "thresholds.json"));
run.eq(
    [REF_LO_HZ, REF_HI_HZ],
    thresholds.voice_bandwidth.spectrum_ref_band_hz.value,
    "频谱图参考段与 thresholds.json 一致",
);

// cause 为空（unknown / 空串 / 缺省）的 Cutoff 在连接页、报告页和详情里都保持“高频发现异常”语义
run.check(flowStrings.zh["flow.bw.voice.cutoff"].includes("高频发现异常"), "连接页 cutoff 文案写明高频发现异常");
run.check(flowStrings.zh["flow.bw.report.cutoff"].includes("高频发现异常"), "报告页 cutoff 文案写明高频发现异常");
for (const cause of ["unknown", "", undefined]) {
    const label = cause === undefined ? "缺省" : cause || "空串";
    const s = SCENES.bandwidthVoiceCutoff();
    s.connect.bandwidth = { ...s.connect.bandwidth, cause };
    s.results.bandwidth = { ...s.results.bandwidth, cause };
    if (cause === undefined) {
        delete s.connect.bandwidth.cause;
        delete s.results.bandwidth.cause;
    }
    run.eq(
        voiceBandwidthMessage(s.connect.bandwidth),
        { key: "flow.bw.voice.cutoff", vars: { khz: "13" } },
        `连接页 cause=${label} 的 cutoff 显示高频发现异常`,
    );
    run.eq(
        bandwidthNotice(s)[0],
        { key: "flow.bw.report.cutoff", vars: { khz: "13" } },
        `报告页 cause=${label} 的 cutoff 显示高频发现异常`,
    );
    const det = detailOf("noise", s);
    run.check(!!det.voiceSpectrum, `详情 cause=${label} 的 cutoff 透传人声频谱`);
    run.eq(
        voiceSpectrumAria(det.voiceSpectrum),
        { key: "flow.bw.spec.aria.cutoff", vars: { khz: "13" } },
        `详情 cause=${label} 的 cutoff 频谱 aria 读出截止频率`,
    );
    run.check(
        det.notes.some((n) => n.key.startsWith("flow.bw.details.voice")),
        `详情 cause=${label} 的 cutoff 保留人声高频读数说明`,
    );
}
const lowCut = SCENES.bandwidthLowCut();
run.eq(
    resultModel(lowCut, "position").voiceLowCut,
    { key: "flow.bw.lowcut.path", vars: { hz: "300" } },
    "位置步单独显示低频结论",
);
run.eq(voiceSpectrumModel(lowCut.connect.bandwidth, lowCut.bands)?.lowCutHz, 300, "频谱保留低频截止");
const lowWithoutSpectrum = { ...lowCut.results.bandwidth, stale: true, spectrumSpeechDb: null, spectrumNoiseDb: null };
const lowOnlyChart = voiceSpectrumModel(lowWithoutSpectrum, lowCut.bands);
run.eq(
    [lowOnlyChart?.lowCutHz, lowOnlyChart?.cutoffHz, lowOnlyChart?.aria],
    [300, 0, null],
    "缺少高频频谱读数时仍可画低频截止",
);
run.check(!reportHasFixes(lowCut) && !reportHasFixes(path4k), "频段缺失（低频、高频）只在带宽提示里说，不算待改项");
const lowWithoutHigh = {
    ...lowCut,
    speechBandwidth: { ...lowCut.speechBandwidth, state: "unknown" },
};
run.eq(resultModel(lowWithoutHigh, "position").voiceBandwidth, null, "位置步高频缺测时没有高频结论");
run.eq(
    resultModel(lowWithoutHigh, "position").voiceLowCut,
    resultModel(lowCut, "position").voiceLowCut,
    "位置步低频判定独立于高频的状态和来源",
);
for (const lowCutHz of [undefined, null, 0, -300, "300", Infinity, NaN]) {
    const bw = { ...lowCut.speechBandwidth, lowCutHz };
    const s = { ...lowCut, speechBandwidth: bw };
    run.eq(resultModel(s, "position").voiceLowCut, null, `无效低频截止 ${lowCutHz} 不生成提示`);
    run.eq(voiceSpectrumModel(bw, s.bands)?.lowCutHz, null, `无效低频截止 ${lowCutHz} 不生成标记`);
}
const expired = staled(SCENES.bandwidthPhone(), "position");
for (const bw of [expired.connect.bandwidth, expired.results.bandwidth, expired.speechBandwidth]) {
    run.eq(
        [bw.stale, bw.lowCutState, bw.lowCutReason, bw.lowCutHz, bw.f0Hz],
        [true, "unknown", "none", null, null],
        "模拟挪了位置后高低频一起过期",
    );
}
// 增益改动时原生只让底噪那份过期（Session::expireBandwidth(false)），人声的低频结论和连接页的例句结论都还有效
const phone = SCENES.bandwidthPhone();
const gained = staled(SCENES.bandwidthPhone(), "gain");
run.eq(
    [gained.connect.bandwidth.stale, gained.connect.bandwidth.lowCutState, gained.connect.bandwidth.lowCutHz],
    [phone.connect.bandwidth.stale, "lowcut", phone.connect.bandwidth.lowCutHz],
    "模拟调了增益：连接页的例句结论不过期",
);
run.eq(
    [gained.results.bandwidth.lowCutState, gained.results.bandwidth.lowCutHz],
    ["lowcut", phone.results.bandwidth.lowCutHz],
    "模拟调了增益：低频结论保持有效",
);
run.check(lowCutMessage(gained.results.bandwidth) !== null, "调了增益后报告仍给低频提示");
run.eq(
    [gained.speechBandwidth.stale, gained.speechBandwidth.lowCutState, gained.speechBandwidth.lowCutHz],
    [phone.speechBandwidth.stale, "lowcut", phone.speechBandwidth.lowCutHz],
    "模拟调了增益：距离页的朗读结论不过期",
);

const splitTake = SCENES.bandwidthPhone();
splitTake.results.bandwidth = { ...splitTake.results.bandwidth, state: "cutoff", source: "sentence" };
splitTake.speechBandwidth = {
    ...lowCut.speechBandwidth,
    state: "unknown",
    source: "speech",
};
const splitPosition = resultModel(splitTake, "position");
const splitChart = voiceSpectrumModel(splitPosition.voiceSpectrum, splitTake.bands);
run.eq(splitPosition.voiceBandwidth, null, "距离页不显示例句的高频结论");
run.eq([splitChart?.cutoffHz, splitChart?.lowCutHz], [0, 300], "距离页频谱只画本步低频截止");
run.eq(splitChart?.speech, splitTake.speechBandwidth.spectrumSpeechDb, "距离页人声曲线用本步朗读");
run.eq(splitChart?.noise, splitTake.speechBandwidth.spectrumNoiseDb, "距离页底噪曲线用本步朗读");
run.eq(splitChart?.tone, splitTake.speechBandwidth.spectrumTone, "距离页色带用本步朗读");

const ownCutoff = { ...voiceCut.connect.bandwidth, source: "speech" };
const cutoffPosition = resultModel({ ...splitTake, speechBandwidth: ownCutoff }, "position");
run.eq(cutoffPosition.voiceBandwidth?.key, "flow.bw.voice.cutoff", "距离页显示本步高频截止结论");
run.eq(voiceSpectrumModel(cutoffPosition.voiceSpectrum, splitTake.bands)?.cutoffHz, 13000, "距离页画本步高频截止");

const staleChart = voiceSpectrumModel({ ...splitTake.results.bandwidth, stale: true }, splitTake.bands);
run.eq([staleChart?.speech, staleChart?.noise], [[], []], "高频过期时不画旧的人声和底噪曲线");
run.eq([staleChart?.cutoffHz, staleChart?.lowCutHz], [0, 300], "高频过期时仍画有效的低频截止");
run.finish();

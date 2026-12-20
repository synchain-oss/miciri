// SPDX-License-Identifier: GPL-3.0-or-later
//
// 人声频谱图（20 Hz–20 kHz，30 段 1/3 倍频程）：供连接页、距离结果页和报告详情共用。
// 纵轴相对人声 200–1000 Hz 的最大值，让不同说话音量落在同一视觉区域；色带直接照原生端算好的
// spectrumTone 上色，界面不重复判定阈值。

import { el, svg } from "../../shared/dom.js";
import { integer, kHz } from "../../shared/numfmt.js";

const MIN_HZ = 20;
const MAX_HZ = 20000;
const LOG_SPAN = Math.log(MAX_HZ / MIN_HZ);
const TICKS = [
    [20, "20"],
    [50, "50"],
    [100, "100"],
    [200, "200"],
    [500, "500"],
    [1000, "1k"],
    [2000, "2k"],
    [5000, "5k"],
    [10000, "10k"],
    [20000, "20k"],
];
// 1/3 倍频程的半宽倍率（10^(1/20)），用于计算每段色带的左右频率边界。
const HALF_BAND = 10 ** (1 / 20);
// 纵轴相对人声 200–1000 Hz 最大值：上方留 6 dB 余量，下方到 −70 dB，更低的点贴底。
// 注意：这个参考段必须和 thresholds.json 的 voice_bandwidth.spectrum_ref_band_hz 一致，
// 由 smoke-bandwidth-core.mjs 自动核对。
export const REF_LO_HZ = 200;
export const REF_HI_HZ = 1000;
const TOP_DB = 6;
const BOT_DB = -70;
const LEGEND_ITEMS = [
    ["voice", "flow.bw.spec.voice"],
    ["noise", "flow.bw.spec.noise"],
    ["ok", "flow.bw.spec.ok"],
    ["missing", "flow.bw.spec.missing"],
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 快照只给未过期的低频结论；stale 只属于高频。 */
export function lowCutFrequency(bw) {
    return bw?.lowCutState === "lowcut" && Number.isFinite(bw.lowCutHz) && bw.lowCutHz > 0 ? bw.lowCutHz : null;
}

/** 有频段坐标时，可画低频截止或带有效人声电平的未过期高频结果。 */
export function hasVoiceSpectrum(bw, bands) {
    const hz = bands?.voiceSpectrumHz;
    if (!bw || !Array.isArray(hz) || !hz.length || !hz.every((f) => Number.isFinite(f) && f > 0)) return false;
    if (lowCutFrequency(bw) !== null) return true;
    const speech = bw.spectrumSpeechDb;
    return !bw.stale && Array.isArray(speech) && speech.length === hz.length && speech.some(Number.isFinite);
}

/** 读屏一句话概括人声频谱图的状态。 */
export function voiceSpectrumAria(bw) {
    if (bw?.stale) return null;
    if (bw?.state === "ok") return { key: "flow.bw.spec.aria.ok" };
    // 只有已判定缺高频（lacking / cutoff）才读截止频率；unknown 即使带着 lackingFromHz 也不能读成确定结论。
    if (bw?.state !== "lacking" && bw?.state !== "cutoff") return { key: "flow.bw.spec.aria.unknown" };
    const cut = Number.isFinite(bw?.voiceCutoffHz) && bw.voiceCutoffHz > 0 ? bw.voiceCutoffHz : 0;
    const from = Number.isFinite(bw?.lackingFromHz) && bw.lackingFromHz > 0 ? bw.lackingFromHz : 0;
    const mark = cut || from;
    if (mark > 0) return { key: "flow.bw.spec.aria.cutoff", vars: { khz: kHz(mark) } };
    return { key: "flow.bw.spec.aria.missing" };
}

/** 计算人声频谱图的数据模型。纯函数，可在 Node 测试。 */
export function voiceSpectrumModel(bw, bands) {
    if (!hasVoiceSpectrum(bw, bands)) return null;
    const hz = bands.voiceSpectrumHz;
    // 高频过期且有低频结论时，曲线来自另一遍过期的录音。
    const speech =
        !bw.stale && Array.isArray(bw.spectrumSpeechDb) && bw.spectrumSpeechDb.length === hz.length
            ? bw.spectrumSpeechDb
            : [];
    const noise =
        !bw.stale && Array.isArray(bw.spectrumNoiseDb) && bw.spectrumNoiseDb.length === hz.length
            ? bw.spectrumNoiseDb
            : [];
    const tone = Array.isArray(bw.spectrumTone) && bw.spectrumTone.length === hz.length ? bw.spectrumTone : [];
    const mid = speech.filter((v, i) => Number.isFinite(v) && hz[i] >= REF_LO_HZ && hz[i] <= REF_HI_HZ);
    const reference = mid.length ? mid : speech.filter(Number.isFinite);
    const refDb = reference.length ? Math.max(...reference) : 0;
    const cutoffHz = !bw.stale && Number.isFinite(bw.voiceCutoffHz) && bw.voiceCutoffHz > 0 ? bw.voiceCutoffHz : 0;
    return { hz, speech, noise, tone, refDb, cutoffHz, lowCutHz: lowCutFrequency(bw), aria: voiceSpectrumAria(bw) };
}

/** 在 null / 非有限数处断开的折线路径，避免把超奈奎斯特或缺失段连成假线段。 */
function curvePath(values, hz, xAt, yAt) {
    let d = "";
    let pen = false;
    for (let i = 0; i < hz.length; i++) {
        const v = values[i];
        if (!Number.isFinite(v)) {
            pen = false;
            continue;
        }
        d += `${pen ? "L" : "M"}${xAt(hz[i]).toFixed(2)},${yAt(v).toFixed(2)}`;
        pen = true;
    }
    return d;
}

/** 渲染人声频谱图与图例；无有效频谱或过期时返回 null。 */
export function voiceSpectrumBlock(bw, bands, t, opts = {}) {
    const m = voiceSpectrumModel(bw, bands);
    if (!m) return null;
    const width = opts.width ?? 680;
    const height = opts.height ?? 102;
    const left = 12;
    const right = width - 12;
    const bottom = height - 18;
    const xAt = (f) => left + ((right - left) * Math.log(f / MIN_HZ)) / LOG_SPAN;
    const cutoffs = [
        [m.cutoffHz, "flow.bw.approx", { khz: kHz(m.cutoffHz) }],
        [m.lowCutHz, "flow.bw.approx.hz", { hz: integer(m.lowCutHz) }],
    ].flatMap(([hz, key, vars]) => {
        if (!hz) return [];
        const x = clamp(xAt(hz), left, right);
        return [{ x, labelX: clamp(x, left + 52, right - 52), text: t(key, vars, "svg") }];
    });
    // 两个标签靠得太近时分两行，虚线仍留在各自的频率位置。
    const stackedLabels = cutoffs.length === 2 && Math.abs(cutoffs[0].labelX - cutoffs[1].labelX) < 104;
    const top = stackedLabels ? 30 : 16;
    const yAt = (db) => top + ((bottom - top) * (TOP_DB - clamp(db - m.refDb, BOT_DB, TOP_DB))) / (TOP_DB - BOT_DB);

    const bandRects = m.hz.flatMap((f, i) => {
        const tone = m.tone[i];
        if (tone !== "ok" && tone !== "missing") return [];
        const x0 = clamp(xAt(f / HALF_BAND), left, right);
        const x1 = clamp(xAt(f * HALF_BAND), left, right);
        return x1 > x0
            ? [
                  svg("rect", {
                      class: "bw__band",
                      data: { tone },
                      x: x0.toFixed(2),
                      y: top,
                      width: (x1 - x0).toFixed(2),
                      height: bottom - top,
                  }),
              ]
            : [];
    });

    const noiseD = curvePath(m.noise, m.hz, xAt, yAt);
    const speechD = curvePath(m.speech, m.hz, xAt, yAt);
    const aria = [
        m.aria ? t(m.aria.key, m.aria.vars) : null,
        m.lowCutHz ? t("flow.bw.spec.aria.lowcut", { hz: integer(m.lowCutHz) }) : null,
    ].filter(Boolean);
    const chart = svg(
        "svg",
        {
            viewBox: `0 0 ${width} ${height}`,
            role: "img",
            "aria-label": aria.join(" "),
        },
        bandRects,
        // 0 dB 与 −35 dB 参考横线加上下边界，让曲线高低位置一眼可读。
        [TOP_DB, 0, -35, BOT_DB].map((rel) => {
            const y = yAt(m.refDb + rel).toFixed(2);
            return svg("line", { class: "bw__grid", x1: left, x2: right, y1: y, y2: y });
        }),
        TICKS.map(([f, label]) => {
            const tx = xAt(f).toFixed(2);
            return [
                svg("line", { class: "bw__grid", x1: tx, x2: tx, y1: top, y2: bottom }),
                svg("text", { x: tx, y: height - 4, "text-anchor": "middle", text: label }),
            ];
        }),
        noiseD ? svg("path", { class: "bw__noise", d: noiseD }) : null,
        speechD ? svg("path", { class: "bw__voice", d: speechD }) : null,
        cutoffs.map(({ x, labelX, text }, i) => [
            svg("line", {
                class: "bw__mark bw__mark--dashed",
                x1: x.toFixed(2),
                x2: x.toFixed(2),
                y1: top,
                y2: bottom,
            }),
            svg("text", {
                class: "bw__label",
                x: labelX.toFixed(2),
                y: stackedLabels && i === 0 ? 25 : 11,
                "text-anchor": "middle",
                text,
            }),
        ]),
    );

    const legend = el(
        "div",
        { class: "bw__legend", data: { part: "voice-spectrum-legend" } },
        LEGEND_ITEMS.map(([kind, key]) =>
            el(
                "span",
                { class: "bw__key" },
                el("i", { class: `bw__sw bw__sw--${kind}`, aria: { hidden: "true" } }),
                el("span", { text: t(key) }),
            ),
        ),
    );
    return el("div", { class: "bw bw--voice", data: { part: "voice-spectrum" } }, chart, legend);
}

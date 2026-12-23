// SPDX-License-Identifier: GPL-3.0-or-later
//
// 预览用的结果夹具：每一步做完后写进快照 results 的区段。形状按桥契约的字段表建（fields 会核对键集），
// 数值只是占位的合理值，不代表任何算法结果。冒烟测试用 withResult() 改单个字段，造出各种档位。

import {
    ENUM_PHRASE_CHECK_ITEM,
    RESULT_BANDWIDTH,
    RESULT_CLICK,
    RESULT_COMMON,
    RESULT_DIRECT_RATIO,
    RESULT_DIRECTION,
    RESULT_DISTANCE,
    RESULT_GAIN,
    RESULT_HUM,
    RESULT_NOISE,
    RESULT_PHRASE,
    RESULT_PLOSIVE,
    RESULT_REVERB,
    RESULT_SIBILANCE,
} from "../../web/shared/bridge-api.js";
import { fields } from "./snapshot.js";

const common = (tone) => ({ tone, reliability: "trusted", retestReason: "none", stale: false });
const section = (name, table, values, tone) =>
    fields([...table, ...RESULT_COMMON], { ...values, ...common(tone) }, `results.${name}`);

const BUILDERS = {
    gain: () =>
        section(
            "gain",
            RESULT_GAIN,
            {
                samplePeakDbfsL: -9.1,
                samplePeakDbfsR: -9.1,
                truePeakDbfsL: -8.4,
                truePeakDbfsR: -8.4,
                loudnessLkfs: -20.1,
                digitalClipRunsL: 0,
                digitalClipRunsR: 0,
                flatPlateauPeaksL: 0,
                flatPlateauPeaksR: 0,
                band: "good",
                digitalClip: false,
                maybeFlatTop: false,
            },
            "green",
        ),
    noise: () =>
        section(
            "noise",
            RESULT_NOISE,
            { noiseDbfs: -57, noiseDbfsA: -62, snrDb: 41, noisePeakDbfs: -48, band: "fair" },
            "amber",
        ),
    hum: () =>
        section(
            "hum",
            RESULT_HUM,
            {
                fundamentalHz: 50,
                overFloorDb: 9,
                energySharePct: 18,
                highestHarmonicHz: 500,
                levelDbfs: -64.4,
                peakDbfs: -61.4,
                kind: "hum",
                slight: false,
            },
            "amber",
        ),
    reverb: () =>
        section(
            "reverb",
            RESULT_REVERB,
            {
                t20Sec: [0.66, 0.58, 0.51, 0.44],
                tMidSec: 0.62,
                bandPnrDb: [41, 40, 38, 37],
                bandR2: [0.98, 0.98, 0.97, 0.97],
                repeatMaxOverMin: 1.1,
                band: "boomy",
                gated: false,
            },
            "amber",
        ),
    directRatio: () =>
        section(
            "directRatio",
            RESULT_DIRECT_RATIO,
            { drDb: 13.8, lowerBoundOnly: false, severity: "light", graded: true },
            "green",
        ),
    plosive: () =>
        section(
            "plosive",
            RESULT_PLOSIVE,
            {
                worstRatioDb: 2,
                events: 6,
                severity: "light",
                lowSensitivity: false,
                eventsOverModerate: 0,
                eventsOverHeavy: 0,
                loudestDbfs: -9.6,
            },
            "green",
        ),
    sibilance: () =>
        section(
            "sibilance",
            RESULT_SIBILANCE,
            {
                midHighDb: -12,
                highDb: -18,
                effectiveBandwidthHz: 16000,
                events: 8,
                severity: "light",
                highBandDisabled: false,
                highOverVowelDb: -6,
                vowelEvents: 6,
                graded: true,
                loudestDbfs: -24.8,
            },
            "green",
        ),
    click: () =>
        section(
            "click",
            RESULT_CLICK,
            {
                perMinute: 3,
                loudestRelDb: -24,
                loudestDbfs: -32.4,
                analysedSeconds: 20,
                count: 1,
                severity: "light",
            },
            "green",
        ),
    distance: () =>
        section(
            "distance",
            RESULT_DISTANCE,
            {
                closeEvidence: 0,
                farEvidence: 0,
                drDeltaDb: 0,
                plosiveDeltaDb: 0,
                sibilanceDeltaDb: 0,
                empiricalLimitM: 0.4,
                kind: "maybe-too-far",
                drSign: "not-compared",
                plosiveSign: "not-compared",
                sibilanceSign: "not-compared",
            },
            "none",
        ),
    direction: () =>
        section(
            "direction",
            RESULT_DIRECTION,
            {
                levelDb: [0, -3, -9, -4],
                brightnessDb: [0, -1, -5, -2],
                currentIndex: 0,
                bestOtherAdvantageDb: -3,
                kind: "best",
                repeatIndex: 1,
                confirmedAdvantageDb: null,
            },
            "green",
        ),
    bandwidth: () =>
        section(
            "bandwidth",
            RESULT_BANDWIDTH,
            {
                state: "ok",
                cutoffHz: 0,
                source: "sentence",
                marginDb: 0,
                levelDb: Array(26).fill(0),
                cause: "unknown",
                unknownReason: "none",
                hfRatioDb: -22,
                midOverNoiseDb: 45,
                hfOverNoiseDb: 23,
                sibilantFrames: 30,
                voiceCutoffHz: 0,
                lackingFromHz: 0,
                spectrumSpeechDb: voiceSpectrumSpeech(),
                spectrumNoiseDb: voiceSpectrumNoise(),
                spectrumTone: voiceSpectrumTone(),
                lowCutState: "unknown",
                lowCutReason: "none",
                lowCutHz: null,
                f0Hz: null,
                dark: false,
            },
            "none",
        ),
    phrase: () =>
        section(
            "phrase",
            RESULT_PHRASE,
            {
                state: "consistent",
                unknownReason: "none",
                hint: "none",
                levelDeltaDb: 0.3,
                lowDeltaDb: 0.1,
                highDeltaDb: -0.2,
                alphaDeltaDb: 0.1,
                f0DeltaSemitones: 0.05,
                roomDeltaDb: 0.2,
                rate: 1.01,
                levelLimitDb: 2.0,
                lowLimitDb: 1.5,
                highLimitDb: 1.5,
                alphaLimitDb: 1.5,
                takeIndex: 1,
                f0LimitSemitones: 1,
                rateLimitLog2: 0.25,
                distanceLevelLimitDb: 4,
                distanceLowSupportDb: 1,
                checkStatuses: ["pass", "pass", "pass", "pass", "pass", "pass", "unchecked"],
            },
            "green",
        ),
};

/** 合成频带电平，截止后保留少量起伏。 */
export function bandwidthLevels(cutoffHz = Infinity) {
    return Array.from({ length: 26 }, (_, i) => {
        const hz = 1000 * 2 ** ((i + 0.5) / 6);
        return -78 - i * 0.45 + Math.sin(i * 1.2) * 2 - (hz >= cutoffHz ? 34 : 0);
    });
}

const VOICE_SPECTRUM_HZ = [
    25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150,
    4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
];

/** 合成人声 30 段频谱（dBFS），用于预览 mock。 */
export function voiceSpectrumSpeech(cutoffHz = Infinity, lowCutHz = 0) {
    return VOICE_SPECTRUM_HZ.map((hz, i) => {
        const base = hz < 100 ? -62 + i * 2 : hz <= 1000 ? -30 - (i - 10) * 0.6 : -36 - (i - 16) * 2.2;
        return hz >= cutoffHz || hz < lowCutHz ? base - 36 : base;
    });
}

/** 合成底噪 30 段频谱（dBFS），用于预览 mock。 */
export function voiceSpectrumNoise(cutoffHz = Infinity, lowCutHz = 0) {
    return VOICE_SPECTRUM_HZ.map((hz, i) => -76 - i * 0.35 - (hz >= cutoffHz || hz < lowCutHz ? 32 : 0));
}

/** 合成人声 30 段频谱色调，用于预览 mock。 */
export function voiceSpectrumTone(lackingFromHz = 0, lowCutHz = 0, f0Hz = 0) {
    return VOICE_SPECTRUM_HZ.map((hz) => {
        if (lackingFromHz > 0 && hz >= 0.95 * lackingFromHz) return "missing";
        if (lowCutHz > 0 && hz >= 0.89 * f0Hz && hz <= 1.05 * lowCutHz) return "missing";
        return hz >= 100 && hz <= 16000 ? "ok" : "none";
    });
}

/**
 * 过期规则（与原生 staleOnChange 一致，按区段）：调增益让增益、噪声、电流声、齿音、距离过期；
 * 挪位置让增益、噪声、位置相关的（D/R、喷麦、齿音、口水音、方向、距离）过期，电流声与房间保持有效；
 * 带宽跟噪声一起过期，换房间全部过期。调增益、挪位置、换房间都让参考句对照过期。
 */
export const STALE_SECTIONS = {
    gain: ["gain", "noise", "hum", "sibilance", "distance", "bandwidth", "phrase"],
    position: [
        "gain",
        "noise",
        "directRatio",
        "plosive",
        "sibilance",
        "click",
        "direction",
        "distance",
        "bandwidth",
        "phrase",
    ],
    room: [
        "noSignal",
        "channels",
        "gain",
        "noise",
        "hum",
        "deviceProcessing",
        "reverb",
        "directRatio",
        "plosive",
        "sibilance",
        "click",
        "direction",
        "distance",
        "bandwidth",
        "phrase",
    ],
};

/** 每一步做完后出现的结果区段。 */
export const STEP_SECTIONS = {
    gain: ["gain"],
    quiet: ["noise", "hum", "bandwidth"],
    room: ["reverb"],
    position: ["directRatio", "plosive", "sibilance", "click", "distance", "bandwidth"],
    direction: ["direction"],
};

/**
 * 报告改动时使对应区段过期。带宽跟原生 Session::expireBandwidth 一致：底噪那份总是过期；
 * 只有人声那几份（例句、朗读）也过期时（增益以外的改动）才清掉它们的低频结论，连接页的例句和距离页的朗读也跟着过期。
 * 增益改动时合成区段仍标 stale 是原来的简化（原生只在高频来自底噪时才算过期），低频结论和距离页的朗读保持有效。
 */
export function expireResults(snap, kind) {
    const voice = kind !== "gain";
    for (const name of STALE_SECTIONS[kind]) {
        const result = snap.results[name];
        if (result) result.stale = true;
        if (name !== "bandwidth") continue;
        if (snap.quietBandwidth) snap.quietBandwidth.stale = true;
        if (!voice) continue;
        for (const bw of [result, snap.connect.bandwidth, snap.speechBandwidth]) {
            if (bw)
                Object.assign(bw, {
                    stale: true,
                    lowCutState: "unknown",
                    lowCutReason: "none",
                    lowCutHz: null,
                    f0Hz: null,
                });
        }
    }
    for (const id of Object.keys(STEP_SECTIONS)) markStale(snap, id);
}

/**
 * 过期按区段算（桥契约）：做完的一步只要它产出的某一个区段过期，status 就是 stale。原地改 snap.steps[id]。
 * 进行中的步骤不改；假桥的 reportChange、取消一轮后恢复的状态、报告夹具都用这一条，免得三处各写一份。
 */
export function markStale(snap, id) {
    const st = snap.steps[id];
    const stale = (STEP_SECTIONS[id] || []).some((n) => snap.results[n] && snap.results[n].stale);
    if (st && st.status === "done" && stale) st.status = "stale";
}

/**
 * 这一步此刻做完的话，测的时候增益过没过关（和插件的 measuredUnderBadGain 一样）：底噪、房混、距离三步，没有增益结果、
 * 已过期、削波（含疑似）、过低或过高时为真，底噪还包括偏低；别的步骤恒为假。
 */
export function badGainNow(snap, id) {
    if (!["quiet", "room", "position"].includes(id)) return false;
    const g = snap.results.gain;
    if (!g || g.stale || g.digitalClip || g.maybeFlatTop) return true;
    return g.band === "too-quiet" || g.band === "too-loud" || (id === "quiet" && g.band === "quiet");
}

/** @returns {object} 一份区段对象，键是区段名 */
export function resultsFor(stepId) {
    return Object.fromEntries((STEP_SECTIONS[stepId] || []).map((name) => [name, BUILDERS[name]()]));
}

/** 改一个区段里的若干字段（含 tone、stale 等公共字段），返回新对象。 */
export function withResult(name, patch) {
    const base = BUILDERS[name]();
    for (const k of Object.keys(patch)) {
        if (!(k in base)) throw new Error(`results.${name} 没有字段 ${k}`);
    }
    return { ...base, ...patch };
}

// 模拟器对占位读数应用桥契约中的逐项规则。
export function rejudgePhrase(result, checks) {
    const aligned = result.state !== "rejected" && result.unknownReason !== "insufficient-points";
    const compare = (delta, limit) => {
        if (!Number.isFinite(delta) || !Number.isFinite(limit)) return "unknown";
        return Math.abs(delta) > limit ? "fail" : "pass";
    };
    const {
        levelDeltaDb: level,
        lowDeltaDb: low,
        distanceLevelLimitDb: levelLimit,
        distanceLowSupportDb: lowLimit,
    } = result;
    const measuredDistance = [level, low, levelLimit, lowLimit].every(Number.isFinite);
    const moved = Math.abs(level) >= levelLimit && Math.sign(level) * low > lowLimit;
    const statuses = {
        level: compare(level, result.levelLimitDb),
        distance: !measuredDistance ? "unknown" : moved ? "fail" : "pass",
        low: compare(low, result.lowLimitDb),
        high: compare(result.highDeltaDb, result.highLimitDb),
        alpha: compare(result.alphaDeltaDb, result.alphaLimitDb),
        pitch: compare(result.f0DeltaSemitones, result.f0LimitSemitones),
        rate: compare(Math.log2(result.rate), result.rateLimitLog2),
    };
    result.checkStatuses = ENUM_PHRASE_CHECK_ITEM.map((id) =>
        !checks.includes(id) ? "unchecked" : aligned ? statuses[id] : "unknown",
    );
    result.hint = aligned && moved && checks.includes("distance") ? (level > 0 ? "closer" : "farther") : "none";
    if (aligned) {
        const fail = result.checkStatuses.includes("fail");
        const missing = result.checkStatuses.includes("unknown");
        result.state = fail ? "different" : missing ? "unknown" : "consistent";
        result.unknownReason = !fail && missing ? "missing-measures" : "none";
        result.tone = fail ? "amber" : missing ? "none" : "green";
    }
    return result;
}

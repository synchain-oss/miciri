// SPDX-License-Identifier: GPL-3.0-or-later
//
// 报告页用的快照夹具：四步做完的快照，再按场景改 results、fixes、advice、previous。形状经 fields 核对，数值是占位。
// fixes 与 advice 是原生侧算出来的，这里按 BRIDGE 契约里写的决策表直接给，不在预览里重算。

import {
    STEP_SECTIONS,
    badGainNow,
    bandwidthLevels,
    expireResults,
    resultsFor,
    voiceSpectrumNoise,
    voiceSpectrumSpeech,
    voiceSpectrumTone,
    withResult,
} from "./results.js";
import { buildSnapshot, fields } from "./snapshot.js";
import { SNAPSHOT_ADVICE } from "../../web/shared/bridge-api.js";

const advice = (room = "unknown", distance = "none", directionPrompt = "none", voice = {}) =>
    fields(
        SNAPSHOT_ADVICE,
        { room, distance, directionPrompt, plosive: "none", sibilance: "none", click: "none", ...voice },
        "advice",
    );

/** 四步做完（方向没测）的快照。能做这几步，接通就已经通过了：信号正常。 */
export function measured(patch = {}) {
    const s = buildSnapshot();
    s.connect.signalState = "ok";
    for (const id of ["gain", "quiet", "room", "position"]) {
        s.steps[id].status = "done";
        Object.assign(s.results, resultsFor(id));
    }
    return { ...s, ...patch };
}

/** 改某个区段的字段，返回新快照（不改原对象）。 */
export function withSection(snap, name, patch) {
    return {
        ...snap,
        results: { ...snap.results, [name]: withResult(name, { ...(snap.results[name] || {}), ...patch }) },
    };
}

/** 按过期规则标过期（与假桥的 reportChange 一致），返回新快照。 */
export function staled(snap, kind) {
    const out = structuredClone(snap);
    expireResults(out, kind);
    return out;
}

/** 做完的各步都有证据（假桥的 getEvidence 看 evidenceRev），并且各做完过 runs 次。 */
export function withEvidence(snap, runs = 1) {
    const out = structuredClone(snap);
    for (const id of ["gain", "quiet", "room", "position", "direction"]) {
        if (out.steps[id].status === "idle") continue;
        out.steps[id].evidenceRev = runs;
        out.steps[id].runs = runs;
    }
    return out;
}

/** 重开工程时从工程里读回来的结果（restored）：做完的各步依次隔一分钟，最后一步做完在今年 11 月 30 日 14:05（本地时间）。 */
export function restoredFrom(snap, at = new Date(new Date().getFullYear(), 10, 30, 14, 5).getTime()) {
    const out = structuredClone(snap);
    out.restored = true;
    const done = Object.values(out.steps).filter((s) => s.status !== "idle");
    done.forEach((s, i) => (s.doneAtMs = at - (done.length - 1 - i) * 60000));
    return out;
}

/** 页顶多一行“缺高频”的带宽提示：把话筒缺高频场景里的带宽读数并进快照（不改别的读数）。 */
export function withBandwidthNotice(snap) {
    const b = SCENES.bandwidthMic();
    const out = structuredClone(snap);
    out.connect.bandwidth = b.connect.bandwidth;
    if (b.results.bandwidth) out.results.bandwidth = b.results.bandwidth;
    if (b.speechBandwidth) out.speechBandwidth = b.speechBandwidth;
    return out;
}

/** 重测会换掉读数、让卡上写“上次 → 现在”的九个区段。 */
const RETESTED_SECTIONS = [
    "gain",
    "noise",
    "hum",
    "reverb",
    "directRatio",
    "plosive",
    "sibilance",
    "click",
    "direction",
];

/**
 * 九张卡都测过两次：方向也做完，各步 runs 为 2；now 改现在的读数，before 改上次的读数（上次放进 previous，每个区段一份）。
 * 卡上“上次 → 现在”只在两次都有结论、读数文字取得出时才写，所以这里每张卡的两次都给有结论的读数。
 */
function retested(snap, now = {}, before = {}) {
    const s = structuredClone(snap);
    s.steps.direction.status = "done";
    s.results.direction = resultsFor("direction").direction;
    for (const [name, patch] of Object.entries(now))
        s.results[name] = withResult(name, { ...s.results[name], ...patch });
    s.previous = Object.fromEntries(
        RETESTED_SECTIONS.map((name) => [name, withResult(name, { ...s.results[name], ...(before[name] || {}) })]),
    );
    return withEvidence(s, 2);
}

const green = (s) => {
    let o = withSection(s, "noise", {
        noiseDbfs: -62,
        noiseDbfsA: -67,
        snrDb: 47.6,
        noisePeakDbfs: -52,
        band: "good",
        tone: "green",
    });
    o = withSection(o, "hum", { kind: "none", slight: false, overFloorDb: 0, energySharePct: 0, tone: "green" });
    o = withSection(o, "reverb", { t20Sec: [0.4, 0.38, 0.35, 0.3], tMidSec: 0.38, band: "normal", tone: "green" });
    o = withSection(o, "directRatio", { drDb: 14.2, severity: "light", graded: true, tone: "green" });
    return withSection(o, "distance", { closeEvidence: 0, farEvidence: 0, empiricalLimitM: 0, kind: "unknown" });
};

function sentenceScene(patch = {}) {
    const s = SCENES.ready();
    s.connect.bandwidth = withResult("bandwidth", patch);
    if (s.connect.bandwidth.state !== "unknown") s.results.bandwidth = { ...s.connect.bandwidth };
    return s;
}

function lowCutScene(highCutHz = 0) {
    const lowCutHz = 300;
    const f0Hz = 140;
    const s = sentenceScene({
        ...(highCutHz > 0
            ? { state: "lacking", cause: "path", voiceCutoffHz: highCutHz, lackingFromHz: highCutHz }
            : {}),
        lowCutState: "lowcut",
        lowCutReason: "path",
        lowCutHz,
        f0Hz,
        spectrumSpeechDb: voiceSpectrumSpeech(highCutHz || Infinity, lowCutHz),
        spectrumNoiseDb: voiceSpectrumNoise(highCutHz || Infinity, lowCutHz),
        spectrumTone: voiceSpectrumTone(highCutHz, lowCutHz, f0Hz),
    });
    s.speechBandwidth = { ...s.connect.bandwidth, source: "speech" };
    return s;
}

/** 增益没过关的几种情形，名字同 flow-core 的 gainLock；flat 是疑似削顶（也算 clip），档位仍是合适、不进 fixes，原生最多给琥珀色。 */
const BAD_GAIN = {
    low: { truePeakDbfsL: -31.4, truePeakDbfsR: -31.4, band: "too-quiet", tone: "red" },
    high: { truePeakDbfsL: -0.6, truePeakDbfsR: -0.6, band: "too-loud", tone: "red" },
    clip: {
        truePeakDbfsL: 0.8,
        truePeakDbfsR: 0.8,
        digitalClip: true,
        digitalClipRunsL: 3,
        digitalClipRunsR: 3,
        band: "too-loud",
        tone: "red",
    },
    flat: { maybeFlatTop: true, flatPlateauPeaksL: 6, flatPlateauPeaksR: 6, tone: "amber" },
};

/**
 * 把快照里的增益改成没过关：没测过（untested）、过期（stale，做完各步之后才调的增益），或 BAD_GAIN 里的一种。
 * 除了 stale，已经做完的底噪、房混、距离都当作是在这份增益下测的（badGain）。
 */
export function withBadGain(snap, kind) {
    if (kind === "stale") return staled(snap, "gain");
    const s = structuredClone(snap);
    if (kind === "untested") {
        delete s.results.gain;
        s.steps.gain = { ...s.steps.gain, status: "idle", runs: 0, doneAtMs: 0, evidenceRev: 0 };
        return markBadGain(s);
    }
    const fixes = kind === "clip" ? ["digital-clip"] : kind === "flat" ? [] : ["gain"];
    return markBadGain({ ...withSection(s, "gain", BAD_GAIN[kind]), fixes });
}

/** 做完的各步都当作是在现在这份增益下测的。原地改，返回同一个对象。 */
function markBadGain(s) {
    for (const [id, step] of Object.entries(s.steps)) if (step.status !== "idle") step.badGain = badGainNow(s, id);
    return s;
}

/** 只做完接通和增益，后面三步还没测；增益没过关时，点开它们看到的是警告页。 */
export function gainOnly() {
    const s = buildSnapshot();
    s.connect.signalState = "ok";
    s.steps.gain.status = "done";
    s.steps.gain.runs = 1;
    Object.assign(s.results, resultsFor("gain"));
    return s;
}

/** 四步都做完，增益没过关。 */
const doubted = (kind) => withBadGain(withEvidence(SCENES.ready()), kind);

/** 增益现在合格了，底噪、房混、距离却是在那之前测的：当时增益过低，之后增益又重测了 times 次。 */
export function doubtBefore(times = 1) {
    const s = doubted("low");
    const good = SCENES.ready();
    s.results.gain = good.results.gain;
    s.fixes = good.fixes;
    s.previous = { gain: withResult("gain", times > 1 ? {} : BAD_GAIN.low) };
    s.steps.gain.runs = 1 + times;
    return s;
}

/** 场景：名字对应报告里的情形。 */
export const SCENES = {
    // 增益没过关：gate* 是后面三步还没测（警告页、步骤条小锁、增益自己的结果页），doubt* 是都测过了（结论存疑）
    gateUntested: () => withBadGain(gainOnly(), "untested"),
    gateStale: () => withBadGain(gainOnly(), "stale"),
    gateLow: () => withBadGain(gainOnly(), "low"),
    gateHigh: () => withBadGain(gainOnly(), "high"),
    gateClip: () => withBadGain(gainOnly(), "clip"),
    gateFlat: () => withBadGain(gainOnly(), "flat"),
    doubtUntested: () => doubted("untested"),
    doubtStale: () => doubted("stale"),
    doubtLow: () => doubted("low"),
    doubtHigh: () => doubted("high"),
    doubtClip: () => doubted("clip"),
    doubtFlat: () => doubted("flat"),
    doubtBefore: () => doubtBefore(),
    bandwidthOk: () => sentenceScene(),
    bandwidthDark: () => sentenceScene({ hfRatioDb: -29, hfOverNoiseDb: 16, dark: true }),
    bandwidthLowCut: () => lowCutScene(),
    bandwidthPhone: () => lowCutScene(3400),
    bandwidthMic: () =>
        sentenceScene({
            state: "lacking",
            cause: "mic",
            hfRatioDb: -38,
            hfOverNoiseDb: 7,
            lackingFromHz: 8000,
            spectrumSpeechDb: voiceSpectrumSpeech(8000),
            spectrumTone: voiceSpectrumTone(8000),
        }),
    bandwidthPath: () =>
        sentenceScene({
            state: "lacking",
            cause: "path",
            hfRatioDb: -42,
            hfOverNoiseDb: 3,
            voiceCutoffHz: 7500,
            lackingFromHz: 7500,
            spectrumSpeechDb: voiceSpectrumSpeech(7500),
            spectrumNoiseDb: voiceSpectrumNoise(7500),
            spectrumTone: voiceSpectrumTone(7500),
        }),
    bandwidthPath4k: () =>
        sentenceScene({
            state: "lacking",
            cause: "path",
            hfRatioDb: null,
            hfOverNoiseDb: null,
            sibilantFrames: null,
            voiceCutoffHz: 4200,
            lackingFromHz: 4200,
            spectrumSpeechDb: voiceSpectrumSpeech(4200),
            spectrumNoiseDb: voiceSpectrumNoise(4200),
            spectrumTone: voiceSpectrumTone(4200),
        }),
    bandwidthVoiceCutoff: () =>
        sentenceScene({
            state: "cutoff",
            cause: "path",
            hfRatioDb: -24,
            hfOverNoiseDb: 18,
            voiceCutoffHz: 13000,
            lackingFromHz: 13000,
            spectrumSpeechDb: voiceSpectrumSpeech(13000),
            spectrumNoiseDb: voiceSpectrumNoise(13000),
            spectrumTone: voiceSpectrumTone(13000),
        }),
    bandwidthUnknown: () =>
        sentenceScene({
            state: "unknown",
            unknownReason: "low-level",
            hfRatioDb: null,
            midOverNoiseDb: null,
            hfOverNoiseDb: null,
            sibilantFrames: null,
            voiceCutoffHz: 0,
            lackingFromHz: 0,
            spectrumSpeechDb: voiceSpectrumSpeech(),
            spectrumNoiseDb: voiceSpectrumNoise(),
            spectrumTone: Array(30).fill("none"),
        }),
    bandwidthReport: () => SCENES.bandwidthMic(),
    bandwidthCutoff: () => {
        const s = withSection(SCENES.ready(), "bandwidth", {
            state: "cutoff",
            source: "noise",
            cutoffHz: 8000,
            marginDb: 18,
            levelDb: bandwidthLevels(8000),
            hfRatioDb: null,
            midOverNoiseDb: null,
            hfOverNoiseDb: null,
            sibilantFrames: null,
            voiceCutoffHz: null,
            lackingFromHz: null,
            spectrumSpeechDb: null,
            spectrumNoiseDb: null,
            spectrumTone: null,
        });
        s.quietBandwidth = s.results.bandwidth;
        return s;
    },
    bandwidthSpeech: () => {
        const s = withSection(SCENES.ready(), "bandwidth", { source: "speech" });
        s.speechBandwidth = { ...s.results.bandwidth };
        return s;
    },
    noDistance: () => {
        const s = SCENES.ready();
        s.steps.position.status = "idle";
        for (const name of STEP_SECTIONS.position) delete s.results[name];
        return s;
    },
    lowDistance: () => withSection(SCENES.closer(), "distance", { reliability: "retest", retestReason: "ambiguous" }),
    distanceGainChanged: () => withSection(SCENES.ready(), "distance", { sibilanceSign: "gain-changed" }),
    distanceRoomChanged: () =>
        withSection(SCENES.ready(), "distance", {
            drSign: "room-changed",
            plosiveSign: "room-changed",
            sibilanceSign: "room-changed",
        }),
    /** T20 很混：先换地方并靠近。 */
    veryBoomy: () =>
        measured({ fixes: ["room"], advice: advice("change-room-and-move-closer", "none", "card-button") }),
    /** T20 正常、底噪偏大、可能离远了：先靠近，方向检查放在主按钮。 */
    maybeTooFar: () => {
        let s = green(measured());
        s = withSection(s, "noise", {
            noiseDbfs: -48,
            noiseDbfsA: -52,
            snrDb: 24,
            noisePeakDbfs: -40,
            band: "bad",
            tone: "red",
        });
        s = withSection(s, "distance", { kind: "maybe-too-far", empiricalLimitM: 0.41 });
        return { ...s, fixes: ["noise"], advice: advice("good", "move-closer", "main-button") };
    },
    /** 都好，各步有证据：详情里画证据画布。 */
    evidence: () => withEvidence(SCENES.ready()),
    /** 增益与底噪重测过：增益有上次，底噪与电流声是首次测量。 */
    retestedQuiet: () => {
        const s = withEvidence(SCENES.ready());
        s.steps.gain.runs = 2;
        s.steps.quiet.runs = 2;
        s.previous = { gain: structuredClone(s.results.gain) };
        return s;
    },
    /** 九张卡都重测过：每张卡写“上次 → 现在”。读数是常见的两位数。 */
    retestedAll: () =>
        retested(
            SCENES.ready(),
            {},
            {
                gain: { truePeakDbfsL: -12.3, truePeakDbfsR: -12.3 },
                noise: { snrDb: 38.2 },
                hum: { overFloorDb: 6.1 },
                reverb: { tMidSec: 0.45 },
                directRatio: { drDb: 18.5 },
                plosive: { worstRatioDb: 17.3 },
                sibilance: { highOverVowelDb: -5.7 },
                click: { perMinute: 64 },
            },
        ),
    /**
     * 九张卡都重测过，读数取最宽的写法：负的两位整数加一位小数、三位的每分钟个数、两位的字数计数、
     * 带“较差线”的计数与电流声的长说明、D/R 只有下界、增益削波的说明、方向别的方向更响。
     */
    retestedWide: () =>
        retested(
            SCENES.ready(),
            {
                gain: { truePeakDbfsL: -18.8, truePeakDbfsR: -18.8, digitalClip: true, digitalClipRunsL: 12 },
                noise: { snrDb: 58.8 },
                hum: { overFloorDb: 12.8, kind: "hum" },
                reverb: { tMidSec: 0.88 },
                directRatio: { drDb: 18.8, lowerBoundOnly: true },
                plosive: { worstRatioDb: 18.8, events: 27, eventsOverHeavy: 12, severity: "heavy" },
                sibilance: { highOverVowelDb: -18.8 },
                click: { perMinute: 128, analysedSeconds: 70 },
                direction: { levelDb: [-3, 0, -9, -4], kind: "other", bestOtherAdvantageDb: 3 },
            },
            {
                gain: { truePeakDbfsL: -26.9, truePeakDbfsR: -26.9 },
                noise: { snrDb: 41.9 },
                hum: { overFloorDb: 12.8, kind: "hum" },
                reverb: { tMidSec: 1.25 },
                directRatio: { drDb: 18.5, lowerBoundOnly: true },
                plosive: { worstRatioDb: 18.1 },
                sibilance: { highOverVowelDb: -15.7 },
                click: { perMinute: 164 },
                direction: { levelDb: [-3, 0, -9, -4], kind: "other", bestOtherAdvantageDb: 3.1 },
            },
        ),
    /**
     * 九张卡都要再测：可信度写“再测一次”加原因，卡上没有“上次 → 现在”。原因取各卡里最长的那一句
     * （房间是尾音被底噪盖住，其余是设备预处理），没有对应原因的方向卡写设备预处理。
     */
    retestedWhy: () => {
        const s = SCENES.retestedAll();
        const retest = (name, why) => {
            s.results[name] = { ...s.results[name], reliability: "retest", retestReason: why, tone: "none" };
        };
        for (const name of RETESTED_SECTIONS) retest(name, name === "reverb" ? "low-pnr" : "device-processing");
        return s;
    },
    /** 方向两次都是“话筒可能指向错误”，读数是两位整数：词、读数、说明和“上次 → 现在”都在一张卡里。 */
    retestedDir: () =>
        retested(
            SCENES.ready(),
            {
                direction: {
                    kind: "maybe-reversed",
                    levelDb: [-28.8, -28, -10, -28],
                    repeatIndex: 1,
                    confirmedAdvantageDb: 18,
                    tone: "red",
                },
            },
            {
                direction: {
                    kind: "maybe-reversed",
                    levelDb: [-28.8, -27, -10, -28],
                    repeatIndex: 1,
                    confirmedAdvantageDb: 18,
                    tone: "red",
                },
            },
        ),
    /** 方向两次都与其他方向一样响：卡上最长的方向说明（法语占四行），加“上次 → 现在”。 */
    retestedDirTie: () =>
        retested(
            SCENES.ready(),
            { direction: { kind: "small-difference", levelDb: [-3, -3, -9, -4], repeatIndex: 1, tone: "amber" } },
            { direction: { kind: "small-difference", levelDb: [-3, -3, -9, -4], repeatIndex: 1, tone: "amber" } },
        ),
    /** 有效带宽不够，齿音两次都退回 3-6 kHz 的电平：带频段标签、最长的齿音说明和“上次 → 现在”。 */
    retestedSibNarrow: () =>
        retested(
            SCENES.ready(),
            {
                sibilance: {
                    highBandDisabled: true,
                    effectiveBandwidthHz: 8000,
                    midHighDb: -18.8,
                    graded: false,
                    tone: "none",
                },
            },
            {
                sibilance: {
                    highBandDisabled: true,
                    effectiveBandwidthHz: 8000,
                    midHighDb: -15.7,
                    graded: false,
                    tone: "none",
                },
            },
        ),
    /** 都好：可以开始录音。 */
    ready: () => ({ ...green(measured()), advice: advice("good", "none", "card-button") }),
    /** 有效带宽不够：齿音没法和元音比，卡上退回 3-6 kHz 的电平，说明写原因（最长的齿音说明），不分档。 */
    sibNarrow: () =>
        withSection(SCENES.ready(), "sibilance", {
            highBandDisabled: true,
            effectiveBandwidthHz: 8000,
            graded: false,
            tone: "none",
        }),
    /** 重测位置后挪近了：D/R 与喷麦指向更近，齿音因为调过增益不比。 */
    closer: () => {
        const s = withSection(green(measured()), "distance", {
            closeEvidence: 2,
            farEvidence: 0,
            drDeltaDb: 4.1,
            plosiveDeltaDb: 7.5,
            sibilanceDeltaDb: 0,
            kind: "closer",
            drSign: "closer",
            plosiveSign: "closer",
            sibilanceSign: "gain-changed",
        });
        return { ...s, fixes: [], advice: advice("good", "none", "card-button") };
    },
    /** 重测位置后挪远了：三项都指向更远。 */
    farther: () => {
        const s = withSection(green(measured()), "distance", {
            closeEvidence: 0,
            farEvidence: 3,
            drDeltaDb: -3.6,
            plosiveDeltaDb: -8.2,
            sibilanceDeltaDb: -6,
            kind: "farther",
            drSign: "farther",
            plosiveSign: "farther",
            sibilanceSign: "farther",
        });
        return { ...s, fixes: [], advice: advice("good", "none", "card-button") };
    },
    /** 重测位置后没有明显变化。 */
    noChange: () => {
        const s = withSection(green(measured()), "distance", {
            drDeltaDb: 0.4,
            plosiveDeltaDb: -1.2,
            sibilanceDeltaDb: 0.8,
            kind: "no-change",
            drSign: "no-change",
            plosiveSign: "no-change",
            sibilanceSign: "no-change",
        });
        return { ...s, fixes: [], advice: advice("good", "none", "card-button") };
    },
    /** 几项读数指向不同的方向：说不准；方向提示是动作加次要按钮。 */
    conflicting: () => {
        const s = withSection(green(measured()), "distance", {
            closeEvidence: 1,
            farEvidence: 1,
            drDeltaDb: 3.8,
            plosiveDeltaDb: -7,
            sibilanceDeltaDb: 0.6,
            kind: "conflicting",
            drSign: "closer",
            plosiveSign: "farther",
            sibilanceSign: "no-change",
        });
        return { ...s, fixes: [], advice: advice("good", "none", "action-with-button") };
    },
    /**
     * 位置四项有好有坏：D/R 优秀，喷麦较差（19 个字里 1 下超过较差的线），齿音一般，口水音较差。
     * 较差的两张卡有提示；顶部卡是琥珀的“现在的结论”，不是“可以开始录音了”。
     */
    voiceMixed: () => {
        let s = withSection(green(measured()), "directRatio", { drDb: 16.9 });
        s = withSection(s, "plosive", {
            worstRatioDb: 17.3,
            events: 19,
            severity: "heavy",
            eventsOverModerate: 2,
            eventsOverHeavy: 2,
            tone: "red",
        });
        s = withSection(s, "sibilance", { highOverVowelDb: 0.5, severity: "moderate", tone: "amber" });
        s = withSection(s, "click", { perMinute: 81, count: 54, analysedSeconds: 40, severity: "heavy", tone: "red" });
        return {
            ...s,
            fixes: [],
            advice: advice("good", "none", "card-button", {
                plosive: "pop-filter-or-back-off",
                click: "back-off-a-little",
            }),
        };
    },
    /** 位置四项都较差：四张卡都有提示（D/R 的提示由界面给），顶部卡只放前两条。 */
    voicePoor: () => {
        let s = withSection(green(measured()), "directRatio", { drDb: 3.3, severity: "heavy", tone: "red" });
        s = withSection(s, "plosive", {
            worstRatioDb: 21.4,
            events: 18,
            severity: "heavy",
            eventsOverModerate: 6,
            eventsOverHeavy: 3,
            tone: "red",
        });
        s = withSection(s, "sibilance", { highOverVowelDb: 4.2, severity: "heavy", tone: "red" });
        s = withSection(s, "click", { perMinute: 96, count: 64, analysedSeconds: 40, severity: "heavy", tone: "red" });
        return {
            ...s,
            fixes: [],
            advice: advice("good", "none", "card-button", {
                plosive: "pop-filter-or-back-off",
                sibilance: "angle-soften-de-ess",
                click: "back-off-a-little",
            }),
        };
    },
    /** 位置四项都是一般：卡片琥珀，没有提示；顶部卡仍是“可以开始录音了”。 */
    voiceFair: () => {
        let s = withSection(green(measured()), "directRatio", { drDb: 8.6, severity: "moderate", tone: "amber" });
        s = withSection(s, "plosive", {
            worstRatioDb: 11.2,
            events: 20,
            severity: "moderate",
            eventsOverModerate: 2,
            eventsOverHeavy: 0,
            tone: "amber",
        });
        s = withSection(s, "sibilance", { highOverVowelDb: -1.2, severity: "moderate", tone: "amber" });
        s = withSection(s, "click", {
            perMinute: 58,
            count: 39,
            analysedSeconds: 40,
            severity: "moderate",
            tone: "amber",
        });
        return { ...s, fixes: [], advice: advice("good", "none", "card-button") };
    },
    /** 喷麦只有一下超过较差的线：算一般，卡上写“1/19 个字超过较差线”；其余都好，仍可以开始录音。 */
    plosiveOnce: () => {
        const s = withSection(green(measured()), "plosive", {
            worstRatioDb: 17.3,
            events: 19,
            severity: "moderate",
            eventsOverModerate: 1,
            eventsOverHeavy: 1,
            tone: "amber",
        });
        return { ...s, fixes: [], advice: advice("good", "none", "card-button") };
    },
    /** 喷麦、口水音较差，耳机麦：没有推荐距离，也没有方向卡；带“退后一点”的提示只说不涉及距离的部分。 */
    voiceMixedHeadset: () => ({
        ...SCENES.voiceMixed(),
        micType: "headset",
        recommendedDistance: null,
    }),
    /** 房间要换且方向提示是动作加次要按钮：顶部卡的动作最多。 */
    room1Dir: () =>
        measured({ fixes: ["room"], advice: advice("change-room-and-move-closer", "none", "action-with-button") }),
    /** 有读数要再测：噪声和房间。 */
    lowConfidence: () => {
        let s = withSection(measured(), "noise", {
            reliability: "retest",
            retestReason: "voice-detected",
            tone: "none",
        });
        s = withSection(s, "reverb", { reliability: "retest", retestReason: "low-pnr", tone: "none" });
        return { ...s, fixes: [] };
    },
    /**
     * D/R 拍手太少：轻拍凑到上限、没削波又量得出的不够 direct_ratio.min_clean_claps 下，带着“拍手太少”往下走。
     * 原生这时给要再测（few-claps），读数是默认值、不分档；其余三项照常。
     */
    drFewClaps: () => {
        const s = withSection(SCENES.ready(), "directRatio", {
            drDb: 0,
            lowerBoundOnly: false,
            graded: false,
            reliability: "retest",
            retestReason: "few-claps",
            tone: "none",
        });
        return { ...s, fixes: [] };
    },
    /** 调过增益：增益、底噪、电流声、齿音过期。 */
    staleGain: () => ({ ...staled(green(measured()), "gain"), fixes: [] }),
    /** 挪过位置。 */
    stalePosition: () => ({ ...staled(green(measured()), "position"), fixes: [] }),
    /** 换过房间：全部过期。 */
    staleRoom: () => ({ ...staled(green(measured()), "room"), fixes: [] }),
    /** 重开工程：读回来的结果，各步有证据，页顶写测于何时。 */
    restored: () => restoredFrom(withEvidence(SCENES.ready())),
    /** 重开工程后宿主的采样率和测量时不同：读回来的结果全部过期。 */
    restoredStale: () => restoredFrom(SCENES.staleRoom()),
};

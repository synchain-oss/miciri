// SPDX-License-Identifier: GPL-3.0-or-later
//
// 预览用的假快照：形状完全按 docs/contracts/BRIDGE.md 与 web/shared/bridge-api.js 的字段表。
// 每个对象都经 fields() 建出：表里有而值缺、值有而表里没有，都当场抛错，所以契约追加字段后，
// 这里不跟着改就会在预览和冒烟里立刻红，而不是悄悄漏字段。
// 数值只是占位的合理值，不代表任何算法结果；没做过的步骤没有 results 的键，与契约一致。

import { PHRASE_PRESETS } from "../../web/app/phrase/phrase-core.js";
import { defaultNav } from "./nav.js";
import {
    BRIDGE_API_VERSION,
    ENUM_STEP_ID,
    SNAPSHOT_BANDS,
    SNAPSHOT_CONNECT,
    SNAPSHOT_ADVICE,
    SNAPSHOT_RECOMMENDED_DISTANCE,
    SNAPSHOT_DEVICE,
    SNAPSHOT_LIVE,
    SNAPSHOT_PHRASE,
    SNAPSHOT_ROOT,
    SNAPSHOT_STEP,
} from "../../web/shared/bridge-api.js";

/** 各步的计划纯测试时长（秒）：idle 时也给出，准备页写“约 N 秒”。数值只是预览占位。 */
export const PLAN_SEC = { connect: 6, gain: 8, quiet: 8, room: 20, position: 60, direction: 25 };

/** 档位边界的占位值，与 thresholds.json 同名项相等（冒烟逐项核对，不会悄悄漂移）。 */
export const BANDS = {
    tpTooQuietDbfs: -18,
    tpQuietDbfs: -12,
    tpLoudDbfs: -6,
    tpTooLoudDbfs: -3,
    targetPeakDbfs: -9,
    snrBadBelowDb: 35,
    snrGoodAboveDb: 45,
    t20DryBelowS: 0.25,
    t20NormalBelowS: 0.45,
    t20BoomyBelowS: 0.7,
    clipAdviceDropDb: 6,
    t20BandsHz: [500, 1000, 2000, 4000],
    drResolutionDb: 3,
    plosiveResolutionDb: 6,
    sibilanceResolutionDb: 5.2,
    drModerateBelowDb: 12,
    drHeavyBelowDb: 5,
    plosiveModerateAboveDb: 9,
    plosiveHeavyAboveDb: 15,
    plosiveHeavyMinEvents: 2,
    sibilanceModerateAboveDb: -3,
    sibilanceHeavyAboveDb: 2,
    clickModeratePerMin: 45,
    clickHeavyPerMin: 75,
    voiceHfRatioLackingDb: -32,
    voiceSpectrumHz: [
        25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150,
        4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
    ],
};

/** 推荐距离的占位值，与 thresholds.json 的 recommended_distance 相等；耳机麦为 null。 */
export function recommendedDistanceOf(micType) {
    if (micType === "headset") return null;
    const [lo, hi, min, max] = micType === "dynamic" ? [5, 10, 5, 10] : [15, 15, 10, 30];
    return fields(SNAPSHOT_RECOMMENDED_DISTANCE, { aroundLowCm: lo, aroundHighCm: hi, minCm: min, maxCm: max }, "rd");
}

/** 没有步骤在跑时的 live。 */
export function idleLive() {
    return fields(
        SNAPSHOT_LIVE,
        {
            phase: "none",
            round: 0,
            rounds: 0,
            phaseElapsedSec: 0,
            phaseDurationSec: 0,
            claps: [],
            clapsNeeded: 4,
            clapsMax: 8,
            directionIndex: 0,
            notice: "none",
            noticeSec: 0,
            clapDetails: [],
            waiting: false,
            canEnd: false,
            need: "none",
            needLeft: 0,
            heard: 0,
            taps: [],
            tapsNeeded: 3,
            held: false,
            canBack: false,
            again: "none",
        },
        "live",
    );
}

export function idlePhrase(patch = {}) {
    return fields(
        SNAPSHOT_PHRASE,
        {
            mode: "none",
            status: "idle",
            invalidReason: "none",
            hasReference: false,
            refCreatedAtMs: 0,
            refSampleRate: 0,
            refError: "none",
            takeIndex: 0,
            loopSeq: 0,
            checks: [...PHRASE_PRESETS.speech],
            ...patch,
        },
        "phrase",
    );
}

/** 按字段表建对象，键序与表一致；缺值或多值抛错。 */
export function fields(keys, values, what) {
    const given = Object.keys(values);
    const missing = keys.filter((k) => !given.includes(k));
    const extra = given.filter((k) => !keys.includes(k));
    if (missing.length || extra.length) {
        throw new Error(`${what}：与字段表不符，缺 [${missing.join(", ")}]，多 [${extra.join(", ")}]`);
    }
    return Object.fromEntries(keys.map((k) => [k, values[k]]));
}

/**
 * @param {{lang?: string, uiScale?: number, guideSeen?: boolean, langChosen?: boolean, layout?: "mono"|"stereo"}} [o]
 * @returns 一份「刚打开插件、什么都没测」的快照
 */
export function buildSnapshot(o = {}) {
    const steps = Object.fromEntries(
        ENUM_STEP_ID.map((id) => [
            id,
            fields(
                SNAPSHOT_STEP,
                {
                    status: "idle",
                    progressSec: 0,
                    durationSec: PLAN_SEC[id],
                    invalidReason: "none",
                    evidenceRev: 0,
                    runs: 0,
                    doneAtMs: 0,
                    badGain: false,
                },
                `steps.${id}`,
            ),
        ]),
    );
    return fields(
        SNAPSHOT_ROOT,
        {
            apiVersion: BRIDGE_API_VERSION,
            lang: o.lang || "zh",
            uiScale: o.uiScale || 1,
            guideSeen: o.guideSeen !== false,
            micType: "unknown",
            device: fields(
                SNAPSHOT_DEVICE,
                {
                    sampleRate: 48000,
                    bufferSize: 512,
                    layout: o.layout || "mono",
                    hostName: "Preview",
                    offlineRender: false,
                },
                "device",
            ),
            connect: fields(
                SNAPSHOT_CONNECT,
                {
                    signalState: "waiting",
                    callbackAgeSec: 0,
                    allZero: false,
                    noiseDbfs: -90,
                    channelStatusL: "unknown",
                    channelStatusR: "unknown",
                    channelPrompt: "none",
                    channelPromptDismissed: false,
                    analysedChannel: "left",
                    bandwidth: null,
                },
                "connect",
            ),
            steps,
            results: {},
            bands: fields(SNAPSHOT_BANDS, { ...BANDS }, "bands"),
            live: idleLive(),
            fixes: [],
            advice: fields(
                SNAPSHOT_ADVICE,
                {
                    room: "unknown",
                    distance: "none",
                    directionPrompt: "none",
                    plosive: "none",
                    sibilance: "none",
                    click: "none",
                },
                "advice",
            ),
            previous: {},
            recommendedDistance: recommendedDistanceOf("unknown"),
            // 导航状态归“处理器”（假后端的闭包），出快照时由 backend.js 换成它记着的那一份；这里只是新实例的样子
            nav: defaultNav(),
            restored: false,
            phrase: idlePhrase(),
            quietBandwidth: null,
            speechBandwidth: null,
            // 缺省为真（已经选过语言），这样别的冒烟不被选语言页挡住；false 用来演第一次打开
            langChosen: o.langChosen !== false,
        },
        "snapshot",
    );
}

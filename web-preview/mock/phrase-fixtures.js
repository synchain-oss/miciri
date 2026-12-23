// SPDX-License-Identifier: GPL-3.0-or-later
//
// 参考句对照页用的预览快照夹具：覆盖无参考、建参考、参考已建、一致/差异提示、句子不匹配、测不出与循环中各场景。
// 所有字段均按桥契约表校验，数值仅作占位。

import { ENUM_PHRASE_CHECK_ITEM } from "../../web/shared/bridge-api.js";
import { rejudgePhrase, withResult } from "./results.js";
import { buildSnapshot, idlePhrase, idleLive } from "./snapshot.js";

const DEFAULT_REF_AT_MS = 1796284800000;

const base = (phrasePatch = {}, resultPatch = null, livePatch = null) => {
    const s = buildSnapshot();
    s.connect.signalState = "ok";
    s.nav = { page: "phrase", retest: false, queue: [], armed: false, gainAck: null, dirSeen: false };
    s.phrase = idlePhrase(phrasePatch);
    if (resultPatch) s.results.phrase = rejudgePhrase(withResult("phrase", resultPatch), s.phrase.checks);
    if (livePatch) s.live = { ...idleLive(), ...livePatch };
    return s;
};

const refMeta = {
    hasReference: true,
    refCreatedAtMs: DEFAULT_REF_AT_MS,
    refSampleRate: 48000,
};

const nullMeasures = {
    levelDeltaDb: null,
    lowDeltaDb: null,
    highDeltaDb: null,
    alphaDeltaDb: null,
    f0DeltaSemitones: null,
    roomDeltaDb: null,
    rate: null,
    levelLimitDb: null,
    lowLimitDb: null,
    highLimitDb: null,
    alphaLimitDb: null,
    f0LimitSemitones: null,
    rateLimitLog2: null,
    distanceLevelLimitDb: null,
};

// 供参考句对照界面开发与冒烟使用的 11 个场景
export const PHRASE_SCENES = {
    // 1. 无参考
    noRef: () => base(),

    // 2. 建参考第 1 遍中（朗读段进行中，已过最短有效时长，可点完成）
    buildingRefRound1: () =>
        base({ mode: "reference", status: "running", hasReference: false, takeIndex: 0 }, null, {
            phase: "phrase-speech",
            round: 1,
            rounds: 2,
            phaseElapsedSec: 3.4,
            phaseDurationSec: 15,
            waiting: false,
            canEnd: true,
            need: "seconds",
            needLeft: 0,
            heard: 2.8,
        }),

    // 3. 参考已建（尚未对照）
    refReady: () => base({ ...refMeta, status: "done" }),

    // 4. 对照一致
    consistent: () =>
        base(
            { ...refMeta, status: "done", takeIndex: 1, loopSeq: 1 },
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
                takeIndex: 1,
                tone: "green",
            },
        ),

    // 5. 与参考差距较大（无远近方向提示）
    different: () =>
        base(
            { ...refMeta, status: "done", takeIndex: 1, loopSeq: 1 },
            {
                state: "different",
                unknownReason: "none",
                hint: "none",
                levelDeltaDb: 4.1,
                lowDeltaDb: 0.1,
                highDeltaDb: -0.1,
                alphaDeltaDb: 0.05,
                f0DeltaSemitones: 0.0,
                roomDeltaDb: 0.1,
                rate: 1.0,
                takeIndex: 1,
                tone: "amber",
            },
        ),

    // 6. 近了
    closer: () =>
        base(
            { ...refMeta, status: "done", takeIndex: 1, loopSeq: 1 },
            {
                state: "different",
                unknownReason: "none",
                hint: "closer",
                levelDeltaDb: 4.6,
                lowDeltaDb: 2.8,
                highDeltaDb: 1.4,
                alphaDeltaDb: 0.4,
                f0DeltaSemitones: 0.1,
                roomDeltaDb: -0.8,
                rate: 1.0,
                takeIndex: 1,
                tone: "amber",
            },
        ),

    // 7. 远了
    farther: () =>
        base(
            { ...refMeta, status: "done", takeIndex: 1, loopSeq: 1 },
            {
                state: "different",
                unknownReason: "none",
                hint: "farther",
                levelDeltaDb: -4.8,
                lowDeltaDb: -2.4,
                highDeltaDb: -1.6,
                alphaDeltaDb: -0.5,
                f0DeltaSemitones: -0.1,
                roomDeltaDb: 1.1,
                rate: 0.99,
                takeIndex: 1,
                tone: "amber",
            },
        ),

    // 7b. 七项全选，通过、不通过与缺测混在一起：低频与语速超出（语速出到标尺端点外），高频缺测，其余通过
    mixed: () =>
        base(
            { ...refMeta, status: "done", takeIndex: 1, loopSeq: 1, checks: [...ENUM_PHRASE_CHECK_ITEM] },
            {
                state: "different",
                unknownReason: "none",
                hint: "none",
                levelDeltaDb: 1.4,
                lowDeltaDb: -2.1,
                highDeltaDb: null,
                alphaDeltaDb: 0.6,
                f0DeltaSemitones: -0.4,
                roomDeltaDb: 0.3,
                rate: 1.6,
                takeIndex: 1,
                tone: "amber",
            },
        ),

    // 8. 句子不匹配
    rejected: () =>
        base(
            { ...refMeta, status: "done", takeIndex: 1, loopSeq: 1 },
            {
                ...nullMeasures,
                state: "rejected",
                unknownReason: "none",
                hint: "none",
                takeIndex: 1,
                tone: "red",
            },
        ),

    // 9. 测不出（干净点不够）
    unknownInsufficientPoints: () =>
        base(
            { ...refMeta, status: "done", takeIndex: 1, loopSeq: 1 },
            {
                ...nullMeasures,
                state: "unknown",
                unknownReason: "insufficient-points",
                hint: "none",
                takeIndex: 1,
                tone: "none",
            },
        ),

    // 10. 循环中第 3 遍（已完成第 2 遍，正在朗读第 3 遍）
    loopTake3: () =>
        base(
            { ...refMeta, mode: "compare", status: "running", takeIndex: 2, loopSeq: 1 },
            {
                state: "consistent",
                unknownReason: "none",
                hint: "none",
                levelDeltaDb: -0.4,
                lowDeltaDb: -0.2,
                highDeltaDb: 0.2,
                alphaDeltaDb: 0.0,
                f0DeltaSemitones: 0.1,
                roomDeltaDb: 0.1,
                rate: 1.02,
                takeIndex: 2,
                tone: "green",
            },
            {
                phase: "phrase-speech",
                round: 3,
                rounds: 0,
                phaseElapsedSec: 2.2,
                phaseDurationSec: 15,
                waiting: false,
                canEnd: true,
                need: "seconds",
                needLeft: 0,
                heard: 1.6,
            },
        ),
};

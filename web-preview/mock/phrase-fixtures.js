// SPDX-License-Identifier: GPL-3.0-or-later
//
// 参考句对照页用的预览快照夹具：覆盖无参考、建参考、参考已建、一致/差异提示、句子不匹配、测不出与循环中各场景。
// 所有字段均按桥契约表校验，数值仅作占位。

import { withResult } from "./results.js";
import { buildSnapshot, idlePhrase, idleLive } from "./snapshot.js";

const DEFAULT_REF_AT_MS = 1796284800000;

const base = (phrasePatch = {}, resultPatch = null, livePatch = null) => {
    const s = buildSnapshot();
    s.connect.signalState = "ok";
    s.nav = { page: "phrase", retest: false, queue: [], armed: false };
    s.phrase = idlePhrase(phrasePatch);
    if (resultPatch) s.results.phrase = withResult("phrase", resultPatch);
    if (livePatch) s.live = { ...idleLive(), ...livePatch };
    return s;
};

const refMeta = {
    hasReference: true,
    refCreatedAtMs: DEFAULT_REF_AT_MS,
    refSampleRate: 48000,
};

const nullMeasures = {
    gainDb: null,
    levelDeltaDb: null,
    silenceDeltaDb: null,
    lowDeltaDb: null,
    highDeltaDb: null,
    alphaDeltaDb: null,
    f0DeltaSemitones: null,
    roomDeltaDb: null,
    rate: null,
    levelLimitDb: null,
    silenceLimitDb: null,
    lowLimitDb: null,
    highLimitDb: null,
    alphaLimitDb: null,
    silenceReliable: false,
};

// 供参考句对照界面开发与冒烟使用的 10 个场景
export const PHRASE_SCENES = {
    // 1. 无参考
    noRef: () => base(),

    // 2. 建参考第 1 遍中（朗读段进行中，已过最短 1 s，可点读完了）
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
            heard: 3.4,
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
                gainDb: null,
                levelDeltaDb: 0.3,
                silenceDeltaDb: -0.2,
                lowDeltaDb: 0.1,
                highDeltaDb: -0.2,
                alphaDeltaDb: 0.1,
                f0DeltaSemitones: 0.05,
                roomDeltaDb: 0.2,
                rate: 1.01,
                silenceReliable: true,
                takeIndex: 1,
                tone: "green",
            },
        ),

    // 5. 增益变了
    gainChanged: () =>
        base(
            { ...refMeta, status: "done", takeIndex: 1, loopSeq: 1 },
            {
                state: "different",
                unknownReason: "none",
                hint: "gain-changed",
                gainDb: 4.2,
                levelDeltaDb: 4.1,
                silenceDeltaDb: 4.2,
                lowDeltaDb: 0.1,
                highDeltaDb: -0.1,
                alphaDeltaDb: 0.05,
                f0DeltaSemitones: 0.0,
                roomDeltaDb: 0.1,
                rate: 1.0,
                silenceReliable: true,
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
                gainDb: null,
                levelDeltaDb: 3.6,
                silenceDeltaDb: 0.1,
                lowDeltaDb: 2.8,
                highDeltaDb: 1.4,
                alphaDeltaDb: 0.4,
                f0DeltaSemitones: 0.1,
                roomDeltaDb: -0.8,
                rate: 1.0,
                silenceReliable: true,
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
                gainDb: null,
                levelDeltaDb: -3.8,
                silenceDeltaDb: -0.1,
                lowDeltaDb: -2.4,
                highDeltaDb: -1.6,
                alphaDeltaDb: -0.5,
                f0DeltaSemitones: -0.1,
                roomDeltaDb: 1.1,
                rate: 0.99,
                silenceReliable: true,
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

    // 10. 循环中第 3 遍（已完成第 2 遍并展示结果，正在朗读第 3 遍）
    loopTake3: () =>
        base(
            { ...refMeta, mode: "compare", status: "running", takeIndex: 2, loopSeq: 1 },
            {
                state: "consistent",
                unknownReason: "none",
                hint: "none",
                gainDb: null,
                levelDeltaDb: -0.4,
                silenceDeltaDb: 0.1,
                lowDeltaDb: -0.2,
                highDeltaDb: 0.2,
                alphaDeltaDb: 0.0,
                f0DeltaSemitones: 0.1,
                roomDeltaDb: 0.1,
                rate: 1.02,
                silenceReliable: true,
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
                heard: 2.2,
            },
        ),
};

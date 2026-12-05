// SPDX-License-Identifier: GPL-3.0-or-later

import { createRun } from "./lib/harness.mjs";
import { PHRASE_SCENES } from "../mock/phrase-fixtures.js";
import { navPayload, remoteModel, restoreNav, visibleSteps } from "../../web/app/flow/flow-core.js";

const run = createRun("参考句对照逻辑");
const { phraseResult, phraseProgress, phraseFailure, pointerPosition } =
    await import("../../web/app/phrase/phrase-core.js").catch(() => ({}));
if (run.check(typeof phraseResult === "function", "有参考句对照模型")) {
    const expected = {
        consistent: ["consistent", []],
        different: ["different", ["try-again"]],
        closer: ["different", ["closer"]],
        farther: ["different", ["farther"]],
        rejected: ["rejected", []],
        unknownInsufficientPoints: ["insufficient-points", []],
        loopTake3: ["consistent", []],
    };
    for (const [name, outcome] of Object.entries(expected)) {
        const model = phraseResult(PHRASE_SCENES[name]().results.phrase);
        run.eq([model.conclusion, model.actions], outcome, name);
    }
    const diff = PHRASE_SCENES.different().results.phrase;
    run.eq(phraseResult(diff).checked.find((row) => row.id === "level").status, "fail", "显示音量的逐项结论");
    run.eq(
        phraseResult({ ...diff, state: "unknown", unknownReason: "missing-measures" }).conclusion,
        "missing-measures",
        "缺测有单独说明",
    );
    run.check(
        phraseResult(PHRASE_SCENES.rejected().results.phrase).checked.every((row) => row.position === null),
        "句子不符不画指针",
    );
    // 旧工程读回时万一仍带已停用的 gain-changed，也回退到通用的再试一次
    run.eq(phraseResult({ ...diff, hint: "gain-changed" }).actions, ["try-again"], "已停用的增益提示回退为再读一遍");
    const noPitch = {
        ...diff,
        state: "unknown",
        unknownReason: "missing-measures",
        checkStatuses: diff.checkStatuses.map((s, i) => (i === 5 ? "unknown" : s === "fail" ? "pass" : s)),
    };
    run.eq(phraseResult(noPitch).actions, ["pitch-unknown"], "勾了音高却没测到时提示可以取消勾选");
    run.eq(phraseResult(noPitch, ["level", "distance", "low", "high", "alpha"]).actions, [], "没勾音高时不出这条提示");
    run.eq(phraseResult({ ...noPitch, stale: true }).actions, [], "过期时不出音高提示");
    const stale = phraseResult({ ...diff, stale: true });
    run.eq([stale.conclusion, stale.actions], ["stale", []], "过期压过旧结论、动作与超容差列表");
    run.eq(stale.checked.filter((row) => row.position !== null).length, 3, "过期保留三项读数");
    run.eq(
        phraseResult({ ...diff, highDeltaDb: null })
            .checked.filter((row) => ["level", "low", "high"].includes(row.id))
            .map((p) => [p.id, p.position === null]),
        [
            ["level", false],
            ["low", false],
            ["high", true],
        ],
        "只显示三项指针，null 不会画成零",
    );
    for (const [delta, limit, position] of [
        [0, 2, 50],
        [-2, 2, 25],
        [2, 2, 75],
        [-1, 2, 37.5],
        [1, 2, 62.5],
        [-20, 2, 0],
        [20, 2, 100],
        [null, 2, null],
        [0, null, null],
        [0, 0, null],
    ]) {
        run.eq(pointerPosition(delta, limit), position, `指针差值 ${delta}、容差 ${limit}`);
    }
    const speech = PHRASE_SCENES.buildingRefRound1().live;
    run.eq(phraseProgress({ ...speech, phase: "none" }), null, "非朗读阶段不返回进度");
    run.eq(phraseProgress(speech), { round: 1, rounds: 2, canEnd: true }, "朗读可结束");
    run.eq(phraseProgress({ ...speech, canEnd: false }).canEnd, false, "未收够不可结束");
    for (const refError of ["mismatch", "insufficient-points", "changed-during"]) {
        run.eq(phraseFailure({ status: "invalid", refError }), refError, `建参考失败 ${refError}`);
    }
    run.eq(
        phraseFailure({ status: "invalid", refError: "none", invalidReason: "overflow" }),
        "interrupted",
        "采集作废有重试提示",
    );

    const refRm = remoteModel(PHRASE_SCENES.buildingRefRound1());
    run.eq(
        [refRm.step, refRm.struct, refRm.cmd.key, refRm.words, refRm.keep.key, refRm.aux, refRm.end, refRm.stop],
        [
            "phrase",
            "phrase:reference",
            "phrase.rm.cmd",
            "phrase.sentence",
            "phrase.rm.ref-hint",
            { key: "phrase.round-of", vars: { n: 1, total: 2 } },
            { can: true, key: "phrase.end" },
            false,
        ],
        "建参考运行时大字画面模型",
    );
    const cmpRm = remoteModel(PHRASE_SCENES.loopTake3());
    run.eq(
        [cmpRm.step, cmpRm.struct, cmpRm.keep.key, cmpRm.aux, cmpRm.end, cmpRm.stop],
        [
            "phrase",
            "phrase:compare",
            "phrase.rm.check-hint",
            { key: "phrase.round", vars: { n: 3 } },
            { can: true, key: "phrase.end" },
            true,
        ],
        "对照运行时大字画面模型",
    );
    run.eq(
        remoteModel(PHRASE_SCENES.loopTake3(), { phraseStopping: true }),
        null,
        "正在停止单次对照时立即退出大字画面",
    );
    run.eq(remoteModel(PHRASE_SCENES.refReady(), { justFinished: "phrase" }), null, "录音页不显示流程步骤的绿色成功屏");
}
const snapshot = PHRASE_SCENES.noRef();
run.eq(restoreNav(snapshot, snapshot.nav).view, "phrase", "恢复到独立页");
run.eq(
    navPayload({ view: "phrase", retesting: true, queue: ["gain"], armed: "phrase" }),
    { page: "phrase", retest: false, queue: [], armed: false },
    "独立页不保存重测上下文",
);
run.check(!visibleSteps(snapshot).includes("phrase"), "独立页不进步骤条");
run.finish();

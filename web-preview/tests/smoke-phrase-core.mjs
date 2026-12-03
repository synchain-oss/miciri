// SPDX-License-Identifier: GPL-3.0-or-later

import { createRun } from "./lib/harness.mjs";
import { PHRASE_SCENES } from "../mock/phrase-fixtures.js";
import { navPayload, restoreNav, visibleSteps } from "../../web/app/flow/flow-core.js";

const run = createRun("参考句对照逻辑");
const { phraseResult, phraseProgress, phraseFailure, pointerPosition } =
    await import("../../web/app/phrase/phrase-core.js").catch(() => ({}));
if (run.check(typeof phraseResult === "function", "有参考句对照模型")) {
    const expected = {
        consistent: ["consistent", []],
        gainChanged: ["different", ["gain"]],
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
    const gain = PHRASE_SCENES.gainChanged().results.phrase;
    run.eq(
        phraseResult({ ...gain, hint: "none", silenceDeltaDb: 4, alphaDeltaDb: -5 }).outside,
        ["silence", "alpha"],
        "列出超容差的非指针项",
    );
    run.eq(
        phraseResult({ ...gain, silenceDeltaDb: 4, alphaDeltaDb: -5 }).outside,
        ["alpha"],
        "增益变了时底噪跟着平移，不单列安静段",
    );
    run.eq(
        phraseResult({ ...gain, state: "unknown", unknownReason: "missing-measures" }).conclusion,
        "missing-measures",
        "缺测有单独说明",
    );
    run.eq(phraseResult(PHRASE_SCENES.rejected().results.phrase).pointers, [], "句子不符不画指针");
    run.eq(phraseResult({ ...gain, hint: "none" }).actions, ["try-again"], "没有提示时建议再读一遍");
    run.eq(phraseResult({ ...gain, silenceReliable: false }).quietHint, true, "安静段不可靠");
    const stale = phraseResult({ ...gain, stale: true, silenceReliable: false });
    run.eq([stale.conclusion, stale.actions, stale.quietHint], ["stale", [], false], "过期压过旧结论、动作和提示");
    run.eq(stale.pointers.length, 3, "过期保留三项读数");
    run.eq(
        phraseResult({ ...gain, highDeltaDb: null }).pointers.map((p) => [p.id, p.position === null]),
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
    run.eq(
        phraseProgress({ ...speech, phase: "phrase-silence", phaseDurationSec: 3, phaseElapsedSec: 0.2 }),
        { round: 1, rounds: 2, phase: "silence", seconds: 3, canEnd: false },
        "安静段按桥计时，不可手动结束",
    );
    run.eq(phraseProgress(speech).canEnd, true, "朗读可结束");
    run.eq(phraseProgress({ ...speech, canEnd: false }).canEnd, false, "未收够不可结束");
    for (const refError of ["mismatch", "insufficient-points", "changed-during"]) {
        run.eq(phraseFailure({ status: "invalid", refError }), refError, `建参考失败 ${refError}`);
    }
    run.eq(
        phraseFailure({ status: "invalid", refError: "none", invalidReason: "overflow" }),
        "interrupted",
        "采集作废有重试提示",
    );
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

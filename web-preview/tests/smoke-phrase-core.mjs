// SPDX-License-Identifier: GPL-3.0-or-later

import { readText } from "./lib/files.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { PHRASE_SCENES } from "../mock/phrase-fixtures.js";
import { rejudgePhrase, withResult } from "../mock/results.js";
import { idlePhrase } from "../mock/snapshot.js";
import { ENUM_PHRASE_CHECK_ITEM } from "../../web/shared/bridge-api.js";
import { navPayload, remoteModel, restoreNav, visibleSteps } from "../../web/app/flow/flow-core.js";

const run = createRun("参考句对照逻辑");
const {
    phraseResult,
    phraseProgress,
    phraseFailure,
    pointerPosition,
    scaleMark,
    rateMark,
    distanceMark,
    distanceSides,
    phrasePreset,
    PHRASE_PRESETS,
} = await import("../../web/app/phrase/phrase-core.js").catch(() => ({}));
if (run.check(typeof phraseResult === "function", "有参考句对照模型")) {
    const expected = {
        consistent: ["consistent", []],
        different: ["different", ["try-again"]],
        closer: ["different", ["closer"]],
        farther: ["different", ["farther"]],
        mixed: ["different", ["try-again"]],
        rejected: ["rejected", []],
        unknownInsufficientPoints: ["insufficient-points", []],
        loopTake3: ["consistent", []],
    };
    for (const [name, outcome] of Object.entries(expected)) {
        const model = phraseResult(PHRASE_SCENES[name]().results.phrase);
        run.eq([model.conclusion, model.actions], outcome, name);
    }
    // 预设：说话是全部七项，唱歌只看远近与高频。认预设只看选了哪几项，不看次序
    const ALL = [...ENUM_PHRASE_CHECK_ITEM];
    const OLD_SPEECH = ALL.filter((id) => id !== "rate"); // 语速加进说话预设之前存下的勾选
    run.eq(PHRASE_PRESETS, { speech: ALL, singing: ["distance", "high"] }, "两套预设各有哪几项");
    for (const [checks, preset] of [
        [ALL, "speech"],
        [[...ALL].reverse(), "speech"],
        [["high", "distance"], "singing"],
        [OLD_SPEECH, "custom"],
        [["distance"], "custom"],
        [["distance", "high", "rate"], "custom"],
    ])
        run.eq(phrasePreset(checks), preset, `勾选 ${checks.join("、")} 认成 ${preset}`);
    run.eq(phrasePreset(idlePhrase().checks), "speech", "新工程的默认勾选是说话预设");
    // 新工程的勾选由原生给：两边的预设不一致时，一打开录音页就会显示“自定义”
    const native = readText(repoRoot(), "src/core/phrase/Phrase.h");
    const nativePreset = (name) => native.match(new RegExp(`PhraseChecks ${name} =\\s*([^;]+);`))?.[1];
    run.eq(nativePreset("kSpeechPhraseChecks"), "kAllPhraseChecks", "原生的说话预设也是全部确认项");
    run.eq(
        [...(nativePreset("kSingingPhraseChecks") ?? "").matchAll(/PhraseCheckItem::(\w+)/g)].map((m) =>
            m[1].toLowerCase(),
        ),
        PHRASE_PRESETS.singing,
        "原生的唱歌预设与网页相同",
    );
    const slow = withResult("phrase", { rate: 0.8 });
    run.eq(
        [ALL, OLD_SPEECH].map((checks) => rejudgePhrase({ ...slow }, checks).state),
        ["different", "consistent"],
        "只有语速超出容差：说话预设判没通过，没选语速时不影响结论",
    );

    const diff = PHRASE_SCENES.different().results.phrase;
    run.eq(phraseResult(diff).checked.find((row) => row.id === "level").status, "fail", "显示音量的逐项结论");
    run.eq(
        phraseResult({ ...diff, state: "unknown", unknownReason: "missing-measures" }).conclusion,
        "missing-measures",
        "缺测有单独说明",
    );
    const rejected = phraseResult(PHRASE_SCENES.rejected().results.phrase).checked;
    run.check(
        rejected.length > 0 && rejected.every((row) => row.sides !== null && row.mark === null),
        "句子不符：区间照画，不画点",
    );
    run.eq(
        rejected.find((row) => row.id === "distance").sides,
        { lo: "unknown", hi: "unknown" },
        "句子不符：远近两侧是未知，不给判断",
    );
    // 旧工程读回时万一仍带已停用的 gain-changed，也回退到通用的再试一次
    run.eq(phraseResult({ ...diff, hint: "gain-changed" }).actions, ["try-again"], "已停用的增益提示回退为再读一遍");
    const noPitch = {
        ...diff,
        state: "unknown",
        unknownReason: "missing-measures",
        checkStatuses: diff.checkStatuses.map((s, i) => (i === 5 ? "unknown" : s === "fail" ? "pass" : s)),
    };
    run.eq(phraseResult(noPitch).actions, ["pitch-unknown"], "选了音高却没测到时提示可以关掉这一项");
    run.eq(phraseResult(noPitch, ["level", "distance", "low", "high", "alpha"]).actions, [], "没选音高时不出这条提示");
    run.eq(phraseResult({ ...noPitch, stale: true }).actions, [], "过期时不出音高提示");
    const stale = phraseResult({ ...diff, stale: true });
    run.eq([stale.conclusion, stale.actions], ["stale", []], "过期压过旧结论、动作与超容差列表");
    run.eq(
        stale.checked.map((row) => [row.id, row.mark !== null]),
        PHRASE_SCENES.different().phrase.checks.map((id) => [id, true]),
        "过期保留每一项的位置（整卡变灰）",
    );
    run.eq(
        [...new Set(stale.checked.map((row) => row.status))],
        ["pending"],
        "过期时选中的每一项都写“待测试”，不沿用旧的通过与不通过",
    );
    run.eq(
        phraseResult({ ...diff, stale: true }, ["level", "distance"]).details.map((row) => row.status),
        ["low", "high", "alpha", "pitch", "rate", "room"].map(() => "unchecked"),
        "过期时没选中的项仍是 unchecked，不被算成待测试",
    );
    run.eq(
        phraseResult({ ...diff, highDeltaDb: null }).checked.map((p) => [p.id, p.sides, p.mark === null]),
        [
            ["level", { lo: "fail", hi: "fail" }, false],
            ["distance", { lo: "level-only", hi: "level-only" }, false],
            ["low", { lo: "fail", hi: "fail" }, false],
            ["high", { lo: "fail", hi: "fail" }, true],
            ["alpha", { lo: "fail", hi: "fail" }, false],
            ["pitch", { lo: "fail", hi: "fail" }, false],
            ["rate", { lo: "fail", hi: "fail" }, false],
        ],
        "选中的每一项都画标尺：普通项两侧不合格，远近两侧看低频；null 只画区间不画点，不会画成零",
    );
    run.eq(
        phraseResult(diff, OLD_SPEECH).details.map((row) => [row.id, row.sides, row.mark]),
        [
            ["rate", null, null],
            ["room", null, null],
        ],
        "没选的项目和词尾房混量不画图",
    );
    run.eq(
        phraseResult(diff).details.map((row) => row.id),
        ["room"],
        "说话预设七项全选，详细读数里只剩词尾房混量",
    );
    const diffDistance = phraseResult(diff).checked.find((row) => row.id === "distance");
    run.eq(
        [diffDistance.status, diffDistance.mark.zone],
        ["pass", "level-only"],
        "音量差 4.1 dB 过了门限但低频没跟着变：点落在右侧的浅色合格区",
    );

    // 七项全选的混合场景：通过、不通过、缺测各有，语速出到端点外；远近的低频大降，左侧成了“远”的不合格区
    const mixed = Object.fromEntries(
        phraseResult(PHRASE_SCENES.mixed().results.phrase, PHRASE_SCENES.mixed().phrase.checks).checked.map((row) => [
            row.id,
            row,
        ]),
    );
    run.eq(Object.keys(mixed), ENUM_PHRASE_CHECK_ITEM, "七项全选时七行都有");
    run.eq(
        Object.values(mixed).map((row) => row.status),
        ["pass", "pass", "fail", "unknown", "pass", "pass", "fail"],
        "混合场景的逐项结论",
    );
    run.eq([mixed.rate.mark.clamp, mixed.rate.mark.position], ["hi", 100], "语速 160% 出界，夹到右端并标出界");
    run.eq(mixed.high.mark, null, "高频缺测不画点");
    run.eq(
        mixed.distance.mark,
        { position: 58.75, clamp: null, sides: { lo: "farther", hi: "level-only" }, zone: "center" },
        "低频大降、电平没到门限：左侧是“远”的不合格区，点仍在中间合格区",
    );
    run.eq(mixed.distance.sides, mixed.distance.mark.sides, "行上的两侧与点上的两侧一致");
    const distanceOf = (scene) =>
        phraseResult(PHRASE_SCENES[scene]().results.phrase).checked.find((row) => row.id === "distance");
    const closer = distanceOf("closer");
    run.eq(
        [closer.status, closer.sides, closer.mark.zone],
        ["fail", { lo: "level-only", hi: "closer" }, "closer"],
        "近了的一遍：右侧是“近”，点落在里面",
    );
    const farther = distanceOf("farther");
    run.eq(
        [farther.status, farther.sides, farther.mark.zone],
        ["fail", { lo: "farther", hi: "level-only" }, "farther"],
        "远了的一遍：左侧是“远”，点落在里面",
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
    // 对称项：端点是两倍容差，正好在端点不算出界，超过才夹到端点并标方向
    for (const [delta, limit, mark] of [
        [4, 2, { position: 100, clamp: null }],
        [-4, 2, { position: 0, clamp: null }],
        [4.01, 2, { position: 100, clamp: "hi" }],
        [-9, 2, { position: 0, clamp: "lo" }],
        [1, -1, null],
        [Infinity, 2, null],
        [NaN, 2, null],
    ]) {
        run.eq(scaleMark(delta, limit), mark, `标尺位置与出界：差值 ${delta}、容差 ${limit}`);
    }
    // 语速按 log2 刻度：快 19% 与慢 16% 关于中点对称，合格区边界正好落在 25% 与 75%
    const rateLimit = 0.25;
    const near = (v) => Math.round(v * 1e6) / 1e6;
    run.eq(rateMark(1, rateLimit), { position: 50, clamp: null }, "语速 100% 在中点");
    run.eq(near(rateMark(2 ** rateLimit, rateLimit).position), 75, "语速快到容差边界在 75%");
    run.eq(near(rateMark(2 ** -rateLimit, rateLimit).position), 25, "语速慢到容差边界在 25%");
    run.eq(
        near(rateMark(1.19, rateLimit).position + rateMark(1 / 1.19, rateLimit).position),
        100,
        "快 n 倍与慢 n 倍关于中点对称（log2 刻度）",
    );
    run.eq(rateMark(1.6, rateLimit).clamp, "hi", "语速 160% 出界");
    run.eq(rateMark(0.6, rateLimit).clamp, "lo", "语速 60% 出界");
    for (const bad of [0, -1, null, NaN]) run.eq(rateMark(bad, rateLimit), null, `语速 ${bad} 不画点`);

    // 远近：电平差的绝对值达到门限（>=）且低频同向超过门限（>）才算挪了。标尺横轴是电平差；
    // 两侧是什么区由这一遍的低频决定：低频升过门限右侧是“近”，降过门限左侧是“远”，否则仍合格（level-only）
    const LV = 4;
    const LO = 1;
    const BOTH_STILL = { lo: "level-only", hi: "level-only" };
    for (const [low, support, sides] of [
        [0, LO, BOTH_STILL],
        [1, LO, BOTH_STILL],
        [1.0001, LO, { lo: "level-only", hi: "closer" }],
        [-1, LO, BOTH_STILL],
        [-1.01, LO, { lo: "farther", hi: "level-only" }],
        [9, LO, { lo: "level-only", hi: "closer" }],
        [null, LO, { lo: "unknown", hi: "unknown" }],
        [NaN, LO, { lo: "unknown", hi: "unknown" }],
        [0.5, null, { lo: "unknown", hi: "unknown" }],
    ]) {
        run.eq(distanceSides(low, support), sides, `远近两侧：低频 ${low}、低频门限 ${support}`);
    }
    for (const [level, low, zone] of [
        [0, 0, "center"],
        [3.99, 3, "center"],
        [-3.99, -3, "center"],
        [0, 9, "center"],
        [4, 1.5, "closer"],
        [4, 1, "level-only"],
        [4, 1.0001, "closer"],
        [-4, -1.01, "farther"],
        [-4, -1, "level-only"],
        [-5, 2, "level-only"],
        [5, -2, "level-only"],
        [6, null, "unknown"],
        [-6, NaN, "unknown"],
        [1, null, "center"],
    ]) {
        run.eq(distanceMark(level, low, LV, LO)?.zone, zone, `远近：电平 ${level}、低频 ${low} 落在 ${zone}`);
    }
    run.eq(
        distanceMark(10, 2, LV, LO),
        { position: 100, clamp: "hi", sides: { lo: "level-only", hi: "closer" }, zone: "closer" },
        "远近电平出界：点夹在右端并标出界，仍在“近”区（门限在一倍、端点在两倍，夹过之后区不变）",
    );
    run.eq(
        distanceMark(-10, -0.5, LV, LO),
        { position: 0, clamp: "lo", sides: BOTH_STILL, zone: "level-only" },
        "远近电平出界但低频没跟着降：夹到左端，仍在浅色合格区",
    );
    run.eq(
        distanceMark(4, 2, LV, LO),
        { position: 75, clamp: null, sides: { lo: "level-only", hi: "closer" }, zone: "closer" },
        "门限在一倍处，正好在门限上算过了（>=）",
    );
    for (const args of [
        [null, 1, LV, LO],
        [4, 1, null, LO],
        [4, 1, 0, LO],
    ])
        run.eq(distanceMark(...args), null, `远近电平缺测或门限无效时不画点：${JSON.stringify(args)}`);
    const lowMissing = rejudgePhrase(
        withResult("phrase", { levelDeltaDb: 6, lowDeltaDb: null, distanceLevelLimitDb: LV, distanceLowSupportDb: LO }),
        ["distance"],
    );
    run.eq(
        [lowMissing.checkStatuses[1], distanceMark(6, null, LV, LO).zone],
        ["unknown", "unknown"],
        "低频缺测：判定是未知，点落在未知的一侧",
    );
    // 画法与判定同源：模拟器（与原生 judgePhrase 同一条规则）判“挪了”的地方，点恰好落在不合格的一侧。
    // 点在哪一侧按画出来的位置算（标尺上 25% 与 75% 是门限），不借用 zone，这样核对的是图本身
    const drawnSide = (m) => (m.position >= 75 ? m.sides.hi : m.position <= 25 ? m.sides.lo : "center");
    const failSide = (side) => side === "closer" || side === "farther";
    let agree = true;
    const seen = new Set();
    for (let level = -9; level <= 9; level += 0.25) {
        for (let low = -3; low <= 3; low += 0.125) {
            const r = rejudgePhrase(
                withResult("phrase", {
                    levelDeltaDb: level,
                    lowDeltaDb: low,
                    distanceLevelLimitDb: LV,
                    distanceLowSupportDb: LO,
                }),
                ["distance"],
            );
            const m = distanceMark(level, low, LV, LO);
            const side = drawnSide(m);
            const fail = r.checkStatuses[1] === "fail";
            seen.add(side);
            if (failSide(side) !== fail || side !== m.zone || (fail && side !== r.hint)) {
                agree = run.eq(
                    [side, m.zone],
                    [fail ? r.hint : "合格的某一区", side],
                    `远近图与判定不一致：电平 ${level}、低频 ${low}`,
                );
                break;
            }
        }
        if (!agree) break;
    }
    run.check(agree, "点落在不合格区 ⇔ 判定为挪了位置，且近、远与提示方向一致（逐点，含 >= 与 > 的边界）");
    run.eq(
        [...seen].sort(),
        ["center", "closer", "farther", "level-only"],
        "逐点核对覆盖了中间、浅色合格、近、远四种区域",
    );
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
            "phrase.rm.cmd.ref",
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
        [cmpRm.step, cmpRm.struct, cmpRm.cmd.key, cmpRm.keep.key, cmpRm.aux, cmpRm.end, cmpRm.stop],
        [
            "phrase",
            "phrase:compare",
            "phrase.rm.cmd.check",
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
    { page: "phrase", retest: false, queue: [], armed: false, gainAck: null, dirSeen: false },
    "独立页不保存重测上下文",
);
run.check(!visibleSteps(snapshot).includes("phrase"), "独立页不进步骤条");
run.finish();

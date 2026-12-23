// SPDX-License-Identifier: GPL-3.0-or-later

import { ENUM_PHRASE_CHECK_ITEM, ENUM_PHRASE_CHECK_STATUS } from "../../shared/bridge-api.js";

// 与原生的 kSpeechPhraseChecks、kSingingPhraseChecks 逐项相同：新工程的默认勾选由原生给，两边不同的话一打开就显示“自定义”
export const PHRASE_PRESETS = {
    speech: [...ENUM_PHRASE_CHECK_ITEM],
    singing: ["distance", "high"],
};

export function phrasePreset(checks) {
    return (
        Object.keys(PHRASE_PRESETS).find((id) => {
            const preset = PHRASE_PRESETS[id];
            return checks.length === preset.length && preset.every((item) => checks.includes(item));
        }) ?? "custom"
    );
}

const ACTION = { closer: "closer", farther: "farther" };

// 每条标尺横跨正负两倍容差，绿区是正负一倍；出界时点停在端点，并标出往哪一端出界，读数仍显示实际差值。
// 这三个是标尺布局常量（百分比与倍数），不是判据阈值：中点在 50%，一倍容差占 25%（与 phrase.css 里绿区、两侧区的 25% 一致），
// 端点是两倍容差。远近也用同一把尺子，横轴是电平差，门限因此正好落在绿区的边上。
const SCALE_CENTER_PCT = 50;
const SCALE_PCT_PER_LIMIT = 25;
const SCALE_SPAN_LIMITS = 2;

/**
 * 一条轴上的位置：差值按容差归一后映射成百分比（0 在左或下端，100 在右或上端）。
 * clamp 是出界方向（"lo"、"hi"），在界内为 null；差值或容差缺测、容差不是正数时返回 null（不画点，不把缺测画成零）。
 */
export function scaleMark(delta, limit) {
    if (!Number.isFinite(delta) || !Number.isFinite(limit) || limit <= 0) return null;
    const ratio = delta / limit;
    return {
        position: Math.max(0, Math.min(100, SCALE_CENTER_PCT + SCALE_PCT_PER_LIMIT * ratio)),
        clamp: ratio > SCALE_SPAN_LIMITS ? "hi" : ratio < -SCALE_SPAN_LIMITS ? "lo" : null,
    };
}

export function pointerPosition(delta, limit) {
    return scaleMark(delta, limit)?.position ?? null;
}

/** 语速按 log2 比值判（与原生一致：|log2(rate)| 对 rateLimitLog2），所以标尺也按 log2 刻度画，快 n% 与慢 n% 不对称。 */
export function rateMark(rate, limitLog2) {
    return Number.isFinite(rate) && rate > 0 ? scaleMark(Math.log2(rate), limitLog2) : null;
}

// 标尺两侧（超出一倍容差的部分）各是什么区：普通项两侧都不合格；远近见 distanceSides
const FAIL_SIDES = Object.freeze({ lo: "fail", hi: "fail" });
const UNKNOWN_SIDES = Object.freeze({ lo: "unknown", hi: "unknown" });

/**
 * 远近不是单一容差，而是两个条件同时成立才算挪了位置：电平差的绝对值达到门限（>=），且低频与电平同向、超过低频门限（>）。
 * 电平升、低频跟着升是离近了，电平降、低频跟着降是离远了；其余（只有电平变、或低频反向）都算没动。
 * 所以远近画成和别的项一样的一维标尺，横轴是电平差：中间一倍门限以内不管低频怎样都不算挪动；
 * 两侧算不算不合格取决于这一遍的低频差——低频升过门限时右侧是“近”，降过门限时左侧是“远”，
 * 否则那一侧仍合格（level-only：电平变了，低频没跟着变）。这对当前这一遍是精确的：点落在不合格区 ⇔ 判为挪了位置。
 * 低频缺测时两侧都是未知，不给判断。
 */
export function distanceSides(lowDb, lowSupportDb) {
    if (!Number.isFinite(lowDb) || !Number.isFinite(lowSupportDb)) return UNKNOWN_SIDES;
    return {
        lo: lowDb < -lowSupportDb ? "farther" : "level-only",
        hi: lowDb > lowSupportDb ? "closer" : "level-only",
    };
}

/**
 * 远近标尺上的点：position、clamp 同 scaleMark；sides 是左右两侧各是什么区；zone 是点所在的区
 * （center、level-only、closer、farther，低频缺测时点在两侧记 unknown）。zone 只用来画图与核对，结论仍以桥上的逐项状态为准。
 */
export function distanceMark(levelDb, lowDb, levelLimitDb, lowSupportDb) {
    const at = scaleMark(levelDb, levelLimitDb);
    if (!at) return null;
    const sides = distanceSides(lowDb, lowSupportDb);
    const zone = levelDb >= levelLimitDb ? sides.hi : levelDb <= -levelLimitDb ? sides.lo : "center";
    return { ...at, sides, zone };
}

function chartOf(id, result, delta, limit, measured) {
    if (id === "distance") {
        const {
            levelDeltaDb: level,
            lowDeltaDb: low,
            distanceLevelLimitDb: gate,
            distanceLowSupportDb: support,
        } = result;
        return measured
            ? { sides: distanceSides(low, support), mark: distanceMark(level, low, gate, support) }
            : { sides: UNKNOWN_SIDES, mark: null };
    }
    const mark = id === "rate" ? rateMark(delta, limit) : scaleMark(delta, limit);
    return { sides: FAIL_SIDES, mark: measured ? mark : null };
}

export function phraseResult(result, checks = PHRASE_PRESETS.speech) {
    const different = !result.stale && result.state === "different";
    const unknown = result.unknownReason === "missing-measures" ? "missing-measures" : "insufficient-points";
    const measured = ["consistent", "different"].includes(result.state) || result.unknownReason === "missing-measures";
    const rows = [...ENUM_PHRASE_CHECK_ITEM, "room"].map((id, i) => {
        const checked = checks.includes(id);
        const wireStatus = result.checkStatuses?.[i];
        // 过期（设置改了、旧读数不再算数）：选中的每一行都改写“待测试”，不再沿用旧的通过与不通过；标尺与点照旧画
        const status = !checked
            ? "unchecked"
            : result.stale
              ? "pending"
              : ENUM_PHRASE_CHECK_STATUS.slice(1).includes(wireStatus)
                ? wireStatus
                : "unknown";
        const delta = id === "pitch" ? result.f0DeltaSemitones : id === "rate" ? result.rate : result[id + "DeltaDb"];
        const limit =
            id === "pitch" ? result.f0LimitSemitones : id === "rate" ? result.rateLimitLog2 : result[id + "LimitDb"];
        // 选中的每一项都画标尺；没测出来（句子不符、点不够、这一项缺测）时只画区间不画点
        const { sides, mark } = checked ? chartOf(id, result, delta, limit, measured) : { sides: null, mark: null };
        return { id, status, delta, limit, sides, mark };
    });
    const direction = checks.includes("distance") && ACTION[result.hint];
    // 选了音高却没测到（耳语、气声、读得很轻）时，告诉用户可以把这一项关掉，免得每一遍都只看到“请再读一遍”
    const pitchUnknown =
        !result.stale && measured && rows.some((row) => row.id === "pitch" && row.status === "unknown");
    return {
        conclusion: result.stale ? "stale" : result.state === "unknown" ? unknown : result.state,
        tone: result.stale || result.tone === "none" ? "gray" : result.tone,
        actions: [...(different ? [direction || "try-again"] : []), ...(pitchUnknown ? ["pitch-unknown"] : [])],
        checked: rows.filter((row) => row.status !== "unchecked"),
        details: rows.filter((row) => row.status === "unchecked"),
    };
}

export function phraseProgress(live) {
    if (live?.phase !== "phrase-speech") return null;
    return {
        round: live.round,
        rounds: live.rounds,
        canEnd: !!live.canEnd,
    };
}

export function phraseFailure(phrase) {
    if (phrase?.status !== "invalid") return null;
    return phrase.refError && phrase.refError !== "none" ? phrase.refError : "interrupted";
}

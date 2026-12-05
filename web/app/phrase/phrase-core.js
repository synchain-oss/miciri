// SPDX-License-Identifier: GPL-3.0-or-later

import { ENUM_PHRASE_CHECK_ITEM, ENUM_PHRASE_CHECK_STATUS } from "../../shared/bridge-api.js";

export const PHRASE_PRESETS = {
    speech: ENUM_PHRASE_CHECK_ITEM.filter((id) => id !== "rate"),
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

const POINTERS = ["level", "low", "high"];
const ACTION = { closer: "closer", farther: "farther" };

// 每条标尺横跨正负两倍容差，绿区是正负一倍；出界时指针停在端点，读数仍显示实际差值。
// 这两个是标尺布局常量（百分比），不是判据阈值：中点在 50%，一倍容差占 25%（与 phrase.css 里绿区的 inset 一致）。
const SCALE_CENTER_PCT = 50;
const SCALE_PCT_PER_LIMIT = 25;
export function pointerPosition(delta, limit) {
    if (!Number.isFinite(delta) || !Number.isFinite(limit) || limit <= 0) return null;
    return Math.max(0, Math.min(100, SCALE_CENTER_PCT + SCALE_PCT_PER_LIMIT * (delta / limit)));
}

export function phraseResult(result, checks = PHRASE_PRESETS.speech) {
    const different = !result.stale && result.state === "different";
    const unknown = result.unknownReason === "missing-measures" ? "missing-measures" : "insufficient-points";
    const measured = ["consistent", "different"].includes(result.state) || result.unknownReason === "missing-measures";
    const rows = [...ENUM_PHRASE_CHECK_ITEM, "room"].map((id, i) => {
        const checked = checks.includes(id);
        const wireStatus = result.checkStatuses?.[i];
        const status = !checked
            ? "unchecked"
            : ENUM_PHRASE_CHECK_STATUS.slice(1).includes(wireStatus)
              ? wireStatus
              : "unknown";
        const delta = id === "pitch" ? result.f0DeltaSemitones : id === "rate" ? result.rate : result[id + "DeltaDb"];
        const limit =
            id === "pitch" ? result.f0LimitSemitones : id === "rate" ? result.rateLimitLog2 : result[id + "LimitDb"];
        const position = checked && measured && POINTERS.includes(id) ? pointerPosition(delta, limit) : null;
        return { id, status, delta, limit, position };
    });
    const direction = checks.includes("distance") && ACTION[result.hint];
    // 勾了音高却没测到（耳语、气声、读得很轻）时，告诉用户可以取消勾选，免得每一遍都只看到“请再读一遍”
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

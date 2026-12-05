// SPDX-License-Identifier: GPL-3.0-or-later

const POINTERS = ["level", "low", "high"];
const ACTION = { closer: "closer", farther: "farther" };
const beyond = (delta, limit) => Number.isFinite(delta) && Number.isFinite(limit) && Math.abs(delta) > limit;

// 每条标尺横跨正负两倍容差，绿区是正负一倍；出界时指针停在端点，读数仍显示实际差值。
// 这两个是标尺布局常量（百分比），不是判据阈值：中点在 50%，一倍容差占 25%（与 phrase.css 里绿区的 inset 一致）。
const SCALE_CENTER_PCT = 50;
const SCALE_PCT_PER_LIMIT = 25;
export function pointerPosition(delta, limit) {
    if (!Number.isFinite(delta) || !Number.isFinite(limit) || limit <= 0) return null;
    return Math.max(0, Math.min(100, SCALE_CENTER_PCT + SCALE_PCT_PER_LIMIT * (delta / limit)));
}

export function phraseResult(result) {
    const different = !result.stale && result.state === "different";
    const unknown = result.unknownReason === "missing-measures" ? "missing-measures" : "insufficient-points";
    const pointers = ["consistent", "different"].includes(result.state) ? POINTERS : [];
    return {
        conclusion: result.stale ? "stale" : result.state === "unknown" ? unknown : result.state,
        tone: result.stale || result.tone === "none" ? "gray" : result.tone,
        actions: different ? [ACTION[result.hint] || "try-again"] : [],
        outside: different ? ["alpha"].filter((id) => beyond(result[`${id}DeltaDb`], result[`${id}LimitDb`])) : [],
        pointers: pointers.map((id) => {
            const delta = result[`${id}DeltaDb`];
            const limit = result[`${id}LimitDb`];
            return { id, delta, position: pointerPosition(delta, limit), outside: beyond(delta, limit) };
        }),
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

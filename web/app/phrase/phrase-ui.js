// SPDX-License-Identifier: GPL-3.0-or-later

import { el } from "../../shared/dom.js";
import { integer, withUnit } from "../../shared/numfmt.js";
import { signed } from "../flow/flow-core.js";
import { phraseFailure, phraseProgress, phraseResult } from "./phrase-core.js";

export const phraseEntry = (ctx) => button(ctx.t, "entry", "phrase.title", () => ctx.go("phrase"));
export const phraseCountdown = (t, seconds) => t("phrase.silence", { n: integer(seconds) });

function button(t, part, key, click, { primary, disabled, pressed, describedby } = {}) {
    return el("button", {
        type: "button",
        class: primary ? "sc-btn sc-btn--cta sc-btn--lg" : "sc-btn",
        text: t(key),
        disabled,
        aria: { pressed, describedby },
        data: { part: `phrase-${part}`, glow: "1" },
        on: { click },
    });
}

function progressCard(t, progress, act, pending) {
    const { phase, round, rounds, seconds, canEnd } = progress;
    const n = integer(round);
    return el(
        "div",
        { class: "phr__progress", data: { part: "phrase-progress", phase, round } },
        el("span", { class: "phr__round", text: t(rounds ? "phrase.round-of" : "phrase.round", { n, total: rounds }) }),
        phase === "silence"
            ? el("span", { data: { part: "phrase-countdown" }, text: phraseCountdown(t, seconds) })
            : el("span", { text: t("phrase.speech") }),
        phase === "speech"
            ? button(t, "end", "phrase.end", () => act("endPhase"), { primary: true, disabled: pending || !canEnd })
            : null,
    );
}

function pointerLine(t, { id, delta, position, outside }) {
    const missing = position === null;
    return el(
        "div",
        { class: "phr__row", data: { missing, measure: id } },
        el("span", { text: t(`phrase.measure.${id}`) }),
        el(
            "div",
            { class: "phr__track", aria: { hidden: true } },
            missing ? null : el("i", { class: "phr__zone" }),
            missing ? null : el("i", { class: "phr__needle", style: { "--position": `${position}%` } }),
        ),
        el("span", { class: "sc-num", text: missing ? t("phrase.measure.missing") : withUnit(signed(delta), "dB") }),
        missing
            ? null
            : el("span", { class: "sr-only", text: t(outside ? "phrase.measure.outside" : "phrase.measure.inside") }),
    );
}

function readings(t, result, open) {
    const values = [
        ["phrase.measure.pitch", result.f0DeltaSemitones, (v) => t("phrase.semitones", { n: signed(v) })],
        ["phrase.measure.room", result.roomDeltaDb, (v) => withUnit(signed(v), "dB")],
        ["phrase.measure.rate", result.rate, (v) => t("phrase.rate-value", { n: integer(v * 100) })],
    ];
    return el(
        "details",
        { class: "phr__readings", data: { part: "phrase-details" }, open },
        el("summary", { text: t("phrase.details") }),
        el(
            "dl",
            {},
            values.map(([key, value, format]) =>
                el(
                    "div",
                    {},
                    el("dt", { text: t(key) }),
                    el("dd", { text: Number.isFinite(value) ? format(value) : t("phrase.measure.missing") }),
                ),
            ),
        ),
    );
}

function comparisonCard(t, result, detailsOpen) {
    const model = phraseResult(result);
    return el(
        "section",
        {
            class: "phr__result sc-glass",
            data: { part: "phrase-result", tone: model.tone, take: result.takeIndex, stale: result.stale },
        },
        el(
            "header",
            { class: "phr__result-head" },
            el("h3", { text: t(`phrase.result.${model.conclusion}`) }),
            el("span", { class: "phr__round", text: t("phrase.round", { n: integer(result.takeIndex) }) }),
        ),
        model.actions.map((action) => {
            const key =
                action === "gain" && Number.isFinite(result.gainDb)
                    ? "phrase.action.gain-db"
                    : `phrase.action.${action}`;
            return el("p", {
                text: t(
                    key,
                    key === "phrase.action.gain-db" ? { v: withUnit(signed(result.gainDb), "dB") } : undefined,
                ),
            });
        }),
        model.outside.map((id) => el("p", { text: t(`phrase.outside.${id}`) })),
        model.quietHint ? el("p", { text: t("phrase.quiet-hint") }) : null,
        model.pointers.length
            ? el(
                  "div",
                  { class: "phr__pointers" },
                  model.pointers.map((p) => pointerLine(t, p)),
              )
            : null,
        el(
            "div",
            { class: "phr__result-foot" },
            readings(t, result, detailsOpen),
            model.pointers.some((p) => p.position !== null)
                ? el("span", { class: "phr__legend", text: t("phrase.tolerance") })
                : null,
        ),
    );
}

export function renderPhrase(state, ctx) {
    const { t, phraseUi: ui } = ctx;
    const phrase = state.phrase || {};
    const result = state.results?.phrase;
    const building = !phrase.hasReference || phrase.mode === "reference" || ui.rebuild;
    const running = phrase.status === "running";
    const progress = running && !ui.stopping ? phraseProgress(state.live) : null;
    const failure = phraseFailure(phrase);
    const act = ui.command;
    const blocked = ui.pending || ui.blocked || ui.confirm;
    const retryReference = failure && !phrase.hasReference;
    const buildKey = retryReference ? "phrase.retry" : "phrase.build";
    const checkKey = ui.loop ? "phrase.loop-start" : "phrase.read-once";
    const captureReference = building;
    const startCommand = captureReference ? "startPhraseRef" : "startPhraseCheck";

    return el(
        "section",
        { class: "phr sc-glass", tabindex: "-1", aria: { labelledby: "phrase-title" }, data: { part: "phrase-page" } },
        el(
            "header",
            { class: "phr__head" },
            el("h2", { id: "phrase-title", text: t("phrase.title") }),
            button(t, "back", "phrase.back", () => ctx.go("report")),
        ),
        el("p", { class: "phr__intro", text: t(building ? "phrase.build-help" : "phrase.check-help") }),
        el("p", { class: "phr__intro", text: t("phrase.language-note") }),
        el("p", { class: "phr__sentence", data: { part: "phrase-sentence" }, text: t("phrase.sentence") }),
        el(
            "div",
            { class: "phr__controls" },
            progress ? progressCard(t, progress, act, ui.pending) : null,
            !running
                ? button(t, "start", captureReference ? buildKey : checkKey, () => act(startCommand), {
                      primary: true,
                      disabled: blocked,
                      describedby: ui.why ? "phrase-why" : null,
                  })
                : null,
            !building
                ? button(t, "loop", "phrase.loop", ui.toggleLoop, {
                      pressed: ui.loop,
                      disabled: running || ui.pending || ui.confirm,
                  })
                : null,
            phrase.mode === "compare"
                ? button(t, "stop", "phrase.stop", () => act("stopPhraseLoop"), { disabled: ui.pending || ui.stopping })
                : null,
            phrase.mode === "reference"
                ? button(t, "cancel", "common.cancel", () => act("cancelStep"), { disabled: ui.pending })
                : null,
            ui.rebuild && !running
                ? button(t, "cancel-rebuild", "common.cancel", () => ui.prepareRebuild(false), { disabled: ui.pending })
                : null,
        ),
        !running && ui.why ? el("p", { id: "phrase-why", text: t(ui.why) }) : null,
        !phrase.hasReference && !running && ui.reportHint
            ? el("p", { class: "phr__intro", data: { part: "phrase-report-hint" }, text: t("phrase.report-hint") })
            : null,
        failure ? el("p", { class: "phr__notice", role: "status", text: t(`phrase.error.${failure}`) }) : null,
        !building && !running && !failure && !result
            ? el("p", { class: "phr__notice", role: "status", data: { part: "phrase-ready" }, text: t("phrase.ready") })
            : null,
        !building && result ? comparisonCard(t, result, ui.detailsOpen) : null,
        !building
            ? el(
                  "div",
                  { class: "phr__manage" },
                  ui.confirm
                      ? el("span", { id: "phrase-delete-prompt", text: t("phrase.delete-prompt") })
                      : button(t, "rebuild", "phrase.rebuild", () => ui.prepareRebuild(true), {
                            disabled: running || ui.pending,
                        }),
                  ui.confirm
                      ? button(t, "confirm-delete", "phrase.delete", () => act("deletePhraseRef"), {
                            describedby: "phrase-delete-prompt",
                            disabled: running || ui.pending,
                        })
                      : button(t, "delete", "phrase.delete", () => ui.confirmDelete(true), {
                            disabled: running || ui.pending,
                        }),
                  ui.confirm
                      ? button(t, "cancel-delete", "common.cancel", () => ui.confirmDelete(false), {
                            disabled: ui.pending,
                        })
                      : null,
              )
            : null,
    );
}

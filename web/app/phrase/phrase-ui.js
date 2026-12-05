// SPDX-License-Identifier: GPL-3.0-or-later

import { el } from "../../shared/dom.js";
import { fixed, integer, withUnit } from "../../shared/numfmt.js";
import { signed } from "../flow/flow-core.js";
import { ENUM_PHRASE_CHECK_ITEM } from "../../shared/bridge-api.js";
import { PHRASE_PRESETS, phraseFailure, phrasePreset, phraseResult } from "./phrase-core.js";

export const phraseEntry = (ctx) => button(ctx.t, "entry", "phrase.title", () => ctx.go("phrase"));

function button(t, part, key, click, { primary, disabled, pressed, describedby, ariaDisabled } = {}) {
    return el("button", {
        type: "button",
        class: primary ? "sc-btn sc-btn--cta sc-btn--lg" : "sc-btn",
        text: t(key),
        disabled,
        aria: { pressed, describedby, disabled: ariaDisabled },
        data: { part: `phrase-${part}`, glow: "1" },
        on: { click },
    });
}

function checkControls(t, checks, command, disabled, pending) {
    const preset = phrasePreset(checks);
    return el(
        "fieldset",
        { class: "phr__checks", disabled, data: { part: "phrase-checks" } },
        el("legend", { text: t("phrase.checks.legend") }),
        el(
            "div",
            { class: "phr__presets" },
            Object.entries(PHRASE_PRESETS).map(([id, items]) =>
                button(
                    t,
                    "preset-" + id,
                    "phrase.preset." + id,
                    () => {
                        if (!pending) command("setPhraseChecks", items);
                    },
                    { pressed: preset === id, ariaDisabled: pending || undefined },
                ),
            ),
            el("span", {
                role: "status",
                data: { part: "phrase-preset-custom" },
                text: preset === "custom" ? t("phrase.preset.custom") : "",
            }),
        ),
        el(
            "div",
            { class: "phr__choices" },
            ENUM_PHRASE_CHECK_ITEM.map((id) => {
                const selected = checks.includes(id);
                const locked = pending || (selected && checks.length === 1);
                return el(
                    "label",
                    {},
                    el("input", {
                        type: "checkbox",
                        checked: selected,
                        aria: { disabled: locked || undefined },
                        data: { part: "phrase-check-" + id },
                        on: {
                            click: (event) => {
                                if (locked) event.preventDefault();
                            },
                            change: (event) =>
                                command(
                                    "setPhraseChecks",
                                    ENUM_PHRASE_CHECK_ITEM.filter((item) =>
                                        item === id ? event.target.checked : checks.includes(item),
                                    ),
                                ),
                        },
                    }),
                    t("phrase.measure." + id),
                );
            }),
        ),
    );
}

function reading(t, row, result) {
    const { id, delta } = row;
    const db = (value) => (Number.isFinite(value) ? withUnit(signed(value), "dB") : t("phrase.measure.missing"));
    if (id === "distance")
        return t("phrase.check.distance-reading", { level: db(result.levelDeltaDb), low: db(result.lowDeltaDb) });
    if (!Number.isFinite(delta)) return t("phrase.measure.missing");
    if (id === "pitch") return t("phrase.semitones", { n: signed(delta) });
    if (id === "rate") return t("phrase.rate-value", { n: integer(delta * 100) });
    return db(delta);
}

function tolerance(t, row, result) {
    const { id, limit } = row;
    const db = (value) => (Number.isFinite(value) ? withUnit(fixed(value, 1), "dB") : t("phrase.measure.missing"));
    if (id === "distance")
        return t("phrase.check.limit", {
            n: t("phrase.check.distance-reading", {
                level: db(result.distanceLevelLimitDb),
                low: db(result.distanceLowSupportDb),
            }),
        });
    if (!Number.isFinite(limit)) return null;
    if (id === "rate")
        return t("phrase.check.rate-limit", { min: integer(100 * 2 ** -limit), max: integer(100 * 2 ** limit) });
    const value = id === "pitch" ? t("phrase.semitones", { n: fixed(limit, 1) }) : db(limit);
    return t("phrase.check.limit", { n: "±" + value });
}

function checkLine(t, row, result) {
    const { id, status, position } = row;
    const limit = tolerance(t, row, result);
    return el(
        "div",
        { class: "phr__row", data: { measure: id, status } },
        el("span", { text: t("phrase.measure." + id) }),
        el("strong", { text: t("phrase.check." + status) }),
        el(
            "span",
            { class: "phr__reading" },
            position === null
                ? null
                : el(
                      "span",
                      { class: "phr__track", aria: { hidden: true } },
                      el("i", { class: "phr__zone" }),
                      el("i", { class: "phr__needle", style: { "--position": position + "%" } }),
                  ),
            el("span", { text: reading(t, row, result) }),
            limit ? el("small", { text: limit }) : null,
        ),
    );
}

function readings(t, rows, result, open) {
    return el(
        "details",
        { class: "phr__readings", data: { part: "phrase-details" }, open },
        el("summary", { text: t("phrase.details") }),
        el(
            "dl",
            {},
            rows.map((row) =>
                el(
                    "div",
                    { data: { measure: row.id } },
                    el("dt", { text: t("phrase.measure." + row.id) }),
                    el("dd", { text: reading(t, row, result) }),
                ),
            ),
        ),
    );
}

function comparisonCard(t, result, checks, detailsOpen) {
    const model = phraseResult(result, checks);
    return el(
        "section",
        {
            class: "phr__result sc-glass",
            data: { part: "phrase-result", tone: model.tone, take: result.takeIndex, stale: result.stale },
        },
        el(
            "header",
            { class: "phr__result-head" },
            el("h3", { text: t("phrase.result." + model.conclusion) }),
            el("span", { class: "phr__round", text: t("phrase.round", { n: integer(result.takeIndex) }) }),
        ),
        model.actions.map((action) => el("p", { text: t("phrase.action." + action) })),
        el(
            "div",
            { class: "phr__check-results" },
            model.checked.map((row) => checkLine(t, row, result)),
        ),
        el(
            "div",
            { class: "phr__result-foot" },
            readings(t, model.details, result, detailsOpen),
            model.checked.some((row) => row.position !== null)
                ? el("span", { class: "phr__legend", text: t("phrase.tolerance") })
                : null,
        ),
    );
}

export function renderPhrase(state, ctx) {
    const { t, phraseUi: ui } = ctx;
    const phrase = state.phrase || {};
    const result = state.results?.phrase;
    const checks = phrase.checks || PHRASE_PRESETS.speech;
    const building = !phrase.hasReference || phrase.mode === "reference" || ui.rebuild;
    const running = phrase.status === "running";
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
            ui.rebuild && !running
                ? button(t, "cancel-rebuild", "common.cancel", () => ui.prepareRebuild(false), { disabled: ui.pending })
                : null,
        ),
        !running && ui.why ? el("p", { id: "phrase-why", text: t(ui.why) }) : null,
        !phrase.hasReference && !running && ui.reportHint
            ? el("p", { class: "phr__intro", data: { part: "phrase-report-hint" }, text: t("phrase.report-hint") })
            : null,
        checkControls(t, checks, act, running || ui.recording, ui.pending),
        failure ? el("p", { class: "phr__notice", role: "status", text: t(`phrase.error.${failure}`) }) : null,
        !building && !running && !failure && !result
            ? el("p", { class: "phr__notice", role: "status", data: { part: "phrase-ready" }, text: t("phrase.ready") })
            : null,
        !building && result ? comparisonCard(t, result, checks, ui.detailsOpen) : null,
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

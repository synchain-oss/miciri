// SPDX-License-Identifier: GPL-3.0-or-later

import { el, svg, num } from "../../shared/dom.js";
import { fixed, integer, withUnit } from "../../shared/numfmt.js";
import { signed } from "../flow/flow-core.js";
import { ENUM_PHRASE_CHECK_ITEM } from "../../shared/bridge-api.js";
import { PHRASE_PRESETS, phraseFailure, phrasePreset, phraseResult } from "./phrase-core.js";

export const phraseEntry = (ctx) => button(ctx.t, "entry", "phrase.title", () => ctx.go("phrase"));

/**
 * 页面上的普通按钮。disabled 是真正不能用（录音中、确认框里、没有信号），原生禁用、样子变淡。
 * inert 是命令在路上：只挂 aria-disabled、点了不发命令，样子不变。命令往返只有几十毫秒，
 * 用原生禁用的话每次点评估项开关，这些按钮都会变淡又恢复，看上去闪一下；评估项开关本身也是这样处理的。
 */
function button(t, part, key, click, { cap, icon, disabled, inert = false, describedby } = {}) {
    return el(
        "button",
        {
            type: "button",
            class:
                part === "start"
                    ? "sc-btn sc-btn--cta sc-btn--lg phr-go"
                    : part === "loop"
                      ? "sc-btn phr-loop"
                      : "sc-btn",
            disabled,
            // 两行主按钮只读第一行作名称，遍数说明和禁用原因一起作描述。
            aria: {
                labelledby: cap ? "phrase-start-label" : null,
                describedby: cap ? ["phrase-start-cap", describedby].filter(Boolean).join(" ") : describedby,
                disabled: inert && !disabled ? "true" : undefined,
            },
            data: { part: `phrase-${part}`, glow: "1" },
            on: {
                click: () => {
                    if (!inert) click();
                },
            },
        },
        icon,
        cap
            ? el(
                  "span",
                  { class: "phr-go__txt" },
                  el("span", { id: "phrase-start-label", class: "phr-go__label", text: t(key) }),
                  el("span", { id: "phrase-start-cap", class: "phr-go__cap", text: t(cap) }),
              )
            : t(key),
    );
}

function actionIcon(d) {
    return svg("svg", { viewBox: "0 0 16 16", aria: { hidden: "true" } }, svg("path", { d }));
}

// 小锁：最后一项亮着却点不灭时，代替指示灯告诉用户“这一项锁住了”，不只靠鼠标形状
function lockIcon() {
    return svg(
        "svg",
        { class: "phr__lock", viewBox: "0 0 10 12", aria: { hidden: "true" } },
        svg("rect", { x: "1.5", y: "5.2", width: "7", height: "5.6", rx: "1.3" }),
        svg("path", { d: "M3.1 5.2V3.7a1.9 1.9 0 0 1 3.8 0v1.5" }),
    );
}

/**
 * 可点亮的玻璃开关：评估项与预设分段钮共用。亮灭只由 aria-pressed 表达，样式也只认它，读屏和画面是同一个真源。
 * locked（最后一项）与 inert（命令在路上）都挂 aria-disabled、点了不发命令；只有 locked 换成小锁，
 * 免得每次改选项时所有按钮闪一下锁。fieldset 整体 disabled（录音中）时按钮是原生禁用，不走这里。
 */
function toggle(t, part, key, click, { on, locked = false, inert = false, cls, lamp = false }) {
    return el(
        "button",
        {
            type: "button",
            class: cls,
            aria: { pressed: on ? "true" : "false", disabled: locked || inert ? "true" : undefined },
            data: { part: `phrase-${part}`, glow: "1", locked },
            on: {
                click: () => {
                    if (!locked && !inert) click();
                },
            },
        },
        lamp ? (locked ? lockIcon() : el("i", { class: "phr__lamp", aria: { hidden: "true" } })) : null,
        el("span", { text: t(key) }),
    );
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
            el(
                "div",
                { class: "phr__seg" },
                Object.entries(PHRASE_PRESETS).map(([id, items]) =>
                    toggle(t, "preset-" + id, "phrase.preset." + id, () => command("setPhraseChecks", items), {
                        on: preset === id,
                        inert: pending,
                        cls: "phr__seg-btn",
                    }),
                ),
            ),
            // 只读的状态标记：当前选择不等于任何预设时出现；不是自定义时没有子节点，:empty 让它不占位
            el(
                "span",
                { class: "phr__custom", role: "status", data: { part: "phrase-preset-custom" } },
                preset === "custom"
                    ? [el("i", { class: "phr__custom-dot", aria: { hidden: "true" } }), t("phrase.preset.custom")]
                    : null,
            ),
        ),
        el(
            "div",
            { class: "phr__toggles" },
            ENUM_PHRASE_CHECK_ITEM.map((id) => {
                const on = checks.includes(id);
                return toggle(
                    t,
                    "check-" + id,
                    "phrase.measure." + id,
                    () =>
                        command(
                            "setPhraseChecks",
                            ENUM_PHRASE_CHECK_ITEM.filter((item) => (item === id ? !on : checks.includes(item))),
                        ),
                    { on, locked: on && checks.length === 1, inert: pending, cls: "phr__toggle", lamp: true },
                );
            }),
        ),
    );
}

const dbOr = (t, value) => (Number.isFinite(value) ? withUnit(signed(value), "dB") : t("phrase.measure.missing"));

function reading(t, row, result) {
    const { id, delta } = row;
    if (id === "distance")
        return t(
            "phrase.check.distance-reading",
            {
                level: dbOr(t, result.levelDeltaDb),
                low: dbOr(t, result.lowDeltaDb),
            },
            "nodes",
        );
    if (!Number.isFinite(delta)) return t("phrase.measure.missing");
    if (id === "pitch") return t("phrase.semitones", { n: signed(delta) }, "nodes");
    if (id === "rate") return t("phrase.rate-value", { n: integer(delta * 100) }, "nodes");
    return [num(dbOr(t, delta))];
}

// 合格区间的文字（浮层里用）：对称项写成 −容差 … +容差；语速按 log2 容差换回百分比，两端不对称
// （例如 log2 容差 0.25 时是 84% … 119%）。远近不是单一容差，另由 distanceTip 给两条门限。
function tolerance(t, row) {
    const { id, limit } = row;
    if (!Number.isFinite(limit)) return null;
    if (id === "rate")
        return t("phrase.rate-value", {
            n: t("phrase.tip.span", { min: integer(100 * 2 ** -limit), max: integer(100 * 2 ** limit) }),
        });
    const span = t("phrase.tip.span", { min: signed(-limit), max: signed(limit) });
    return id === "pitch" ? t("phrase.semitones", { n: span }) : withUnit(span, "dB");
}

// 远近的两条读数与各自的门限，加一句判定规则：只给数不给规则，用户看不懂为什么音量差了 5 dB 还算“没动”。
// 规则只写一行：浮层要能放在第一行上方或下方而不盖住上面那排开关
function distanceTip(t, result) {
    const gate = (value) =>
        Number.isFinite(value) ? t("phrase.tip.threshold", { n: withUnit(fixed(value, 1), "dB") }, "nodes") : null;
    return {
        pairs: [
            [t("phrase.axis.level", { n: dbOr(t, result.levelDeltaDb) }, "nodes"), gate(result.distanceLevelLimitDb)],
            [t("phrase.axis.low", { n: dbOr(t, result.lowDeltaDb) }, "nodes"), gate(result.distanceLowSupportDb)],
        ],
        note: t("phrase.tip.distance-rule"),
        lead: "value",
    };
}

// 浮层：平时透明但留在无障碍树里（读屏的浏览模式照样读得到），悬停或键盘聚焦到这一行时显出来。
// 深色底挂 dk，与电平表的悬停提示同一套配方，小字字重按深色面处理。
function tip(t, row, result, id) {
    const range = tolerance(t, row);
    const body =
        row.id === "distance"
            ? distanceTip(t, result)
            : {
                  pairs: [
                      [t("phrase.tip.actual"), reading(t, row, result)],
                      range ? [t("phrase.tip.range"), [num(range)]] : null,
                  ].filter(Boolean),
                  note: null,
                  lead: "label",
              };
    return el(
        "div",
        { id, class: "phr__tip dk", role: "tooltip", data: { lead: body.lead } },
        el(
            "div",
            { class: "phr__tip-grid" },
            body.pairs.map(([a, b]) => [el("span", { text: a }), b ? el("span", { text: b }) : el("span")]),
        ),
        body.note ? el("p", { class: "phr__tip-note", text: body.note }) : null,
    );
}

// 标尺：左侧区 · 中间合格区 · 右侧区。中点是 0，绿区是 ±1 倍容差，两端是 ±2 倍；出界时点停在端点，
// 由 data-clamp 画出往外的小箭头。两侧区的种类来自 phrase-core：普通项两侧都不合格；远近的两侧看这一遍的低频，
// 不合格的一侧只靠颜色表达（往哪边挪由结果卡顶上的提示说），低频没跟着变的一侧仍合格（画得比中间浅），低频缺测时两侧是未知
function track(row) {
    const { sides, mark } = row;
    const side = (at) => el("i", { class: "phr__side", data: { at, side: sides[at] } });
    return el(
        "span",
        { class: "phr__chart phr__track", aria: { hidden: "true" }, data: { zone: mark?.zone } },
        side("lo"),
        el("i", { class: "phr__zone" }),
        side("hi"),
        mark
            ? el("i", { class: "phr__dot", data: { clamp: mark.clamp }, style: { "--x": `${mark.position}%` } })
            : null,
    );
}

function value(t, row, result, id) {
    if (row.id !== "distance") return el("span", { id, class: "phr__value", text: reading(t, row, result) });
    return el(
        "span",
        { id, class: "phr__value phr__value--pair" },
        el("span", { text: t("phrase.axis.level", { n: dbOr(t, result.levelDeltaDb) }, "nodes") }),
        el("span", { text: t("phrase.axis.low", { n: dbOr(t, result.lowDeltaDb) }, "nodes") }),
    );
}

// 一行：项目名 · 结果 · 图 · 实际值；合格区间收进浮层。行可聚焦（键盘也能看浮层），
// 读屏的名字是这一行的四样常显内容，描述指向浮层。
function checkLine(t, row, result) {
    const { id, status } = row;
    const ref = (k) => `phrase-${id}-${k}`;
    return el(
        "div",
        {
            class: "phr__row",
            role: "group",
            tabindex: "0",
            aria: { labelledby: [ref("name"), ref("status"), ref("value")].join(" "), describedby: ref("tip") },
            data: { part: "phrase-row-" + id, measure: id, status },
            // 浮层可以用 Esc 收起而不必挪开焦点或鼠标；焦点离开或鼠标移出后恢复
            on: {
                keydown: (e) => {
                    if (e.key === "Escape") e.currentTarget.dataset.tipHidden = "1";
                },
                blur: (e) => delete e.currentTarget.dataset.tipHidden,
                mouseleave: (e) => delete e.currentTarget.dataset.tipHidden,
            },
        },
        el("span", { id: ref("name"), class: "phr__name", text: t("phrase.measure." + id) }),
        el("strong", { id: ref("status"), class: "phr__status", text: t("phrase.check." + status) }),
        track(row),
        value(t, row, result, ref("value")),
        tip(t, row, result, ref("tip")),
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
            el("span", { class: "phr__round", text: t("phrase.round", { n: integer(result.takeIndex) }, "nodes") }),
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
            legends(t, model.checked),
        ),
    );
}

// 图例：有图就说明绿区；远近条上出现浅绿斜纹（音量过了门限、低频没跟着变，仍合格）时再说明斜纹，免得被读成“快出界了”。
function legends(t, rows) {
    const items = [];
    if (rows.some((row) => row.sides)) items.push(el("span", { class: "phr__legend", text: t("phrase.tolerance") }));
    if (rows.some((row) => row.id === "distance" && [row.sides?.lo, row.sides?.hi].includes("level-only")))
        items.push(
            el("span", {
                class: "phr__legend phr__legend--level-only",
                data: { part: "phrase-legend-level-only" },
                text: t("phrase.legend.level-only"),
            }),
        );
    return items.length ? el("span", { class: "phr__legends" }, items) : null;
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
    // 命令在路上（ui.pending）不算“不能用”：按钮照旧可见可点，只是点了不发命令（见 button 的 inert）
    const blocked = ui.blocked || ui.confirm;
    const inert = ui.pending;
    const retryReference = failure && !phrase.hasReference;
    const buildKey = retryReference ? "phrase.retry" : "phrase.build";
    const checkKey = result ? "phrase.check-again" : "phrase.read-once";
    const startCommand = building ? "startPhraseRef" : "startPhraseCheck";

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
        // 静态说明随整页重建，挂 status 会反复播报。动态结果由外壳的常驻公告区播报。
        !building && !running && !failure && !result
            ? el(
                  "p",
                  { class: "phr-status", data: { part: "phrase-ready" } },
                  actionIcon("M2 8l4 4 8-8"),
                  t("phrase.ready"),
              )
            : null,
        el(
            "div",
            { class: "phr__controls" },
            !running
                ? button(t, "start", building ? buildKey : checkKey, () => act(startCommand), {
                      cap: building ? "phrase.build.cap" : "phrase.check.cap",
                      disabled: blocked,
                      inert,
                      describedby: ui.why ? "phrase-why" : null,
                  })
                : null,
            !building
                ? button(t, "loop", "phrase.loop", () => act("startPhraseCheck", { continuous: true }), {
                      icon: actionIcon("M3 2v3h3M3 5a5.5 5.5 0 0 1 10 1M13 14v-3h-3m3 0a5.5 5.5 0 0 1-10-1"),
                      disabled: running || blocked,
                      describedby: !running && ui.why ? "phrase-why" : null,
                      inert,
                  })
                : null,
            ui.rebuild && !running
                ? button(t, "cancel-rebuild", "common.cancel", () => ui.prepareRebuild(false), { inert })
                : null,
            !building
                ? el(
                      "div",
                      { class: "phr__manage" },
                      ui.confirm
                          ? el("span", { id: "phrase-delete-prompt", text: t("phrase.delete-prompt") })
                          : button(t, "rebuild", "phrase.rebuild", () => ui.prepareRebuild(true), {
                                disabled: running,
                                inert,
                            }),
                      ui.confirm
                          ? button(t, "confirm-delete", "phrase.delete", () => act("deletePhraseRef"), {
                                describedby: "phrase-delete-prompt",
                                disabled: running,
                                inert,
                            })
                          : button(t, "delete", "phrase.delete", () => ui.confirmDelete(true), {
                                disabled: running,
                                inert,
                            }),
                      ui.confirm
                          ? button(t, "cancel-delete", "common.cancel", () => ui.confirmDelete(false), { inert })
                          : null,
                  )
                : null,
        ),
        !running && ui.why ? el("p", { id: "phrase-why", text: t(ui.why) }) : null,
        !phrase.hasReference && !running && ui.reportHint
            ? el("p", { class: "phr__intro", data: { part: "phrase-report-hint" }, text: t("phrase.report-hint") })
            : null,
        checkControls(t, checks, act, running || ui.recording, inert),
        failure ? el("p", { class: "phr__notice", role: "status", text: t(`phrase.error.${failure}`) }) : null,
        !building && result ? comparisonCard(t, result, checks, ui.detailsOpen) : null,
    );
}

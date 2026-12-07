// SPDX-License-Identifier: GPL-3.0-or-later
//
// 报告页的组件：工程里存的上次结果那一行、最该改的一件事、距离卡（前后对比）、九张结果卡加一个“做了改动？”格。
// 只把 report-core 算出的数据画成 DOM；不读桥，动作经 ctx 回调交给 flow-main。全程只用 DOM API，文字走词条。
//
// ctx：{ t, go(view), openPrep(step), retestSteps(steps), retestItem(retest), reportChange(kind), copy(text), openDetail(cardId) }

import { el } from "../../shared/dom.js";
import { phraseEntry } from "../phrase/phrase-ui.js";
import { ctaBtn, ghostBtn, recDistLine, resultCard } from "../flow/flow-ui.js";
import { STEP_KEY } from "../flow/flow-core.js";
import { ic } from "../flow/icons.js";
import { lowCutFrequency } from "../flow/voice-spectrum.js";
import {
    CHANGE_KINDS,
    bandwidthNotice,
    cardRetest,
    cardsOf,
    copyParts,
    directionSlot,
    distanceModel,
    fixModel,
    restoredModel,
} from "./report-core.js";

const TONE_ICON = { red: "alert", amber: "info", green: "circle-check", gray: "stale" };

/** 词条变量里的步骤列表（steps）换成当前语言的步骤名。 */
function say(t, a) {
    if (!a.vars) return t(a.key);
    // steps 是步骤名的列表；{word} 是另一个词条（比如卡片的名字）
    const vars = Object.fromEntries(
        Object.entries(a.vars).map(([k, v]) =>
            k === "steps" && Array.isArray(v)
                ? [k, v.map((id) => t(`report.sn.${STEP_KEY[id]}`)).join(t("flow.list.sep"))]
                : [k, v && typeof v === "object" && "word" in v ? t(v.word) : v],
        ),
    );
    return t(a.key, vars);
}

/** 一句话结果：各卡的数字加最该改的那句。 */
export function copyText(state, t) {
    const c = copyParts(state);
    const body = c.parts.map((p) => t(p.key, { v: p.v })).join(t("report.cp.sep"));
    const line = t("report.cp.head") + body;
    const text = c.fix
        ? t("report.cp.join", { body: line, fix: t(c.ok ? "report.cp.ok" : "report.cp.fix", { t: say(t, c.fix) }) })
        : line;
    // 这一行是要贴进论坛、工单、聊天和命令行的：窄不换行空格在一些字体和终端里显示成方块，也搜不到带它的串，
    // 所以复制出去的文字里的不换行空格一律换成普通空格（界面里照常显示）
    return text.replace(/[\u00a0\u202f]/g, " ");
}

function runCta(c, state, ctx) {
    if (c.kind === "retest") return ctx.retestSteps(c.steps);
    if (c.kind === "copy") return ctx.copy(copyText(state, ctx.t));
    return c.prep ? ctx.openPrep(c.to) : ctx.go(c.to);
}

function fixCard(m, state, ctx) {
    const { t } = ctx;
    const acts = m.acts.map((a, i) =>
        el(
            "li",
            { data: a.dir ? { dirhint: "act" } : null },
            el("span", { class: "pn__n sc-num", text: String(i + 1) }),
            el("span", { text: say(t, a) }),
        ),
    );
    return el(
        "section",
        { class: "fix", aria: { label: t(m.eyebrow) }, data: { part: "fix", tone: m.tone } },
        el(
            "div",
            { class: "fix__eb" },
            ic(TONE_ICON[m.tone], 16),
            el("span", { class: "sc-eyebrow", text: t(m.eyebrow) }),
        ),
        el("h2", { class: "fix__head", role: "status", aria: { live: "polite" }, text: say(t, m.head) }),
        el(
            "div",
            { class: "fix__row" },
            el("ol", { class: "fix__acts" }, acts),
            el(
                "div",
                { class: "fix__btns" },
                ctaBtn(ctx, m.cta.key, () => runCta(m.cta, state, ctx)),
                m.sec ? ghostBtn(ctx, m.sec.key, () => runCta(m.sec, state, ctx), "dir") : null,
            ),
            // “下一步：录音”不跟主按钮叠成一摞：主按钮留在原位，它放在内容区的右下角，与左边最后一条建议同一水平（卡里有空余时落到卡底）
            el(
                "div",
                { class: "fix__next" },
                ghostBtn(ctx, "flow.btn.next.phrase", () => ctx.go("phrase"), "arrow-r", null, "report-phrase"),
            ),
        ),
    );
}

/** 前后对比的一项读数：更近、更远、没有明显变化，没比的写原因；比得出来时带上“现在减上次”的 dB。 */
function signChip(ctx, c, compared) {
    const { t } = ctx;
    const on = c.sign === "closer" || c.sign === "farther";
    return el(
        "div",
        { class: "ev", role: "listitem", data: { has: on ? "1" : "0", k: c.key, sign: c.sign } },
        el(
            "span",
            { class: "ev__k" },
            el("i", { class: "sc-dot" }),
            el("span", { text: t(c.label || `report.ev.${c.key}`) }),
        ),
        compared || c.sign !== "not-compared"
            ? el("b", { class: "ev__sign", text: t(`report.sign.${c.sign}`) })
            : // 没有可比的前后：屏幕上是与语言无关的占位“—”，读屏软件读到的是“无法比较”
              el(
                  "b",
                  { class: "ev__sign" },
                  el("span", { text: "—", aria: { hidden: "true" } }),
                  el("span", { class: "sr-only", text: t("report.sign.not-compared") }),
              ),
        c.delta ? el("i", { class: "ev__d sc-num", text: t("report.sign.db", { v: c.delta }) }) : null,
    );
}

/**
 * 距离卡：第一次只有“可能离远了”的弱提示；重测位置之后，一句话读法、一条示意的前后标尺（虚线是上次的位置，
 * 实线是现在，只示意方向，不是距离）、三项读数各自的变化，最后是推荐距离。
 */
function distanceCard(m, ctx) {
    const { t } = ctx;
    return el(
        "div",
        {
            class: "dist sc-glass",
            role: "group",
            aria: { label: t(m.compared ? "report.dist.aria" : "report.dist.t") },
            data: { part: "distance", st: m.st, kind: m.kind, tone: m.hint ? "amber" : "gray" },
        },
        el(
            "div",
            { class: "dist__eb" },
            el("span", { class: "sc-eyebrow", text: t("report.dist.t") }),
            m.hint
                ? el(
                      "span",
                      { class: "sc-pill", data: { tone: "amber", part: "hint" } },
                      el("i", { class: "sc-dot" }),
                      el("span", { text: t("report.dist.hint") }),
                  )
                : null,
            m.st === "stale" || m.st === "low"
                ? el("span", { class: "rc__stale", text: t(m.st === "stale" ? "flow.cf.stale" : "flow.cf.retry") })
                : null,
        ),
        el(
            "div",
            { class: "dist__summary" },
            m.compared || m.explained || m.st === "none" || m.hint
                ? el("p", {
                      class: "dist__read",
                      data: { part: "read" },
                      text: m.hint ? t("report.dist.hint-read") : say(t, m.read),
                  })
                : null,
            m.compared || m.explained
                ? null
                : el("p", {
                      class: "dist__compare-hint",
                      data: { part: "compare-hint" },
                      text: t("report.dist.compare-hint"),
                  }),
        ),
        el(
            "div",
            { class: "dist__cmp", data: { part: "compare" } },
            el(
                "div",
                { class: "dist__ax" },
                el("span", { text: t("report.dist.near") }),
                m.compared ? el("span", { text: t("report.dist.legend") }) : null,
                el("span", { text: t("report.dist.far") }),
            ),
            el(
                "div",
                { class: "dist__track", data: { decor: "1" } },
                m.ghost !== null ? el("i", { class: "dist__ghost", style: { "--p": String(m.ghost) } }) : null,
                m.pos !== null ? el("i", { class: "dist__mk", style: { "--p": String(m.pos) } }) : null,
            ),
        ),
        el(
            "div",
            { class: "dist__list", role: "list" },
            m.signs.map((c) => signChip(ctx, c, m.compared)),
        ),
        recDistLine(m.rec, ctx),
    );
}

function changeCell(ctx, state) {
    const { t } = ctx;
    const label = { gain: "report.chg.gain", position: "report.chg.pos", room: "report.chg.room" };
    return el(
        "div",
        { class: "chg sc-glass", data: { part: "changes" } },
        el("span", { class: "sc-eyebrow", text: t("report.acts") }),
        CHANGE_KINDS.map((k) => ghostBtn(ctx, label[k], () => ctx.reportChange(k))),
        ghostBtn(ctx, "report.copy", () => ctx.copy(copyText(state, t)), "copy"),
        state.phrase?.hasReference ? phraseEntry(ctx) : null,
    );
}

/**
 * 卡右上角的重测：只有图标（卡里没有放一行文字按钮的地方，英文的 D/R 卡与要再测的卡尤其挤），名字写在 aria-label 与 title 里：
 * 重测的是哪一步、为的是哪张卡。和“查看详情”按钮是兄弟节点，叠在它上面，不占卡里的行；卡名那一行右端要给它留出位置
 * （英文 D/R 的卡名因此用短的写法）。
 */
function retestIcon(card, r, ctx) {
    const { t } = ctx;
    const label = t("report.retest.card", { action: t(r.key), name: t(`flow.card.${card.id}`) });
    return el(
        "button",
        {
            type: "button",
            class: "rc-slot__retest",
            title: label,
            aria: { label },
            data: { glow: "1", part: "card-retest", card: card.id, step: r.step },
            on: { click: () => ctx.retestItem(r) },
        },
        ic("retry", 14),
    );
}

/**
 * 一张卡加它的“查看详情”按钮：按钮是卡的兄弟节点，铺满整张卡，叠在卡上；方向卡的小按钮和卡角的重测图标再叠在它上面。
 * 有结果的卡才有重测图标（没测过的卡点开详情是“去测”）。
 */
function cardSlot(card, extra, ctx, state) {
    const { t } = ctx;
    const face = resultCard(card, false, true, ctx);
    const nums = extra && face.querySelector(".rc__nums");
    nums?.replaceWith(extra);
    const retest = cardRetest(card.id, state);
    // 首次测量：写在可信度的上面，和“上次 → 现在”同一个位置、同一个样式
    if (card.first) {
        const note = el("div", { class: "rc__prev", data: { part: "first" }, text: t("report.first") });
        const conf = face.querySelector(".rc__conf");
        if (conf) conf.before(note);
        else face.append(note);
    }
    return el(
        "div",
        { class: "rc-slot", data: { dirhint: extra ? "card" : null } },
        face,
        el("button", {
            type: "button",
            class: "rc-slot__open",
            aria: { label: t("detail.open", { name: t(`flow.card.${card.id}`) }) },
            data: { part: "card-open", card: card.id },
            on: { click: () => ctx.openDetail(card.id) },
        }),
        nums ? null : extra,
        retest ? retestIcon(card, retest, ctx) : null,
    );
}

/** 方向未测时，按钮占读数的位置。测过以后由卡角的重测图标负责。 */
function dirGo(state, ctx) {
    const sec = state.steps && state.steps.direction ? Math.round(state.steps.direction.durationSec || 0) : 0;
    return el(
        "button",
        {
            type: "button",
            class: "sc-btn rc-slot__go",
            data: { glow: "1", part: "dir-go" },
            on: { click: () => ctx.openPrep("direction") },
        },
        el("span", { text: ctx.t(sec > 0 ? "report.dir.card" : "report.dir.go", { n: sec }) }),
    );
}

/** 结果是工程里存的上次结果时的页顶一行：测于何时（或哪几天）；之后动过什么，点“做了改动？”里对应的按钮再重测。 */
function restoredLine(m, ctx) {
    const text = m.from
        ? ctx.t("report.restored.range", { from: m.from, to: m.to })
        : m.when
          ? ctx.t("report.restored", { when: m.when })
          : ctx.t("report.restored.undated");
    return el("p", { class: "rp__restored", data: { part: "restored" } }, ic("stale", 14), el("span", { text }));
}

/** 整页报告。返回根节点（tabindex -1，翻页后把焦点交给它）。 */
export function renderReport(state, ctx) {
    const cards = cardsOf(state);
    const fix = fixModel(state);
    const slot = directionSlot(state, fix);
    const restored = restoredModel(state);
    const bandwidth = bandwidthNotice(state);
    return el(
        "div",
        {
            class: "rp",
            tabindex: "-1",
            role: "region",
            aria: { label: ctx.t("report.aria") },
            data: {
                part: "report-page",
                step: "report",
                restored: restored ? "1" : null,
                "low-cut": lowCutFrequency(state.results?.bandwidth) !== null ? "1" : null,
            },
        },
        restored ? restoredLine(restored, ctx) : null,
        bandwidth.length
            ? el(
                  "div",
                  { class: "rp__bandwidth", data: { part: "bandwidth-notice", tone: "amber" } },
                  ic("alert", 14),
                  el("span", { text: bandwidth.map(({ key, vars }) => ctx.t(key, vars)).join("\n") }),
                  el("button", {
                      type: "button",
                      class: "sc-btn sc-btn--text",
                      data: { part: "bandwidth-reread", glow: "1" },
                      text: ctx.t("flow.bw.reread"),
                      on: { click: () => ctx.go("connect") },
                  }),
              )
            : null,
        el("div", { class: "rp__top" }, fixCard(fix, state, ctx), distanceCard(distanceModel(state), ctx)),
        el(
            "div",
            { class: "rp__grid", data: { n: String(cards.length) } },
            cards.map((c) => cardSlot(c, c.id === "dir" && slot ? dirGo(state, ctx) : null, ctx, state)),
            changeCell(ctx, state),
        ),
    );
}

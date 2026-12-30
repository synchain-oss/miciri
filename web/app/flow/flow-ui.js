// SPDX-License-Identifier: GPL-3.0-or-later
//
// 流程页的组件：步骤条、叠卡（上下各露出一张摘要卡）、接通页、准备页、结果页，以及结果卡、区间条、拍手槽位、方向雷达。
// 只把 flow-core 算出的数据模型画成 DOM；不读快照、不碰桥，动作经 ctx 回调交给 flow-main。
// 全程只用 DOM API，文字走词条或 textContent。
//
// ctx：{ t, go(view), start(step), retest(step), recheck(), dismiss(), animate,
//   hold(step)（从报告发起的重测停在这一步的结果页时给 { next }，否则 null）, continueRetest()（点“继续”）,
//   openPrep(step, then)（直接打开某一步的准备页，不算重测；从报告发起的重测停在 then 时，做完 step 再回来做 then）,
//   intro(step)（这一步要不要先过“可选”的提示卡）, gate(step)（这一步要不要先过增益警告页：原因，或 null）, fixGain(step)（警告页的“去调增益”）,
//   ackGain(to)（“仍要继续”：记下已知悉，三步一起解锁；给了 to 就接着去那一页） }

import { clauseBreaks, el, svg, unitGap } from "../../shared/dom.js";
import { kHz, withUnit } from "../../shared/numfmt.js";
import { fmtDb, rateText } from "../meter/meter-core.js";
import {
    bannersFor,
    cardMode,
    connectModel,
    DIR_NAMES,
    GAIN_LOCKED_STEPS,
    gainViz,
    gateTitle,
    gateTone,
    holdCtas,
    neighbour,
    peekSegments,
    PHRASE,
    prepModel,
    REPORT,
    resultCards,
    resultModel,
    STEP_KEY,
    STEPS,
    stepState,
    truePeak,
    visibleSteps,
    voiceBandwidthMessage,
    lowCutMessage,
    bandwidthTone,
    shortBandwidthMessage,
} from "./flow-core.js";
import { ic, STATE_ICON } from "./icons.js";
import { phraseEntry } from "../phrase/phrase-ui.js";
import { hasVoiceSpectrum, voiceSpectrumBlock } from "./voice-spectrum.js";

/** 词条变量里 { word: 键 } 的值先翻译成当前语言的词，{ words: [键, …] } 翻译后连成一串，再交给 t。 */
const word = (t, v) =>
    !v || typeof v !== "object"
        ? v
        : "word" in v
          ? t(v.word)
          : "words" in v
            ? v.words.map((key) => t(key)).join(t("flow.list.sep"))
            : v;
export const tv = (t, vars) => vars && Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, word(t, v)]));
const tt = (t, key, vars) => t(key, tv(t, vars), "nodes");

/** 原生 append 会把 null 写成文字“null”：这里统一滤掉空值。 */
const add = (parent, ...kids) =>
    parent.append(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));

const stepName = (t, id) => t(`flow.step.${STEP_KEY[id]}`);

/**
 * 增益警告的正文：里面提到的步骤名（底噪、房混、距离）不拆成两行。中文哪两个字之间都能折行，“房 / 混测试”读着费劲。
 * 只把这几个词包进不折行的 span，文字一个不变。英文、法文句子里写的是小写，和步骤名对不上，照常折行。
 */
const wholeNames = (t, text) => {
    const names = GAIN_LOCKED_STEPS.map((id) => stepName(t, id));
    return text
        .split(new RegExp(`(${names.join("|")})`))
        .map((s) => (names.includes(s) ? el("span", { class: "nobr", text: s }) : s))
        .filter((s) => s !== "");
};

// ---------------------------------------------------------------------------------------------------------------------
// 步骤条

/** 还没有有效结果的几种状态：锁着的步骤只在这时画小锁，已经测好的步骤照常写“完成”。 */
const NO_RESULT = ["todo", "stale", "fail"];

/**
 * 页眉中间的步骤条。当前页覆盖成 current；耳机麦时没有方向步。报告后面挂“录音”（参考句对照）。
 * 增益没过关、用户还没按过“仍要继续”时，后面三步里还没有有效结果的加一个小锁；仍然可以点，点了看到的是警告页。
 */
export function renderSteps(host, state, view, ctx) {
    const { t } = ctx;
    const ids = [...visibleSteps(state), REPORT, PHRASE];
    const items = ids.map((id) => {
        const st = id === view ? "current" : id === REPORT || id === PHRASE ? "todo" : stepState(state, id);
        const [icon, tone] = STATE_ICON[st];
        const name = stepName(t, id);
        const locked = !!ctx.gate(id) && NO_RESULT.includes(stepState(state, id));
        return el(
            "li",
            {},
            el(
                "button",
                {
                    type: "button",
                    class: "step",
                    data: { st, step: id, glow: "1", locked: locked ? "1" : null },
                    aria: { current: id === view ? "step" : null },
                    on: { click: () => ctx.go(id) },
                },
                el("span", { data: { tone }, class: "step__ic" }, ic(icon, 16)),
                el("span", { class: "step__name", text: name }),
                id === "direction" ? el("span", { class: "step__adv", text: t("flow.step.adv") }) : null,
                locked ? el("span", { class: "step__lock" }, ic("lock", 12)) : null,
                // 状态只靠图标会漏掉读屏用户：可见名字之外补一段只读给读屏的状态
                el("span", { class: "sr", text: t(`flow.st.${st}`) }),
                locked ? el("span", { class: "sr", text: t("flow.st.locked") }) : null,
            ),
        );
    });
    host.replaceChildren(el("ol", { class: "steps", aria: { label: t("flow.steps.aria") } }, items));
}

// ---------------------------------------------------------------------------------------------------------------------
// 叠卡

function peek(state, id, pos, ctx) {
    const { t } = ctx;
    const st = id === REPORT ? "todo" : stepState(state, id);
    const segs = peekSegments(state, id);
    const [icon, tone] = STATE_ICON[st];
    const kids = [];
    segs.forEach((g, n) => {
        if (n) kids.push(el("span", { text: "·" }));
        kids.push(el("span", { text: tt(t, g.key, g.vars) }));
    });
    // 下面那张未做的卡写“下一步：X · 约 N 秒”
    if (pos === "down" && id !== REPORT && st !== "done" && st !== "stale" && st !== "fail") {
        const sec = state.steps && state.steps[id] ? Math.round(state.steps[id].durationSec) : 0;
        kids.length = 0;
        kids.push(el("span", { text: t("flow.stk.next", { name: stepName(t, id), n: sec }, "nodes") }));
    }
    const arrow = ic("up", 14);
    arrow.setAttribute("class", "stk__go");
    return el(
        "button",
        {
            type: "button",
            class: "stk__peek",
            data: { pos, st, step: id, glow: "1" },
            on: { click: () => ctx.go(id) },
        },
        el("span", { class: "stk__ic", data: { tone } }, ic(icon, 16)),
        el("span", { class: "sc-eyebrow", text: stepName(t, id) }),
        el("span", { class: "stk__sum" }, kids),
        el("span", { class: "sr", text: t(`flow.stk.aria.${pos}`) }),
        arrow,
    );
}

function banner(b, ctx) {
    return el(
        "div",
        { class: "sc-banner", data: { tone: b.tone } },
        ic(b.icon, 16),
        el("span", { class: "sc-banner__text", text: tt(ctx.t, b.key, b.vars) }),
    );
}

// 人声高频、低频的结论：颜色由 bandwidthTone 决定。“高频正常”是普通文字；其余按颜色各成一个横幅（无法判断是琥珀色，
// 真问题是红色），按消息原来的顺序排，同色的几条合在一个横幅里，一条一行、只用一个图标（与页面顶部横幅一样用 alert）。
// 横幅不带 role="alert"：连接页的结论由外壳上常驻的公告区播报，再加一个会念两遍。
// 每条消息单独成块并带 BANDWIDTH_MESSAGE 类，公告区按块取文字、用换行隔开，不会粘成一句。
// short：条里换成短句（距离页右栏），完整的原句一条一行写进条的悬停说明（data-tip），鼠标停在条上能看到。
// 读屏不读短句：条里看得见的短句对读屏隐藏，另放一份视觉隐藏的完整原句（悬停说明不给读屏，短句又丢了原因）。
const BANDWIDTH_MESSAGE = "pn__bw-msg";
function bandwidthNote(messages, t, part, { short = false } = {}) {
    const text = ({ key, vars }) => t(key, vars);
    const visible = ({ key, vars }) => t(key, vars, "nodes");
    const line = (tag, m, aria = null) =>
        el(tag, { class: BANDWIDTH_MESSAGE, aria, text: visible((short && shortBandwidthMessage(m)) || m) });
    const barText = (items) =>
        short
            ? [
                  items.map((m) => line("span", m, { hidden: "true" })),
                  items.map((m) => el("span", { class: "sr-only", text: text(m) })),
              ]
            : items.map((m) => line("span", m));
    const groups = [];
    for (const m of messages) {
        const tone = bandwidthTone(m.key);
        const same = groups.find((g) => g.tone === tone);
        if (same) same.items.push(m);
        else groups.push({ tone, items: [m] });
    }
    return el(
        "div",
        { class: "pn__bandwidth", data: { part } },
        groups.map(({ tone, items }) =>
            tone
                ? el(
                      "div",
                      {
                          class: "sc-banner pn__bw-bar",
                          data: { tone, tip: short ? items.map(text).join("\n") : null },
                      },
                      ic("alert", 16),
                      el("span", { class: "sc-banner__text" }, barText(items)),
                  )
                : items.map((m) => line("p", m)),
        ),
    );
}

/** 结论块里各条消息的文字，用换行隔开（读屏公告区用；块不存在时为空串）。 */
export function bandwidthNoteText(node) {
    return node ? [...node.querySelectorAll(`.${BANDWIDTH_MESSAGE}`)].map((n) => n.textContent).join("\n") : "";
}

/**
 * 叠卡：当前卡居中，上下各露出一张摘要卡；带横幅时横幅占上露那一格。
 * @param {number} fromPx 翻页动画的起点位移（px，0 表示不动画）
 */
export function renderStack(host, state, view, ctx, fromPx = 0) {
    if (view === PHRASE) {
        const page = ctx.phrase(state);
        host.replaceChildren(el("div", { class: "stk", data: { part: "stack", step: PHRASE } }, page));
        return page;
    }
    // 报告是整页：不叠卡，没有上下露出的摘要卡；回到前面的步骤只走步骤条
    if (view === REPORT && ctx.report) {
        const page = ctx.report(state);
        host.replaceChildren(
            el(
                "div",
                {
                    class: "stk stk--report",
                    role: "group",
                    aria: { label: ctx.t("flow.stk.aria") },
                    data: { part: "stack", idx: String(visibleSteps(state).length), step: REPORT },
                },
                page,
            ),
        );
        return page;
    }
    const ids = [...visibleSteps(state), REPORT];
    const i = ids.indexOf(view);
    const banners = view === REPORT ? [] : bannersFor(state, view);
    const upId = i > 0 && banners.length === 0 ? ids[i - 1] : null;
    const downId = i >= 0 && i < ids.length - 1 ? ids[i + 1] : null;
    const cur = el(
        "div",
        { class: "stk__cur", tabindex: "-1", data: { part: "card", step: view } },
        page(state, view, ctx),
    );
    const track = el(
        "div",
        {
            class: "stk__track",
            // 1 是一条，2 是两条以上：横幅越多面板越矮，写着原因的准备页要收得更紧
            data: { banners: banners.length ? String(Math.min(banners.length, 2)) : null },
            style: fromPx ? { "--from": `${fromPx}px` } : null,
        },
        banners.length
            ? el(
                  "div",
                  { class: "stk__banner" },
                  banners.map((b) => banner(b, ctx)),
              )
            : null,
        upId ? peek(state, upId, "up", ctx) : null,
        cur,
        downId ? peek(state, downId, "down", ctx) : null,
    );
    host.replaceChildren(
        el(
            "div",
            {
                class: "stk",
                role: "group",
                aria: { label: ctx.t("flow.stk.aria") },
                data: { part: "stack", idx: String(i), step: view },
            },
            track,
        ),
    );
    return cur;
}

function page(state, view, ctx) {
    if (view === REPORT) return reportPlaceholder(state, ctx);
    const mode = cardMode(state, view, ctx.forcePrep.has(view));
    if (mode === "connect") return connectPage(state, ctx);
    if (mode === "result") {
        const m = resultModel(state, view);
        if (m) return resultPage(state, view, m, ctx);
    }
    // 本来要显示准备页的地方：第一次进指向先说明这一步可选
    if (ctx.intro(view)) return introPage(state, view, ctx);
    // 增益没过关时先显示警告页；按过“仍要继续”才到准备页
    const reason = ctx.gate(view);
    return reason ? gatePage(state, view, reason, ctx) : prepPage(state, view, ctx);
}

// ---------------------------------------------------------------------------------------------------------------------
// 共用小件

const eyebrow = (state, ctx, id) => {
    const ids = visibleSteps(state);
    return el("span", {
        class: "sc-eyebrow",
        text: ctx.t("flow.pn.step", { n: ids.indexOf(id) + 1, total: ids.length + 1 }, "nodes"),
    });
};
export const ctaBtn = (ctx, key, on, o = {}) =>
    el("button", {
        type: "button",
        class: "sc-btn sc-btn--cta sc-btn--lg",
        text: ctx.t(key, o.vars),
        disabled: o.disabled,
        aria: { describedby: o.describedby },
        data: { glow: "1", part: "cta", ...o.data },
        on: { click: on },
    });
export const ghostBtn = (ctx, key, on, icon, vars, part) =>
    el(
        "button",
        { type: "button", class: "sc-btn", data: { glow: "1", part }, on: { click: on } },
        icon ? ic(icon, 14) : null,
        el("span", { text: ctx.t(key, vars) }),
    );
const pill = (ctx, tone, key, o = {}) =>
    el(
        "span",
        { class: `sc-pill${o.lg ? " sc-pill--lg" : ""}`, data: { tone } },
        o.spin ? el("i", { class: "sc-spinner", style: { "--sz": "9px" } }) : el("i", { class: "sc-dot" }),
        el("span", { text: ctx.t(key) }),
    );
const ring = (icon) => el("div", { class: "pn__ring" }, ic(icon, 64));

// ---------------------------------------------------------------------------------------------------------------------
// 接通页与无信号诊断（只写“可能”，不声称读到监听或 arm 状态）

function connectPage(state, ctx) {
    const { t } = ctx;
    const m = connectModel(state, ctx.heard?.());
    const back = m.mode === "back";
    const col = el("div", { class: "pn__col" });
    const viz = el("div", { class: "pn__viz" });
    const heard = state.connect?.signalState === "ok";
    const bw = heard ? state.connect.bandwidth : null;
    const messages = [voiceBandwidthMessage(bw), lowCutMessage(bw)].filter(Boolean);
    // 琥珀条和红条同时出现（无法判断加低频缺失）时，英法两语各占两行，频谱图让出一些高度，按钮才留得在卡片里
    const twoBars = new Set(messages.map(({ key }) => bandwidthTone(key)).filter(Boolean)).size > 1;
    const spectrum =
        bw && hasVoiceSpectrum(bw, state.bands)
            ? voiceSpectrumBlock(bw, state.bands, t, { width: 680, height: twoBars ? 84 : 102 })
            : null;
    const panel = el(
        "div",
        { class: "panel sc-glass", data: { part: "connect", mode: m.mode, spectrum: spectrum ? "1" : null } },
        col,
        viz,
    );
    const result = () => bandwidthNote(messages, t, "connect-bandwidth");
    // 有频谱图时把结论、频谱图和按钮铺成整行，避免三语长文案与 30 段频谱在窄栏里互相挤压。
    const specRow = () => (spectrum ? el("div", { class: "pn__spec" }, result(), spectrum) : null);
    const sentence = () =>
        el("p", { class: "pn__sentence", data: { part: "connect-sentence" }, text: t("flow.cn.sentence") });
    const reread = () => ghostBtn(ctx, "flow.cn.reread", () => ctx.recheck(), "retry", null, "connect-reread");
    // 开始之前的几句提醒放在同一条灰色横幅里，一句一行：戴耳机；还没听到声音时先开监听；调好增益后别再动
    const phones = (...keys) =>
        el(
            "div",
            { class: "sc-banner pn__phones", data: { tone: "gray", part: "connect-notes" } },
            ic("ear", 16),
            el(
                "div",
                { class: "sc-banner__text pn__notes" },
                ["flow.cn.phones", ...keys].map((key) => el("span", { text: t(key), data: { note: key } })),
            ),
        );
    const names = {
        ch: t(`flow.ch.${m.lane === "left" ? "left" : "right"}`),
        other: t(`flow.ch.${m.other}`),
        sec: m.sec,
    };
    // 指向（可选）排在连接后面：下一页是它的准备页，不直接开始；耳机麦没有指向，直接开始增益
    const toDirection = neighbour(state, "connect", 1) === "direction";
    const forward = toDirection
        ? { key: "flow.btn.next.dir", on: () => ctx.go("direction") }
        : { key: "flow.cn.cta", on: () => ctx.start("gain") };
    if (m.diag) {
        const d = m.diag;
        const heading = [
            el("div", { class: "dg__ic", data: { tone: d.tone } }, ic(d.icon, 28)),
            el(
                "div",
                { class: "dg__title" },
                el("h2", { class: "pn__title", text: t(d.t) }),
                d.host && state.device && state.device.hostName
                    ? el("span", { class: "sc-chip", text: state.device.hostName })
                    : null,
            ),
        ];
        const cta = el(
            "div",
            { class: "pn__cta pn__cta--wrap" },
            heard
                ? reread()
                : back
                  ? ctaBtn(ctx, "flow.btn.retry", () => ctx.recheck(), { data: { part: "connect-retry" } })
                  : ghostBtn(ctx, "flow.btn.retry", () => ctx.recheck(), "retry"),
            ctaBtn(ctx, forward.key, forward.on, {
                disabled: m.blocked,
                describedby: m.blocked ? "dg-why" : null,
            }),
            state.phrase?.hasReference ? phraseEntry(ctx) : null,
            d.dismiss
                ? el(
                      "button",
                      {
                          type: "button",
                          class: "sc-btn sc-btn--text",
                          data: { glow: "1", part: "dismiss" },
                          on: { click: () => ctx.dismiss() },
                      },
                      el("span", { text: t("flow.btn.nomore") }),
                  )
                : null,
            m.blocked
                ? el("p", {
                      class: "pn__sub pn__why",
                      id: "dg-why",
                      text: t(back ? "flow.dg.back.why" : m.redBlock ? "flow.dg.blocked" : "flow.bn.offline"),
                  })
                : null,
        );
        add(
            col,
            eyebrow(state, ctx, "connect"),
            spectrum ? el("div", { class: "dg__head" }, heading) : heading,
            sentence(),
            spectrum ? null : result(),
            el("p", { class: "pn__lead", role: "status", aria: { live: "polite" }, text: t(d.b, names, "nodes") }),
            spectrum ? null : cta,
        );
        add(
            viz,
            el("span", { class: "sc-eyebrow", text: t("flow.dg.seen") }),
            el(
                "div",
                { class: "pn__list" },
                m.seen.map(([k, v]) =>
                    el(
                        "div",
                        { class: "pn__row" },
                        el("span", { class: "k", text: t(k) }),
                        el("span", { class: "v", text: t(v, names, "nodes") }),
                    ),
                ),
            ),
        );
        if (spectrum) add(panel, specRow(), cta);
        return panel;
    }
    if (!m.ok) {
        const sec = Math.round(state.steps?.connect?.durationSec || 0);
        add(
            col,
            el(
                "div",
                { class: "pn__head" },
                eyebrow(state, ctx, "connect"),
                sec > 0
                    ? el(
                          "span",
                          { class: "sc-chip" },
                          ic("stale", 12),
                          el("span", { text: t("flow.pn.dur", { n: sec }, "nodes") }),
                      )
                    : null,
            ),
            el("h2", { class: "pn__title", text: t("flow.cn.title.first") }),
            el("p", { class: "pn__lead", text: t("flow.cn.lead.first") }),
            phones("flow.cn.monitor", "flow.pp.stay"),
            el("p", { class: "pn__sub", text: t("flow.cn.mic.hint") }),
            el(
                "div",
                { class: "pn__cta pn__cta--wrap" },
                ctaBtn(ctx, "flow.pn.start", () => ctx.recheck(), {
                    disabled: m.offline,
                    describedby: m.offline ? "cn-why" : null,
                }),
                state.phrase?.hasReference ? phraseEntry(ctx) : null,
                m.offline ? el("p", { class: "pn__sub pn__why", id: "cn-why", text: t("flow.bn.offline") }) : null,
            ),
        );
        add(
            viz,
            ring("mic"),
            el("span", { class: "sc-eyebrow", text: t("flow.pn.measure") }),
            el(
                "div",
                { class: "pn__list" },
                ["flow.dg.l.sig", "flow.cn.rate", "flow.bw.title"].map((key) =>
                    el("div", { class: "pn__row" }, el("span", { text: t(key) })),
                ),
            ),
        );
        return panel;
    }
    const cta = el(
        "div",
        { class: "pn__cta pn__cta--wrap" },
        ctaBtn(ctx, forward.key, forward.on, { disabled: m.blocked, describedby: m.blocked ? "cn-why" : null }),
        reread(),
        state.phrase?.hasReference ? phraseEntry(ctx) : null,
        m.blocked ? el("p", { class: "pn__sub pn__why", id: "cn-why", text: t("flow.bn.offline") }) : null,
    );
    add(
        col,
        eyebrow(state, ctx, "connect"),
        el("h2", { class: "pn__title", text: t("flow.cn.title.ok") }),
        sentence(),
        spectrum ? null : result(),
        el("p", { class: "pn__lead", text: t(m.stereo ? "flow.cn.lead.ok.st" : "flow.cn.lead.ok") }),
        // 带频谱图的版面高度已排满（人声结论的横幅最多时，多一句话按钮就掉出卡片）：这一句只在没有频谱图时写，
        // 开始之前的首次接通页与增益的准备页里都有
        phones(...(spectrum ? [] : ["flow.pp.stay"])),
        spectrum ? null : cta,
    );
    const dev = state.device || {};
    const rows = m.stereo ? [["flow.dg.l.L"], ["flow.dg.l.R"]] : [["flow.dg.l.sig"]];
    add(
        viz,
        spectrum ? null : ring("mic"),
        el(
            "div",
            { class: "pn__list" },
            rows.map(([k]) =>
                el(
                    "div",
                    { class: "pn__row" },
                    el("span", { class: "k", text: t(k) }),
                    pill(ctx, "green", "flow.dg.v.sig"),
                ),
            ),
            el(
                "div",
                { class: "pn__row" },
                el("span", { class: "k", text: t("flow.cn.rate") }),
                el("span", { class: "v sc-num", text: unitGap(rateText(dev.sampleRate || 0)) }),
            ),
            el(
                "div",
                { class: "pn__row" },
                el("span", { class: "k", text: t("flow.cn.buf") }),
                el("span", { class: "v", text: t("flow.cn.smp", { n: dev.bufferSize || 0 }, "nodes") }),
            ),
        ),
    );
    if (spectrum) add(panel, specRow(), cta);
    return panel;
}

// ---------------------------------------------------------------------------------------------------------------------
// 准备页

/** 词条里写了“{sec} 秒”的两条：计划时长为 0（原生没给）时换成不带秒数的说法，不写“约 0 秒”。 */
const NO_SEC = { "flow.pp.gain.l": "flow.pp.gain.l0", "flow.pp.quiet.t": "flow.pp.quiet.t0" };
const prepKey = (key, p) => (p.sec > 0 ? key : NO_SEC[key] || key);

/** 准备页右栏：这一步的图标和要测的几项。指向的提示卡用同一份。p 是 prepModel。 */
function measureViz(state, p, ctx) {
    const { t } = ctx;
    const bands = state.bands;
    const itemVars = { lo: bands && fmtDb(bands.tpQuietDbfs, 0), hi: bands && fmtDb(bands.tpLoudDbfs, 0) };
    return el(
        "div",
        { class: "pn__viz" },
        ring(p.icon),
        el("span", { class: "sc-eyebrow", text: t("flow.pn.measure") }),
        el(
            "div",
            { class: "pn__list" },
            p.items.map((key) => el("div", { class: "pn__row" }, el("span", { text: t(key, itemVars, "nodes") }))),
        ),
    );
}

function prepPage(state, id, ctx) {
    const { t } = ctx;
    const p = prepModel(state, id);
    const k = STEP_KEY[id];
    const viz = measureViz(state, p, ctx);
    const how = el(
        "ol",
        { class: "pn__steps" },
        p.how.map((h, i) =>
            el(
                "li",
                {},
                el("span", { class: "pn__n sc-num", text: String(i + 1) }),
                el(
                    "div",
                    {},
                    el("div", { text: t(h.key, p.vars && { ...p.vars, ...h.vars }, "nodes") }),
                    h.list ? el("div", { class: "pn__words", text: t(h.list) }) : null,
                ),
            ),
        ),
    );
    // 和接通页同一个口径（connectModel 的 blocked）：没有声音进来、还没听到声音、宿主在离线渲染时不能开始，
    // 按钮下面写原因；前两种给一个回接通页的按钮，那里写着可能是什么问题
    const m = connectModel(state);
    const why = m.redBlock ? "flow.pp.blocked" : m.offline ? "flow.bn.offline" : m.blocked ? "flow.cn.blocked" : null;
    // 写着原因时左栏多一段字，距离页（三种语言）和法语的指向页放不下，样式表按 --why 收紧它们的版式；
    // 两条以上横幅叠在一起时，写着原因的准备页都要再收一档
    const col = el("div", { class: `pn__col${why ? " pn__col--why" : ""}` });
    const cta = ctaBtn(ctx, "flow.pn.start", () => ctx.start(id), {
        disabled: m.blocked,
        describedby: m.blocked ? "pp-why" : null,
    });
    add(
        col,
        el(
            "div",
            { class: "pn__head" },
            eyebrow(state, ctx, id),
            p.sec > 0
                ? el(
                      "span",
                      { class: "sc-chip" },
                      ic("stale", 12),
                      el("span", { text: t("flow.pn.dur", { n: p.sec }, "nodes") }),
                  )
                : null,
        ),
        el("h2", { class: "pn__title", text: t(prepKey(`flow.pp.${k}.t`, p), p.vars, "nodes") }),
        el("p", { class: "pn__lead", text: t(prepKey(`flow.pp.${k}.l`, p), p.vars, "nodes") }),
        recDistLine(p.rec, ctx),
        el("div", {}, el("span", { class: "sc-eyebrow", text: t("flow.pn.how") }), how),
        el(
            "div",
            { class: `pn__cta${why ? " pn__cta--wrap" : ""}` },
            cta,
            why && why !== "flow.bn.offline" ? ghostBtn(ctx, "flow.pp.toconnect", () => ctx.go("connect"), "up") : null,
            id === "direction"
                ? ghostBtn(ctx, "flow.pn.skip", () => ctx.go(neighbour(state, id, 1) || REPORT), "arrow-r")
                : null,
            why ? el("p", { class: "pn__sub pn__why", id: "pp-why", text: t(why) }) : null,
        ),
    );
    add(
        viz,
        // 几句提醒（指向：可选，又要在调增益之前做，念不完也没关系；增益：之后别再动位置）放在右边这张卡里：
        // 左边这一页的步骤已经占满了高度
        p.notes.map((key) => el("p", { class: "pn__sub", data: { part: "prep-note", note: key }, text: t(key) })),
    );
    return el("div", { class: "panel sc-glass", data: { part: "prep", step: id } }, col, viz);
}

// ---------------------------------------------------------------------------------------------------------------------
// 指向的提示卡

/**
 * 第一次进指向时占准备页的位置：说明这一步可选，可以先跳过去调增益，也可以现在就测（换成准备页，由用户自己点开始）。
 * 版式和增益警告页一样，但它不是警告：中性的淡紫、说明图标，读屏名称就是标题。两个按钮都只是翻页，没有声音时照样能按。
 */
function introPage(state, id, ctx) {
    const { t } = ctx;
    return el(
        "div",
        { class: "panel sc-glass", data: { part: "intro", step: id } },
        el(
            "div",
            { class: "pn__col" },
            el(
                "div",
                { class: "pn__head" },
                eyebrow(state, ctx, id),
                // 指向的图标是带小圆圈的准星：12、14 px 在 1 倍屏上圆圈糊成一点，看着像加号，16 px 才认得出
                el("span", { class: "sc-chip" }, ic(STEPS[id].icon, 16), el("span", { text: stepName(t, id) })),
            ),
            el(
                "div",
                { class: "gate__box", role: "note", aria: { labelledby: "intro-t" }, data: { tone: "violet" } },
                el("div", { class: "gate__ic" }, ic("info", 40)),
                el(
                    "div",
                    { class: "gate__text" },
                    el("h2", { class: "pn__title", id: "intro-t" }, clauseBreaks(t("flow.dirintro.t"))),
                    el("p", { class: "pn__lead" }, clauseBreaks(t("flow.dirintro.body"))),
                ),
            ),
            el(
                "div",
                { class: "pn__cta pn__cta--gate" },
                ctaBtn(ctx, "flow.pn.skip", () => ctx.go(neighbour(state, id, 1) || REPORT), {
                    data: { part: "intro-skip" },
                }),
                el("button", {
                    type: "button",
                    class: "sc-btn sc-btn--lg",
                    text: t("flow.dirintro.go"),
                    data: { glow: "1", part: "intro-go" },
                    on: { click: () => ctx.openPrep(id) },
                }),
            ),
        ),
        measureViz(state, prepModel(state, id), ctx),
    );
}

// ---------------------------------------------------------------------------------------------------------------------
// 增益警告页

/** “仍要继续”：和旁边的主按钮一样大，颜色不同。cont 是从报告发起的重测停在增益结果页时，按它就是继续重测。 */
const goAnyway = (ctx, on, cont = false) =>
    el("button", {
        type: "button",
        class: "sc-btn sc-btn--lg",
        text: ctx.t("flow.gate.go"),
        data: { glow: "1", part: "gate-go", retest: cont ? "continue" : null },
        on: { click: on },
    });

/**
 * 增益没过关时，底噪、房混、距离开始之前的警告页，占准备页的位置（不是弹窗，步骤条照常能点）。
 * 右边画现在的增益落在哪。削波另加一行结论词：削了波的电平常常落在“良好”里，只画图会让人以为警告是误报。
 * 没测过、过期了，或快照里没有档位边界（旧的原生端）时没有图可画，只写这一行。
 * 结论词和颜色与增益卡一致：疑似削波只到琥珀，不是红。
 */
function gatePage(state, id, reason, ctx) {
    const { t } = ctx;
    const g = state.results && state.results.gain;
    const none = { untested: "flow.w.untested", stale: "flow.cf.stale" }[reason];
    const verdict = none ? { tone: "gray", word: none } : resultCards.level(state, g);
    const row = el(
        "div",
        { class: "pn__list" },
        el(
            "div",
            { class: "pn__row" },
            el("span", { class: "k", text: stepName(t, "gain") }),
            pill(ctx, verdict.tone, verdict.word),
        ),
    );
    const viz = el("div", { class: "pn__viz" });
    if (none || !state.bands) add(viz, ring("gain"), row);
    else
        add(
            viz,
            targetEyebrow(state, t),
            bandsViz(gainViz(state.bands, truePeak(state, g)), ctx),
            reason === "clip" ? row : null,
        );
    return el(
        "div",
        { class: "panel sc-glass gate", data: { part: "gate", step: id, reason } },
        el(
            "div",
            { class: "pn__col" },
            el(
                "div",
                { class: "pn__head" },
                eyebrow(state, ctx, id),
                el("span", { class: "sc-chip" }, ic(STEPS[id].icon, 12), el("span", { text: stepName(t, id) })),
            ),
            el(
                "div",
                {
                    class: "gate__box",
                    role: "note",
                    aria: { label: t("flow.qr.warning") },
                    data: { tone: gateTone(reason) },
                },
                el("div", { class: "gate__ic" }, ic("alert", 40)),
                el(
                    "div",
                    { class: "gate__text" },
                    el("h2", { class: "pn__title" }, clauseBreaks(t(gateTitle(reason)))),
                    el("p", { class: "pn__lead", text: wholeNames(t, t("flow.gate.body")) }),
                ),
            ),
            el(
                "div",
                { class: "pn__cta pn__cta--gate" },
                ctaBtn(ctx, "flow.gate.fix", () => ctx.fixGain(id), { data: { part: "gate-fix" } }),
                goAnyway(ctx, () => ctx.ackGain()),
            ),
        ),
        viz,
    );
}

// ---------------------------------------------------------------------------------------------------------------------
// 结果页

/** 推荐距离那一句按标点分成小句，各自一个 span（中文的小句不折行，见 flow.css 的 .recd__part）；标点后面照旧能折。 */
const clauseParts = (kids) => {
    const parts = [[]];
    for (const kid of clauseBreaks(kids))
        if (kid.tagName === "WBR") parts.push([]);
        else parts[parts.length - 1].push(kid);
    return parts.flatMap((p, i) => [i ? el("wbr") : null, el("span", { class: "recd__part" }, p)]);
};

/** 推荐距离：静态建议，不是测量值；没有（耳机麦）时不画。位置步的准备页与结果页共用（报告的距离卡另有一份短的）。 */
export function recDistLine(rec, ctx) {
    if (!rec) return null;
    return el(
        "div",
        { class: "recd", data: { part: "rec-dist" } },
        ic("pos", 14),
        el(
            "div",
            {},
            el("b", {}, clauseParts(ctx.t(rec.key, rec.vars, "nodes"))),
            el("span", { text: ctx.t("flow.rd.note") }),
        ),
    );
}

export function resultCard(card, big, multi, ctx) {
    const { t } = ctx;
    const tone = card.stale || card.none ? "gray" : card.tone;
    const nums = (card.nums || []).map((n) =>
        el(
            "div",
            { class: "rc__num" },
            n.label ? el("span", { class: "rc__band", text: tt(t, n.label.key, n.label.vars) }) : null,
            n.na ? el("b", { class: "rc__na", text: t(n.na) }) : el("b", { class: "sc-num", text: n.text }),
            n.unit ? el("i", { text: n.unit }) : n.unitKey ? el("i", { text: t(n.unitKey) }) : null,
        ),
    );
    if (card.none) nums.push(el("div", { class: "rc__num" }, el("b", { text: "—" })));
    let confTone = "green";
    let confText = [t("flow.cf.ok")];
    if (card.stale) {
        confTone = "gray";
        confText = [t("flow.cf.stale")];
    } else if (card.missing) {
        confTone = "gray";
        confText = [t("flow.cf.none")];
    } else if (card.retest || card.why) {
        confTone = "amber";
        confText = [
            t("flow.cf.retry"),
            card.why ? t(card.why, { need: card.need }, "nodes") : null,
            // 结果页上既要再测、结论又因增益存疑：卡已经是灰的，原因也写上
            card.doubtWhy ? t(card.doubtWhy, null, "nodes") : null,
        ];
    } else if (card.doubt) {
        // 原本会写“可信”的卡，结论本身存疑（增益没调好时的底噪、房混、D/R）：底部写“存疑”、灰色；结果页的卡（带 doubtWhy）
        // 后面写原因，报告的卡只写“存疑”。过期、没测、需要重测的分支优先，上面已经处理
        confTone = "gray";
        confText = [t(card.doubtWhy || "flow.cf.doubt", null, "nodes")];
    }
    return el(
        "div",
        {
            class: `rc${multi ? " rc--multi" : ""}${big ? " rc--lg" : ""}`,
            data: { tone, st: card.stale ? "stale" : card.none ? "none" : "fresh", card: card.id },
        },
        el("div", { class: "rc__eb" }, el("span", { class: "sc-eyebrow", text: t(`flow.card.${card.id}`) })),
        el("div", { class: "rc__word" }, el("i", { class: "sc-dot" }), el("span", { text: t(card.word) })),
        el("div", { class: "rc__nums" }, nums),
        card.note ? el("div", { class: "rc__note", text: tt(t, card.note.key, card.note.vars) }) : null,
        card.count
            ? el("div", { class: "rc__note", data: { part: "count" }, text: tt(t, card.count.key, card.count.vars) })
            : null,
        card.prev ? el("div", { class: "rc__prev", text: t("report.prev", card.prev, "nodes") }) : null,
        el(
            "div",
            { class: "rc__conf", data: { ok: confTone === "amber" ? "0" : "1" } },
            el("i", { class: "sc-dot", data: { tone: confTone } }),
            el(
                "div",
                {},
                confText.filter(Boolean).map((s) => el("div", { text: s })),
            ),
        ),
    );
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const targetEyebrow = (state, t, key = "flow.ms.target") =>
    el("span", {
        class: "sc-eyebrow sc-eyebrow--units",
        text: t(key, { lo: fmtDb(state.bands.tpQuietDbfs, 0), hi: fmtDb(state.bands.tpLoudDbfs, 0) }, "nodes"),
    });

/** 区间条：竖条，上大下小，当前值是外侧的短刻度加读数。 */
function bandsViz(v, ctx) {
    const { t } = ctx;
    const span = v.dom[1] - v.dom[0];
    const col = el(
        "div",
        { class: "bands__col" },
        v.segs.map(([a, z, tone, key]) =>
            el(
                "div",
                {
                    class: "bands__seg",
                    data: { tone },
                    style: { "flex-grow": String((z - a) / span), "flex-basis": "0" },
                },
                el("span", { text: t(key) }),
            ),
        ),
    );
    const at = ((v.dom[1] - clamp(v.value, v.dom[0], v.dom[1])) / span) * 100;
    return el(
        "div",
        { class: "bands", data: { part: "bands" }, style: { "--t": `${at.toFixed(2)}%` } },
        col,
        el("i", { class: "bands__mk" }),
        el("span", { class: "bands__mkv" }, el("span", { class: "sc-num", text: v.text }), el("i", { text: v.unit })),
    );
}

const SLOT_ICON = {
    valid: "check",
    soft: "up",
    noisy: "wave",
    gate: "cut",
    wait: "circle",
    clip: "down",
    miss: "circle-x",
};
export const slotEl = (s, ctx) =>
    el("div", { class: "slot", data: { s } }, ic(SLOT_ICON[s], 26), el("span", { text: ctx.t(`flow.sl.${s}`) }));

/** 雷达的显示刻度（只决定怎么画，不是判据）：半径 = R × (1 + 相对 dB ÷ 满量程)，虚线圈画在这几档相对 dB 上。 */
const RADAR_FULL_DB = 20;
const RADAR_RINGS_DB = [0, -6, -12];

/** 四点雷达：最响的点实心，当前方向画虚线圈。rel 顺序：当前、转 90°、转 180°、转 270°。 */
export function radar(v, ctx) {
    const { t } = ctx;
    const R = 68;
    const C = 100;
    const ANG = [-90, 0, 90, 180];
    const rad = (d) => Math.max(0.1, 1 + d / RADAR_FULL_DB) * R;
    const pt = (i, r) => [C + r * Math.cos((ANG[i] * Math.PI) / 180), C + r * Math.sin((ANG[i] * Math.PI) / 180)];
    const f = (n) => n.toFixed(1);
    const pts = v.rel.map((d, i) => pt(i, rad(d)));
    const top = v.rel.indexOf(Math.max(...v.rel));
    const chart = svg(
        "svg",
        { viewBox: "0 0 200 200", width: 200, height: 200, role: "img", "aria-label": t("flow.dir.radar.aria") },
        RADAR_RINGS_DB.map((d) => svg("circle", { class: "rd__ring", cx: C, cy: C, r: f(rad(d)) })),
        ANG.map((_, i) => svg("line", { class: "rd__axis", x1: C, y1: C, x2: f(pt(i, R)[0]), y2: f(pt(i, R)[1]) })),
        svg("polygon", { class: "rd__poly", points: pts.map((p) => `${f(p[0])},${f(p[1])}`).join(" ") }),
        svg("circle", { class: "rd__cur", cx: f(pts[0][0]), cy: f(pts[0][1]), r: 9 }),
        pts.map((p, i) =>
            svg("circle", { class: "rd__pt", "data-max": i === top ? "1" : "0", cx: f(p[0]), cy: f(p[1]), r: 4.2 }),
        ),
    );
    const POS = ["top", "rgt", "bot", "lft"];
    const label = (i) =>
        el(
            "div",
            { class: "radar__lb", data: { [POS[i]]: "1" } },
            el("span", { text: t((v.names || DIR_NAMES)[i]) }),
            el("b", { class: "sc-num", text: unitGap(withUnit(fmtDb(v.rel[i]), "dB")) }),
        );
    return [
        el("span", { class: "sc-eyebrow", text: t("flow.ms.dir") }),
        el("div", { class: "radar", data: { part: "radar" } }, chart, [0, 1, 2, 3].map(label)),
        el("div", {
            class: "radar__ring",
            text: t(
                "flow.dir.ring",
                { rings: RADAR_RINGS_DB.map((d) => fmtDb(d, 0)).join(t("flow.list.sep")) },
                "nodes",
            ),
        }),
    ];
}

// 核心的频带下缘从 1 kHz 起，每倍频程 6 带，共 26 带。各点画在对应频带中心。
const BANDWIDTH_FIRST_KHZ = 1;
const BANDWIDTH_BANDS_PER_OCTAVE = 6;
// 横轴的显示上限和纵轴的最小显示范围，只影响绘图。
const BANDWIDTH_MAX_KHZ = 20;
const BANDWIDTH_MIN_RANGE_DB = 30;

function bandwidthChart(bw, t) {
    const left = 12;
    const right = 248;
    const top = 19;
    const bottom = 76;
    const x = (khz) =>
        left +
        ((right - left) * Math.log(khz / BANDWIDTH_FIRST_KHZ)) / Math.log(BANDWIDTH_MAX_KHZ / BANDWIDTH_FIRST_KHZ);
    const levels = bw.levelDb;
    const peak = Math.max(...levels);
    // 至少留出 30 dB 的绘图范围，避免把细小起伏画成断崖。
    const range = Math.max(BANDWIDTH_MIN_RANGE_DB, peak - Math.min(...levels));
    const points = levels.map((db, i) => {
        const khz = BANDWIDTH_FIRST_KHZ * 2 ** ((i + 0.5) / BANDWIDTH_BANDS_PER_OCTAVE);
        return `${x(khz).toFixed(2)},${(top + ((bottom - top) * (peak - db)) / range).toFixed(2)}`;
    });
    const cutoff = bw.state === "cutoff" ? clamp(x(bw.cutoffHz / 1000), left, right) : null;
    const offset = cutoff === null ? null : (cutoff - left) / (right - left);
    return svg(
        "svg",
        { viewBox: "0 0 260 94", role: "img", "aria-label": t("flow.bw.caption") },
        cutoff === null
            ? null
            : svg(
                  "linearGradient",
                  { id: "bw-stroke", gradientUnits: "userSpaceOnUse", x1: left, x2: right, y1: 0, y2: 0 },
                  svg("stop", { offset, class: "bw__normal" }),
                  svg("stop", { offset, class: "bw__tail" }),
              ),
        cutoff === null
            ? null
            : svg("rect", { class: "bw__shade", x: cutoff, y: top, width: right - cutoff, height: bottom - top }),
        [BANDWIDTH_FIRST_KHZ, 2, 5, 10, BANDWIDTH_MAX_KHZ].map((khz) => [
            svg("line", { class: "bw__grid", x1: x(khz), x2: x(khz), y1: top, y2: bottom }),
            svg("text", { x: x(khz), y: 91, "text-anchor": "middle", text: `${khz}k` }),
        ]),
        svg("polyline", {
            class: "bw__line",
            points: points.join(" "),
            stroke: cutoff === null ? "currentColor" : "url(#bw-stroke)",
        }),
        cutoff === null
            ? null
            : [
                  svg("line", { class: "bw__mark", x1: cutoff, x2: cutoff, y1: top, y2: bottom }),
                  svg("text", {
                      class: "bw__label",
                      x: clamp(cutoff, left + 46, right - 46),
                      y: 13,
                      "text-anchor": "middle",
                      text: t("flow.bw.approx", { khz: kHz(bw.cutoffHz) }, "svg"),
                  }),
              ],
    );
}

function bandwidthBlock(bw, t) {
    return el(
        "section",
        {
            class: "bw",
            data: { part: "bandwidth", tone: bw.stale ? "gray" : "amber" },
        },
        el("h3", { class: "sc-eyebrow", text: t("flow.bw.title") }),
        bandwidthChart(bw, t),
        el("small", { text: t("flow.bw.caption") }),
        el("p", { text: t("flow.bw.quietCutoff", { khz: kHz(bw.cutoffHz) }, "nodes") }),
    );
}

function resultPage(state, id, m, ctx) {
    const { t } = ctx;
    const k = STEP_KEY[id];
    const col = el("div", { class: "pn__col" });
    // 距离页右栏有高频、低频的警告条或有建议时收紧间距（flow.css 按 data-tight）；别的步骤的右栏不动
    const bwWarn = [m.voiceBandwidth, m.voiceLowCut].some((x) => x && bandwidthTone(x.key));
    const tight = bwWarn || (id === "position" && m.acts.length > 0);
    const viz = el("div", {
        class: `pn__viz${m.bandwidth ? " pn__viz--bw" : ""}`,
        data: { "low-cut": m.voiceLowCut ? "1" : null, tight: tight ? "1" : null },
        tabindex: m.voiceLowCut ? "0" : null,
    });
    const multi = m.cards.length > 1;
    const panel = el(
        "div",
        {
            class: "panel sc-glass res",
            data: {
                part: "result",
                step: id,
                side: m.side ? "1" : "0",
                gate: m.gate ? "1" : null,
                doubt: m.doubt ? "1" : null,
            },
        },
        col,
        viz,
    );
    add(
        col,
        el(
            "div",
            { class: "res__head" },
            el("h2", { class: "pn__title", text: t("flow.rs.title", { name: stepName(t, id) }) }),
            eyebrow(state, ctx, id),
        ),
        el(
            "div",
            {
                class: "res__cards",
                style: { "--cols": String(m.cols), "--rows": String(Math.ceil(m.cards.length / m.cols)) },
            },
            m.cards.map((c) => resultCard(c, !multi, multi, ctx)),
        ),
    );
    const lead = el("p", {
        class: "pn__lead",
        role: "status",
        aria: { live: "polite" },
        text: tt(t, m.expl.key, m.expl.vars),
    });
    const acts = m.acts.length
        ? el(
              "ol",
              { class: "res__acts" },
              m.acts.map((a, i) =>
                  el(
                      "li",
                      {},
                      el("span", { class: "pn__n sc-num", text: String(i + 1) }),
                      el("span", { text: tt(t, a.key, a.vars) }),
                  ),
              ),
          )
        : null;
    // 距离页省掉的建议：一行不编号的普通文字，写条数并指到报告里标红的卡（不带 role，不进公告区）
    const more = m.more
        ? el("p", { class: "res__more", data: { part: "acts-more" }, text: tt(t, m.more.key, m.more.vars) })
        : null;
    // 随结果页一起出现的静态警告，读屏按顺序读到名称即可，不打断当前播报。
    // gate：增益没过关，和后面几步的警告页说同样的话；doubt：这一步的结论为什么存疑。红还是琥珀由 gateTone 决定
    const warning = (part, size, tone, text) => {
        const icon = ic("alert", size);
        icon.classList.add("sc-banner__icon");
        return el(
            "div",
            {
                class: `sc-banner${tone === "red" ? " sc-banner--red" : ""}`,
                role: "note",
                aria: { label: t("flow.qr.warning") },
                data: { part, tone },
            },
            icon,
            el("div", { class: "sc-banner__text" }, text),
        );
    };
    const gate = m.gate
        ? warning("gain-gate", 28, m.gate.tone, [
              el("b", { class: "res__gate-t", text: t(m.gate.title.key) }),
              el("span", { class: "res__gate-b", text: wholeNames(t, t(m.gate.body.key)) }),
          ])
        : null;
    const doubt = m.doubt ? warning("gain-doubt", 16, m.doubt.tone, tt(t, m.doubt.key, m.doubt.vars)) : null;
    const v = m.viz;
    if (v && v.kind === "bands") add(viz, targetEyebrow(state, t, v.title), bandsViz(v, ctx));
    else if (v && v.kind === "slots")
        add(
            viz,
            el("span", { class: "sc-eyebrow", text: t(v.title) }),
            el(
                "div",
                { class: "slots-mini" },
                v.slots.map((s) => slotEl(s, ctx)),
            ),
        );
    else if (v && v.kind === "radar") add(viz, radar(v, ctx));
    if (m.bandwidth) add(viz, bandwidthBlock(m.bandwidth, t));
    if (m.bars)
        add(
            viz,
            el(
                "div",
                { class: "res__bars" },
                m.bars.map((b) =>
                    el(
                        "div",
                        { class: "res__bar" },
                        el("span", { text: unitGap(b.label) }),
                        el("i", { style: { "--w": `${b.width}%` } }),
                        el("span", { class: "sc-num", text: b.text }),
                    ),
                ),
                m.below ? el("div", { class: "res__note", text: tt(t, m.below.key, m.below.vars) }) : null,
            ),
        );
    // 距离页右栏已经排满，存疑的说明放在左栏四张卡的下面
    add(col, gate, m.side ? doubt : null);
    add(
        m.side ? viz : col,
        lead,
        acts,
        more,
        m.side ? null : doubt,
        // 右栏还要放建议、频谱图和推荐距离：高频、低频的警告用短句，和建议一样（完整的原句在条的悬停说明里，读屏读完整的）
        m.voiceBandwidth || m.voiceLowCut
            ? bandwidthNote([m.voiceBandwidth, m.voiceLowCut].filter(Boolean), t, "position-bandwidth", {
                  short: true,
              })
            : null,
        m.voiceSpectrum ? voiceSpectrumBlock(m.voiceSpectrum, state.bands, t, { width: 272, height: 92 }) : null,
        recDistLine(m.rec, ctx),
    );
    // 从报告发起的重测刚做完这一步：继续按钮（队列的下一步，或回报告）取代“下一步”，是页上的主按钮
    const hold = ctx.hold ? ctx.hold(id) : null;
    const ctas = hold ? holdCtas(m.ctas, hold.next) : m.ctas;
    add(
        col,
        el(
            "div",
            { class: `pn__cta${ctas.length > 2 ? " pn__cta--wrap" : ""}${m.gate ? " pn__cta--gate" : ""}` },
            ctas.map((b) => {
                if (b.ack) return goAnyway(ctx, () => ctx.ackGain(b.to), !!b.cont);
                const on = b.cont
                    ? () => ctx.continueRetest()
                    : b.prep
                      ? () => ctx.openPrep(b.prep, id)
                      : b.retest
                        ? () => ctx.retest(b.retest)
                        : () => ctx.go(b.to);
                const vars = tv(t, b.vars);
                return b.primary
                    ? ctaBtn(ctx, b.key, on, { vars, data: b.cont ? { retest: "continue" } : null })
                    : ghostBtn(ctx, b.key, on, b.icon, vars);
            }),
        ),
    );
    panel.dataset.next = String(!!neighbour(state, id, 1));
    void k;
    return panel;
}

function reportPlaceholder(state, ctx) {
    const { t } = ctx;
    const last = visibleSteps(state).slice(-1)[0];
    return el(
        "div",
        { class: "panel sc-glass", data: { part: "report-slot" } },
        el(
            "div",
            { class: "pn__col" },
            el("h2", { class: "pn__title", text: t("flow.step.report") }),
            el(
                "div",
                { class: "pn__cta" },
                ghostBtn(ctx, "flow.step.report.back", () => ctx.go(last), "arrow-r"),
            ),
        ),
    );
}

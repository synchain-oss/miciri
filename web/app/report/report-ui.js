// SPDX-License-Identifier: GPL-3.0-or-later
//
// 报告页的组件：工程里存的上次结果那一行、最该改的一件事、距离卡（前后对比）、九张结果卡加一个“做了改动？”格。
// 只把 report-core 算出的数据画成 DOM；不读桥，动作经 ctx 回调交给 flow-main。全程只用 DOM API，文字走词条。
//
// ctx：{ t, go(view), openPrep(step), retestSteps(steps), retestItem(retest), reportChange(kind)（点完弹确认窗）, copy(text), openDetail(cardId) }

import { el, num, unitGap } from "../../shared/dom.js";
import { phraseEntry } from "../phrase/phrase-ui.js";
import { ctaBtn, ghostBtn, resultCard } from "../flow/flow-ui.js";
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
function say(t, a, mode) {
    if (!a.vars) return t(a.key, null, mode);
    // steps 是步骤名的列表；{word} 是另一个词条（比如卡片的名字）
    const vars = Object.fromEntries(
        Object.entries(a.vars).map(([k, v]) =>
            k === "steps" && Array.isArray(v)
                ? [k, v.map((id) => t(`report.sn.${STEP_KEY[id]}`)).join(t("flow.list.sep"))]
                : [k, v && typeof v === "object" && "word" in v ? t(v.word) : v],
        ),
    );
    return t(a.key, vars, mode);
}

/** 一句话结果：各卡的数字加最该改的那句。 */
export function copyText(state, t) {
    const c = copyParts(state);
    const body = c.parts.map((p) => t(p.key, { v: p.v })).join(t("report.cp.sep"));
    const line = t("report.cp.head") + body;
    const fix = c.fix ? t(c.ok ? "report.cp.ok" : "report.cp.fix", { t: say(t, c.fix) }) : null;
    const warn = c.warn ? say(t, c.warn) : null;
    const summary = fix && warn ? t("report.cp.warn", { fix, warn }) : fix || warn;
    const text = body && summary ? t("report.cp.join", { body: line, fix: summary }) : line + (summary || "");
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
    let warn = null;
    if (m.warn) {
        const icon = ic("alert", 16);
        icon.classList.add("sc-banner__icon");
        warn = el(
            "div",
            {
                class: "sc-banner sc-banner--red fix__warn",
                role: "note",
                aria: { label: t("flow.qr.warning") },
                data: { part: "fix-warn", tone: "red" },
            },
            icon,
            el("span", { class: "sc-banner__text", text: say(t, m.warn, "nodes") }),
        );
    }
    const acts = m.acts.map((a, i) =>
        el(
            "li",
            { data: a.dir ? { dirhint: "act" } : null },
            el("span", { class: "pn__n sc-num", text: String(i + 1) }),
            el("span", { text: say(t, a, "nodes") }),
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
        el("h2", { class: "fix__head", role: "status", aria: { live: "polite" }, text: say(t, m.head, "nodes") }),
        warn,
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
            // 收不到声音时（noNext）没有这个按钮：得先回连接页
            m.noNext
                ? null
                : el(
                      "div",
                      { class: "fix__next" },
                      ghostBtn(ctx, "flow.btn.next.phrase", () => ctx.go("phrase"), "arrow-r", null, "report-phrase"),
                  ),
        ),
    );
}

/** 距离卡里结论与读数的方向图标：更近 ←、更远 →、一致 =、方向不一致 ⇄、无法比较 ⊘、未比较或未测试是时钟。 */
const DIR_ICON = { near: "arrow-l", far: "arrow-r", same: "eq", mixed: "swap", na: "na", none: "clock" };
const SIGN_DIR = { closer: "near", farther: "far", "no-change": "same", "gain-changed": "na", "room-changed": "na" };

/**
 * 前后对比的一项读数，压成一枚胶囊：短名、方向箭头、“现在减上次”的 dB。还没有可比的上次写占位“—”（虚线框）；
 * 增益调过、换过房间，或做了对比而这一项没比出来，写“无法比较”，原因放在悬停说明里。
 * 屏幕上是短名，读屏与悬停读到的是全名（带样本、频段的说明）加变化。
 */
function signChip(ctx, c, compared) {
    const { t } = ctx;
    const na = c.sign === "not-compared" && compared;
    const dir = na ? "na" : SIGN_DIR[c.sign] || "none";
    const state = t(`report.sign.${c.sign === "not-compared" && !compared ? "pending" : c.sign}`);
    const full = c.delta
        ? t("report.ev.say.d", { k: t(c.label), s: state, v: c.delta })
        : t("report.ev.say", { k: t(c.label), s: state });
    const shown = dir === "none" ? "—" : dir === "na" ? t("report.sign.not-compared") : null;
    return el(
        "span",
        { class: "ev", role: "listitem", data: { k: c.key, sign: c.sign, dir, tip: full } },
        el(
            "span",
            { class: "ev__vis", aria: { hidden: "true" } },
            el("span", { class: "ev__k", text: t(c.name, null, "nodes") }),
            dir === "none" ? null : ic(DIR_ICON[dir], 12),
            shown ? el("b", { class: "ev__sign", text: shown }) : null,
            c.delta ? el("b", { class: "ev__d sc-num", text: unitGap(t("report.sign.db", { v: c.delta })) }) : null,
        ),
        el("span", { class: "sr-only", text: full }),
    );
}

/**
 * 推荐距离：卡底一枚薄纱胶囊，左边“推荐 15 cm”，右边范围；“参考经验值”与整句放在悬停说明和读屏文字里。
 * 位置步的准备页与结果页用的是 flow-ui 的 recDistLine（整句加说明），这里另写一份短的，那边不受影响。
 */
function recPill(rec, ctx) {
    if (!rec) return null;
    const { t } = ctx;
    const full = t("report.dist.rec.full", { s: t(rec.key, rec.vars), note: t("flow.rd.note") });
    return el(
        "div",
        { class: "dist__rec", data: { part: "rec-dist", tip: full } },
        el(
            "span",
            { class: "dist__rec-vis", aria: { hidden: "true" } },
            ic("mic", 14),
            el("span", { text: t("report.dist.rec") }),
            el("b", { class: "sc-num", text: unitGap(t("report.dist.cm", { a: rec.vars.a })) }),
            rec.vars.min
                ? el("span", { class: "dist__rng sc-num", text: unitGap(t("report.dist.range", rec.vars)) })
                : null,
        ),
        el("span", { class: "sr-only", text: full }),
    );
}

/**
 * 示意的前后标尺：两端写近、远；“上次”是虚线小圈，“现在”是淡紫的珠子，标签直接写在点上，中间一条从上次指向现在的线。
 * 位置示意相对距离（按几项读数指向它挪一到三格），不是厘米数；方向不一致时只画上次、轨道调淡；没比过时是空轨道。整条是装饰，读屏不读。
 */
function distanceTrack(m, ctx) {
    const { t } = ctx;
    const moved = m.ghost !== null && m.pos !== null && m.pos !== m.ghost;
    const lo = moved ? Math.min(m.pos, m.ghost) : 0;
    const hi = moved ? Math.max(m.pos, m.ghost) : 0;
    const mark = (cls, p, key) =>
        el("i", { class: cls, style: { "--p": String(p) } }, el("span", { class: "dist__lb", text: t(key) }));
    return el(
        "div",
        {
            class: "dist__cmp",
            aria: { hidden: "true" },
            data: { part: "compare", dir: m.verdict.dir, off: m.compared ? null : "1", tip: t("report.dist.axis") },
        },
        el("span", { class: "dist__end", text: t("report.dist.near") }),
        el(
            "div",
            { class: "dist__track", data: { decor: "1" } },
            moved ? el("i", { class: "dist__mv", style: { "--a": String(lo), "--b": String(hi) } }) : null,
            m.ghost !== null ? mark("dist__ghost", m.ghost, "report.dist.last") : null,
            m.pos !== null ? mark("dist__mk", m.pos, "report.dist.now") : null,
        ),
        el("span", { class: "dist__end", text: t("report.dist.far") }),
    );
}

/**
 * 距离卡，结论先行：顶上一行是图标、结论词和一句很短的补充；下面是示意标尺、三项读数的胶囊，卡底是推荐距离。
 * 第一次可能离远了时右上角有琥珀小标签，结论下面多一行短提示（完整原句在悬停说明与读屏文字里）。
 * 屏幕上的字压短了，读屏不少：结论后面跟原来那一句读法，每项读数、推荐距离都有完整的隐藏文字。
 */
function distanceCard(m, ctx) {
    const { t } = ctx;
    const v = m.verdict;
    const pending = v.sub?.key === "report.dist.s.pending";
    // 读屏读完整的一句：比过的是原来那句读法，还没比的是“调整位置后请重测距离”；其余（未测试、无法比较）屏幕上的字已经完整
    const speech = m.compared ? say(t, m.read) : pending ? t("report.dist.compare-hint") : null;
    return el(
        "div",
        {
            class: "dist sc-glass",
            role: "group",
            aria: { label: t("report.dist.t") },
            // 卡里的悬停说明（标尺、读数、建议距离、提示）一律用薰衣草配方，在这里声明一次（见 shared/tooltip.js）
            data: {
                part: "distance",
                st: m.st,
                kind: m.kind,
                tone: m.hint ? "amber" : "gray",
                "tip-variant": "lavender",
            },
        },
        el(
            "div",
            { class: "dist__eb" },
            el("span", { class: "sc-eyebrow", text: t("report.dist.t") }),
            // 小标签的完整一句只放在悬停说明里：读屏从下面提示行的隐藏文字读到同一句，这里不再放一份，免得读两遍
            m.hint
                ? el(
                      "span",
                      {
                          class: "sc-pill",
                          data: { tone: "amber", part: "hint", tip: t("report.dist.hint-read") },
                      },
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
            { class: "dist__verdict", data: { part: "read", dir: v.dir } },
            el("span", { class: "dist__ic" }, ic(DIR_ICON[v.dir], 14)),
            el("b", { class: "dist__w", text: t(v.key) }),
            v.sub
                ? el("span", {
                      class: "dist__sub",
                      aria: speech ? { hidden: "true" } : null,
                      data: { part: pending ? "compare-hint" : null },
                      text: say(t, v.sub, "nodes"),
                  })
                : null,
            speech ? el("span", { class: "sr-only", text: speech }) : null,
        ),
        // 提示行占一个固定高度的槽：有没有提示，标尺与读数都从同一高度开始
        el(
            "div",
            { class: "dist__note" },
            m.hint
                ? el(
                      "p",
                      { class: "dist__hint", data: { tip: t("report.dist.hint-read") } },
                      el("span", { aria: { hidden: "true" }, text: t("report.dist.hint-line") }),
                      el("span", { class: "sr-only", text: t("report.dist.hint-read") }),
                  )
                : null,
        ),
        distanceTrack(m, ctx),
        el(
            "div",
            { class: "dist__list", role: "list" },
            m.signs.map((c) => signChip(ctx, c, m.compared)),
        ),
        recPill(m.rec, ctx),
    );
}

function changeCell(ctx, state) {
    const { t } = ctx;
    const label = { gain: "report.chg.gain", position: "report.chg.pos", room: "report.chg.room" };
    return el(
        "div",
        { class: "chg sc-glass", data: { part: "changes" } },
        el("span", { class: "sc-eyebrow", text: t("report.acts") }),
        // 点了之后弹确认窗（flow-main 的 reportChange）：写清记下了什么、哪些结果过期了；part 供关窗后把焦点还回这个按钮
        CHANGE_KINDS.map((k) => ghostBtn(ctx, label[k], () => ctx.reportChange(k), null, null, `change-${k}`)),
        ghostBtn(ctx, "report.copy", () => ctx.copy(copyText(state, t)), "copy"),
        state.phrase?.hasReference ? phraseEntry(ctx) : null,
    );
}

/**
 * 卡右上角的重测：只有图标（卡里没有放一行文字按钮的地方，英文的 D/R 卡与要再测的卡尤其挤），名字写在 aria-label 与悬停说明（data-tip）里：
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
            aria: { label },
            data: { glow: "1", part: "card-retest", card: card.id, step: r.step, tip: label },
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
        el("span", { text: ctx.t(sec > 0 ? "report.dir.card" : "report.dir.go", { n: sec }, "nodes") }),
    );
}

/** 结果是工程里存的上次结果时的页顶一行：测于何时（或哪几天）；之后动过什么，点“做了改动？”里对应的按钮再重测。 */
function restoredLine(m, ctx) {
    // 日期占位符里还含月份和介词，只有日期数字和时刻是读数。
    const date = (value) => {
        const fragment = document.createDocumentFragment();
        value.split(/(\d+(?::\d+)?)/).forEach((part, i) => fragment.append(i % 2 ? num(part) : part));
        return fragment;
    };
    const text = m.from
        ? ctx.t("report.restored.range", { from: date(m.from), to: date(m.to) }, "nodes")
        : m.when
          ? ctx.t("report.restored", { when: date(m.when) }, "nodes")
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
                "fix-warn": fix.warn ? "1" : null,
            },
        },
        restored ? restoredLine(restored, ctx) : null,
        bandwidth.length
            ? el(
                  "div",
                  { class: "rp__bandwidth", data: { part: "bandwidth-notice", tone: "amber" } },
                  ic("alert", 14),
                  el("span", {
                      text: bandwidth.flatMap(({ key, vars }, i) => [
                          ...(i ? ["\n"] : []),
                          ...ctx.t(key, vars, "nodes"),
                      ]),
                  }),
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

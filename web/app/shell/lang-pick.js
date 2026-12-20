// SPDX-License-Identifier: GPL-3.0-or-later
//
// 第一次打开时的选语言页：盖住整个外壳的一层。左边是品牌和三种语言各写一遍的标题，右边竖排三枚通栏按钮，
// 点哪一枚就用哪种语言进入；预选的那一枚（当前界面语言）是主按钮，打开时焦点就在它上面，按回车即进入。
//
// 为什么盖住整个外壳而不是开一个模态窗：这时界面语言可能是用户看不懂的，后面的页眉、步骤、说明
// 对他都是噪声，先只留一件事。三句标题和三枚按钮上的名字各用自己的语言写，不随当前界面语言变，
// 看不懂当前语言的人靠它认出自己的那一行。
//
// 什么时候出、选了之后做什么由外壳决定（shell-app.js）；这里只管这一层的结构、焦点和键盘：
//   - 上下方向键在三枚按钮间移动，Tab 也只在它们之间循环（焦点不离开这一层）；
//   - 回车、空格是按钮自带的行为；Esc 等于选预选的那一枚（不选就进不去，但也不该把人困住）；
//   - 打开期间外壳里其余的节点设为 inert，读屏与 Tab 都进不去；关闭时只撤掉这里设上的那些。
//
// 全程只用 DOM API，文字走词条。

import { el, makeT, svg } from "../../shared/dom.js";
import { LANGS } from "../../shared/i18n.js";
import { lockInert, unlockInert } from "../../shared/modal.js";

const ARROW = "M3 8h10M9 4l4 4-4 4";

/** 一句标题，用它自己的语言写。on 为真的是这一层的名字（最大的那一句，读屏报对话框时读它）。 */
function title(l, on) {
    return el(on ? "h1" : "p", {
        class: "lp__title",
        lang: l,
        id: on ? "lp-title" : undefined,
        data: { on },
        text: makeT(l)("shell.langpick.t"),
    });
}

/** 一枚语言按钮。primary 是预选的那一枚；sys 为真时挂“系统语言”小标。 */
function row(l, primary, sys, onPick) {
    const t = makeT(l);
    const name = el("span", { class: "lp__name", text: t("shell.langpick.name") });
    const badge = el("span", { class: "lp__sys", data: { part: "lang-pick-sys" }, text: t("shell.langpick.sys") });
    const arrow = svg(
        "svg",
        { class: "lp__arrow", viewBox: "0 0 16 16", "aria-hidden": "true" },
        svg("path", { d: ARROW }),
    );
    return el(
        "button",
        {
            type: "button",
            class: "lp__row",
            lang: l,
            data: { lang: l, primary, part: primary ? "lang-pick-go" : undefined },
            on: { click: () => onPick(l) },
        },
        name,
        sys ? badge : null,
        arrow,
    );
}

/**
 * @param {object} o
 * @param {HTMLElement} o.root 外壳根节点，这一层挂在它下面
 * @param {()=>Node} o.brand 建一份品牌标记（与页眉的同形）
 * @param {()=>(string|null)} o.systemLang 浏览器语言是三种界面语言之一时返回它，否则 null；
 *   它与预选语言一致时才挂“系统语言”小标
 * @param {(code: string)=>void} o.onPick 用户选了一种语言
 */
export function createLangPick(o) {
    const { root } = o;
    const doc = root.ownerDocument;
    let ov = null; // 打开期间的那一层
    let primary = null; // 打开期间预选的语言
    let locked = []; // 打开时由这里设上 inert 的节点
    let previousFocus = null;

    const rows = () => Array.from(ov.querySelectorAll("button[data-lang]"));
    const rowOf = (code) => rows().find((b) => b.getAttribute("data-lang") === code);

    function build() {
        // 预选语言的那一句排第一，另外两句按固定顺序跟在后面
        const order = [primary, ...LANGS.filter((l) => l !== primary)];
        // 系统语言不是这三种之一时预选的是英文，但那不是“系统语言”，不挂小标
        const sys = o.systemLang() === primary;
        const sub = el("p", {
            class: "lp__sub",
            id: "lp-sub",
            lang: primary,
            text: makeT(primary)("shell.langpick.sub"),
        });
        const left = el(
            "div",
            { class: "lp__left" },
            o.brand(),
            el(
                "div",
                { class: "lp__titles" },
                order.map((l) => title(l, l === primary)),
            ),
            sub,
        );
        // 按钮的顺序固定（中文、英文、法语），不随预选变：每一行总在同一个位置
        const card = el(
            "div",
            { class: "lp__card sc-glass" },
            LANGS.map((l) => row(l, l === primary, sys && l === primary, o.onPick)),
        );
        return el(
            "div",
            {
                class: "lp",
                role: "dialog",
                aria: { modal: "true", labelledby: "lp-title", describedby: "lp-sub" },
                data: { part: "lang-pick" },
            },
            [1, 2, 3].map((n) => el("i", { class: `sc-halo sc-halo--${n}`, data: { decor: "1" } })),
            el("div", { class: "lp__body" }, left, card),
        );
    }

    // 挂在 document 的捕获阶段：焦点落到空白处（点了这一层的空白）时方向键、回车与 Esc 照样有效，
    // 页面上别的全局按键处理在这一层打开期间也收不到这几个键
    function onKey(e) {
        // 组合键留给宿主和系统，只有 Shift+Tab 属于这里的焦点循环。
        if (!ov || e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && e.key !== "Tab")) return;
        // 焦点在按钮上时，回车归那枚按钮
        if (e.key === "Escape" || (e.key === "Enter" && !rows().includes(doc.activeElement))) {
            e.preventDefault();
            e.stopPropagation();
            o.onPick(primary);
            return;
        }
        let dir = 0;
        if (e.key === "ArrowDown") dir = 1;
        else if (e.key === "ArrowUp") dir = -1;
        else if (e.key === "Tab") dir = e.shiftKey ? -1 : 1;
        if (dir === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const list = rows();
        const i = list.indexOf(doc.activeElement);
        const next = i < 0 ? rowOf(primary) : list[(i + dir + list.length) % list.length];
        next.focus({ preventScroll: true });
    }

    /** 打开；已经打开时把预选换成 lang（界面语言在打开期间变了）。 */
    function open(lang) {
        if (ov && lang === primary) return;
        // 重建时焦点留在原来那种语言的按钮上；头一次打开给预选的那一枚
        const had = ov && ov.contains(doc.activeElement) ? doc.activeElement.getAttribute("data-lang") : null;
        const first = !ov;
        primary = lang;
        const next = build();
        if (ov) ov.replaceWith(next);
        else root.append(next);
        ov = next;
        if (first) {
            previousFocus = doc.activeElement;
            // 下层窗可能先关（例如缩放超时），已经 inert 的节点也要为选语言页再加一份锁。
            locked = Array.from(root.children).filter((n) => n !== ov);
            for (const n of locked) lockInert(n);
            doc.addEventListener("keydown", onKey, true);
        }
        (rowOf(had || primary) || rowOf(primary)).focus({ preventScroll: true });
    }

    function close() {
        if (!ov) return;
        doc.removeEventListener("keydown", onKey, true);
        ov.remove();
        ov = null;
        primary = null;
        for (const n of locked) unlockInert(n);
        locked = [];
        const back = previousFocus;
        previousFocus = null;
        return back;
    }

    return { open, close, isOpen: () => !!ov };
}

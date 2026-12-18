// SPDX-License-Identifier: GPL-3.0-or-later
//
// “做了调整？”的确认窗：报告页上点了“我调了增益 / 我挪了位置 / 我换了房间”，桥已把相关结果标成过期之后弹出，
// 写清记下了什么、哪些结果过期了，给两个按钮：现在重测这几项（走报告里“重测这几项”的同一条路），或者稍后。
// 正文用报告顶部卡现成的说法（report.fx.rs1 到 rs3），不另编一套；没有结果可过期时只说没有需要重测的。
// 壳子是 shared/modal.js：焦点进窗口里的主按钮，Esc 等于“稍后”，关闭后焦点回到点的那个按钮（页面重画过，按 returnTo 重新找）。
// 全程只用 DOM API，文字走词条。

import { el } from "../../shared/dom.js";
import { createModal } from "../../shared/modal.js";

/** 每种调整的标题与正文（词条键）：正文就是报告顶部卡写过的“哪些结果已过期”。 */
const BY_KIND = {
    gain: { title: "report.chg.t.gain", body: ["report.fx.rs1.h"] },
    position: { title: "report.chg.t.pos", body: ["report.fx.rs2.h", "report.fx.rs2.a2"] },
    room: { title: "report.chg.t.room", body: ["report.fx.rs3.h"] },
};

/**
 * @param {{host: HTMLElement, inert: HTMLElement[], t: Function, onRetest: (steps: string[]) => void,
 *   returnTo?: (kind: string) => (HTMLElement|null)}} o
 * @returns {{open: (kind: string, steps: string[]) => void, isShown: () => boolean}}
 */
export function createChangeDialog(o) {
    let kind = null;
    const modal = createModal({
        host: o.host,
        part: "change-dialog",
        width: 420,
        inert: o.inert,
        onEsc: () => modal.hide(),
        returnTo: () => (typeof o.returnTo === "function" ? o.returnTo(kind) : null),
        initialFocus: () =>
            modal.panel.querySelector("[data-part='change-now']") || modal.panel.querySelector("button"),
    });
    return {
        isShown: modal.isShown,
        /**
         * @param {string} k 调整的种类（ENUM_CHANGE_KIND）
         * @param {string[]} steps 这次调整让哪几步的结果过期（按步骤先后，已去掉没有结果的）
         */
        open(k, steps) {
            const by = BY_KIND[k];
            if (!by) return;
            kind = k;
            const t = o.t;
            const retest = steps.length > 0;
            const title = el("h2", { class: "sc-modal__title", id: "chg-title", text: t(by.title) });
            const body = el(
                "div",
                { class: "sc-modal__body", id: "chg-body", data: { part: "change-body" } },
                (retest ? by.body : ["report.chg.none"]).map((key) => el("p", { text: t(key) })),
            );
            const later = el("button", {
                type: "button",
                class: `sc-btn ${retest ? "sc-btn--dark" : "sc-btn--cta sc-btn--lg"}`,
                text: t(retest ? "report.chg.later" : "common.close"),
                data: { glow: "1", part: "change-later" },
                on: { click: () => modal.hide() },
            });
            const now = retest
                ? el("button", {
                      type: "button",
                      class: "sc-btn sc-btn--cta sc-btn--lg",
                      text: t("report.chg.now"),
                      data: { glow: "1", part: "change-now" },
                      on: {
                          click: () => {
                              // 先关窗（解除背景的 inert），再开始：开始后整窗换成测试中视图
                              modal.hide();
                              o.onRetest(steps);
                          },
                      },
                  })
                : null;
            modal.panel.setAttribute("aria-labelledby", "chg-title");
            modal.panel.setAttribute("aria-describedby", "chg-body");
            modal.panel.setAttribute("data-kind", k);
            modal.panel.replaceChildren(title, body, el("div", { class: "mc-modal__actions" }, later, now));
            modal.show();
        },
    };
}

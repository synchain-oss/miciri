// SPDX-License-Identifier: GPL-3.0-or-later
//
// 远距离模式：测试进行中整窗换成一整块不透明的语义色（紫=进行中，绿=成功，玫瑰红=重来），
// 站在 1.5 米外也看得清：指令 ≥ 48 px、念的字 ≥ 64 px（自然念的一整段放不下，39 px）、全宽电平条。
//
// 结构只在“形状”变了（颜色、有没有字、点、槽位……）时重建，倒计时、指令文字、点亮的点、槽位判定都只改文字和属性，
// 不重建节点：指令行是 aria-live=assertive，重建会让读屏把同一句话再念一遍。
// 电平条的数据来自 miciri.meters；只有在显示时才跑 rAF，隐藏后零开销。
// 手动分段：待开始时底栏是大的“开始”，进行中是“结束”和“还差什么”。“结束”收够之前是 aria-disabled（仍可聚焦，
// 键盘用户停在上面，够了直接按），点了不发桥。结构一变就把焦点放到这个按钮上，键盘按 Enter 或空格就能开始、结束。
// 方向步还有“回到上一个”（待开始与进行中都有，紧挨着主按钮）；收完停住时底栏是大的“完成”和“重测最后一个”。

import { clauseBreaks, el, unitGap } from "../../shared/dom.js";
import { withUnit } from "../../shared/numfmt.js";
import { advance, BAR_FLOOR, fmtDb, rest, ratio } from "../meter/meter-core.js";
import { slotEl, tv } from "./flow-ui.js";
import { ic } from "./icons.js";
import { STEP_KEY } from "./flow-core.js";

const SILENT_MS = 250;

const setText = (node, text) => {
    if (node && node.textContent !== text) node.replaceChildren(...clauseBreaks(text));
};
const setAttr = (node, name, value) => {
    if (node.getAttribute(name) !== value) node.setAttribute(name, value);
};

/**
 * @param {{host: HTMLElement, t: Function, getLang: Function, onCancel: Function, onStart?: Function, onEnd?: Function,
 *   onBack?: Function, onRedo?: Function, onFinish?: Function, onStop?: Function}} o
 *   t 是外壳的取词函数（切语言后自动取新语言）；onCancel 只在用户点“取消”时调用；
 *   onStart、onEnd 是手动分段的“开始”“结束”（“结束”只在收够最低量时调用）；
 *   onBack、onRedo、onFinish 是方向步的“回到上一个”“重测最后一个”“完成”；onStop 是参考句对照的“停止检查”
 */
export function createRemote(o) {
    const { host, t, getLang, onCancel } = o;
    const onStart = o.onStart || (() => {});
    const onEnd = o.onEnd || (() => {});
    const onBack = o.onBack || (() => {});
    const onRedo = o.onRedo || (() => {});
    const onFinish = o.onFinish || (() => {});
    const onStop = o.onStop || (() => {});
    let canEnd = false;
    const tr = (m) => (m ? t(m.key, tv(t, m.vars)) : "");
    // 轮询时只在整句变动后重建，避免反复触发读屏公告。
    const setMessage = (node, m) => {
        // 大字按标点折行（flow.css 的 keep-all）
        if (node && node.textContent !== tr(m))
            node.replaceChildren(...(m ? clauseBreaks(t(m.key, tv(t, m.vars), "nodes")) : []));
    };
    let shape = "";
    let refs = null;
    let lvl = rest();
    let target = { peak: -80 };
    let lastEvent = 0;
    let raf = 0;
    let last = 0;
    let shown = false;

    function build(m, zone) {
        const r = {};
        r.liq = el("i", { class: "rm__liq" });
        r.pk = el("i", { class: "rm__pk" });
        const barAttrs = {
            class: "rm__bar",
            role: "img",
            aria: { label: t("flow.rm.bar.aria") },
            data: { part: "bar" },
        };
        const bar = m.bar
            ? el(
                  "div",
                  {
                      ...barAttrs,
                      style: zone
                          ? {
                                "--zlo": ratio(zone.lo, BAR_FLOOR).toFixed(4),
                                "--zhi": ratio(zone.hi, BAR_FLOOR).toFixed(4),
                            }
                          : null,
                  },
                  r.liq,
                  r.pk,
                  zone ? el("i", { class: "rm__zone" }) : null,
              )
            : null;
        r.icon = m.icon ? el("div", { class: "rm__icon" }, ic(m.icon, 56)) : null;
        r.cmd = el("h2", { class: "rm__cmd", role: "status", aria: { live: "assertive" }, data: { part: "cmd" } });
        r.words = m.words
            ? el("p", {
                  class: m.wordsKind ? `rm__words rm__words--${m.wordsKind}` : "rm__words",
                  data: { part: "words" },
              })
            : null;
        r.keep = m.keep ? el("p", { class: "rm__sub rm__keep", data: { part: "keep" } }) : null;
        r.dots = m.dots
            ? el(
                  "div",
                  { class: "rm__dots", data: { part: "dots" } },
                  Array.from({ length: m.dots.total }, () =>
                      el("span", { class: "rm__dot", data: { on: "0", cur: "0" } }),
                  ),
              )
            : null;
        r.slots = m.slots
            ? el(
                  "div",
                  { class: m.slotsKind ? `rm__slots rm__slots--${m.slotsKind}` : "rm__slots", data: { part: "slots" } },
                  m.slots.map((s) => slotEl(s, { t })),
              )
            : null;
        r.sub = m.sub ? el("p", { class: "rm__sub", data: { part: "sub" } }) : null;
        r.sub2 = m.sub2 ? el("p", { class: "rm__sub", data: { part: "sub2" } }) : null;
        r.num =
            m.count != null && m.struct !== "success"
                ? el("span", { class: "rm__num", data: { part: "count" } })
                : null;
        r.aux = m.aux ? el("span", { class: "rm__aux", data: { part: "aux" } }) : null;
        const cnt =
            r.num || r.aux
                ? el(
                      "div",
                      { class: "rm__cnt" },
                      r.num,
                      r.num
                          ? el("span", {
                                class: m.unit ? "rm__unit" : "rm__unit rm__seconds",
                                text: tr(m.unit) || t("flow.rm.sec"),
                            })
                          : null,
                      r.aux,
                  )
                : null;
        const labels = m.bar
            ? el(
                  "div",
                  { class: "rm__bl", aria: { hidden: "true" } },
                  el("span", { style: { left: "0" }, text: unitGap(withUnit(fmtDb(BAR_FLOOR, 0), "dB")) }),
                  zone
                      ? el("span", {
                            style: { left: `${(ratio(zone.lo, BAR_FLOOR) * 100).toFixed(1)}%` },
                            class: "rm__target",
                            text: t("flow.rm.zone", { lo: fmtDb(zone.lo, 0), hi: fmtDb(zone.hi, 0) }, "nodes"),
                        })
                      : null,
                  el("span", { style: { right: "0" }, text: unitGap(withUnit("0", "dB")) }),
              )
            : null;
        r.need = m.need ? el("p", { class: "rm__need", id: "rm-need", data: { part: "need" } }) : null;
        r.go = m.go
            ? el("button", {
                  type: "button",
                  class: "sc-btn rm__go",
                  text: t("flow.rm.start"),
                  data: { glow: "1", part: "start" },
                  on: { click: () => onStart() },
              })
            : null;
        r.end = m.end
            ? el("button", {
                  type: "button",
                  class: "sc-btn rm__go rm__go--end",
                  text: t(m.end.key || "flow.rm.end"),
                  aria: { describedby: r.need ? "rm-need" : null },
                  data: { glow: "1", part: "end" },
                  on: {
                      click: () => {
                          if (canEnd) onEnd();
                      },
                  },
              })
            : null;
        const second = (show, key, part, click) =>
            show
                ? el("button", {
                      type: "button",
                      class: "sc-btn rm__cancel rm__second",
                      text: t(key),
                      data: { glow: "1", part },
                      on: { click },
                  })
                : null;
        r.finish = m.finish
            ? el("button", {
                  type: "button",
                  class: "sc-btn rm__go",
                  text: t("flow.rm.btn.finish"),
                  data: { glow: "1", part: "finish" },
                  on: { click: () => onFinish() },
              })
            : null;
        r.back = second(m.back, "flow.rm.btn.back", "back", () => onBack());
        r.redo = second(m.redo, "flow.rm.btn.redo", "redo", () => onRedo());
        r.stop = second(m.stop, "phrase.stop", "stop", () => onStop());
        const foot =
            m.struct === "success"
                ? null
                : el(
                      "div",
                      { class: "rm__foot" },
                      r.need,
                      r.go,
                      r.end,
                      r.finish,
                      r.back,
                      r.redo,
                      r.stop,
                      el("button", {
                          type: "button",
                          class: "sc-btn rm__cancel",
                          text: t("flow.rm.cancel"),
                          data: { glow: "1", part: "cancel" },
                          on: { click: () => onCancel() },
                      }),
                  );
        const root = el(
            "div",
            { class: "rm", role: "group", data: { rtone: m.tone, step: m.step, struct: m.struct } },
            el(
                "div",
                { class: "rm__top" },
                el("div", { class: "brand" }, ic("mark", 18), el("span", { class: "brand__name", text: "Miciri" })),
                (r.eb = m.stepNo || m.eyebrow ? el("span", { class: "rm__eb" }) : null),
            ),
            el("div", { class: "rm__mid" }, r.icon, r.cmd, r.words, r.keep, r.dots, r.slots, r.sub, r.sub2),
            cnt,
            bar,
            labels,
            foot,
        );
        r.root = root;
        host.replaceChildren(root);
        return r;
    }

    function patch(m) {
        setMessage(refs.cmd, m.cmd);
        if (refs.words) setText(refs.words, t(m.words, tv(t, m.wordsVars)));
        if (refs.sub) setMessage(refs.sub, m.sub);
        if (refs.sub2) setMessage(refs.sub2, m.sub2);
        if (refs.keep) setMessage(refs.keep, m.keep);
        if (refs.num) setText(refs.num, String(m.count));
        if (refs.aux) setMessage(refs.aux, m.aux);
        if (refs.need) setMessage(refs.need, m.need);
        canEnd = !!(m.end && m.end.can);
        if (refs.end) {
            setAttr(refs.end, "aria-disabled", canEnd ? "false" : "true");
            setAttr(refs.end, "data-ready", canEnd ? "1" : "0");
        }
        if (refs.eb)
            setMessage(
                refs.eb,
                m.eyebrow ?? { key: "flow.rm.step", vars: { name: t(`flow.step.${STEP_KEY[m.step]}`), n: m.stepNo } },
            );
        if (refs.dots && m.dots) {
            [...refs.dots.children].forEach((d, i) => {
                const on = i < m.dots.on ? "1" : "0";
                const cur = i + 1 === m.dots.cur ? "1" : "0";
                if (d.getAttribute("data-on") !== on) {
                    setAttr(d, "data-on", on);
                    d.replaceChildren(...(on === "1" ? [ic("check", 30)] : []));
                }
                setAttr(d, "data-cur", cur);
            });
        }
        if (refs.slots && m.slots) {
            [...refs.slots.children].forEach((node, i) => {
                if (node.getAttribute("data-s") !== m.slots[i]) node.replaceWith(slotEl(m.slots[i], { t }));
            });
        }
    }

    // ---- 电平条 ----
    function paintBar() {
        if (!refs || !refs.liq.isConnected) return;
        refs.liq.style.setProperty("--lv", `${(ratio(lvl.db, BAR_FLOOR) * 100).toFixed(2)}%`);
        refs.pk.style.setProperty("--pk", `${(ratio(lvl.peakDb, BAR_FLOOR) * 100).toFixed(2)}%`);
    }
    const frame = (ts) => {
        raf = 0;
        if (!shown || !refs || !refs.liq.isConnected) return;
        const dt = last ? Math.min(100, ts - last) : 16;
        last = ts;
        if (ts - lastEvent > SILENT_MS) target = { peak: -80 };
        lvl = advance(lvl, target.peak, dt);
        paintBar();
        // 显示期间一直跑：远距离模式下液面是主要反馈，且只在测试进行中显示
        raf = requestAnimationFrame(frame);
    };
    const kick = () => {
        if (shown && !raf && refs && refs.liq.isConnected) raf = requestAnimationFrame(frame);
    };

    return {
        /** @param {object|null} m remoteModel 的返回值；null 表示隐藏 */
        render(m, bands) {
            if (!m) {
                this.hide();
                return;
            }
            const zone =
                m.zone && bands && Number.isFinite(bands.tpQuietDbfs) && Number.isFinite(bands.tpLoudDbfs)
                    ? { lo: bands.tpQuietDbfs, hi: bands.tpLoudDbfs }
                    : null;
            const sig = JSON.stringify([
                getLang(),
                m.tone,
                m.step,
                m.struct,
                !!m.icon,
                !!m.words,
                m.wordsKind,
                m.dots && m.dots.total,
                m.slots && m.slots.length,
                m.slotsKind,
                !!m.sub,
                !!m.sub2,
                m.count != null,
                m.unit && m.unit.key,
                !!m.aux,
                !!m.bar,
                !!m.go,
                !!m.end,
                m.end && m.end.key,
                !!m.keep,
                !!m.eyebrow,
                !!m.back,
                !!m.finish,
                !!m.redo,
                !!m.stop,
                !!m.need,
                !!zone,
                zone && zone.lo,
                zone && zone.hi,
            ]);
            const rebuilt = sig !== shape || !refs || !refs.root.isConnected;
            if (rebuilt) {
                refs = build(m, zone);
                shape = sig;
            }
            patch(m);
            host.hidden = false;
            // 换了结构（待开始 ↔ 进行中、换了一段）：焦点放到这一段的主按钮上
            const main = refs.go || refs.end || refs.finish;
            if (rebuilt && main) main.focus({ preventScroll: true });
            if (!shown) {
                shown = true;
                lvl = rest();
                last = 0;
            }
            kick();
        },
        hide() {
            shown = false;
            shape = "";
            refs = null;
            host.hidden = true;
            host.replaceChildren();
            if (raf) cancelAnimationFrame(raf);
            raf = 0;
        },
        /** miciri.meters 的载荷：两路里取响的那路（远距离条只有一条）。液面和峰值线都按真峰值画，和左栏一致。 */
        setMeter(m) {
            if (!m) return;
            lastEvent = performance.now();
            const peak = Math.max(
                Number.isFinite(m.peakDbfsL) ? m.peakDbfsL : -80,
                Number.isFinite(m.peakDbfsR) ? m.peakDbfsR : -80,
            );
            target = { peak };
            kick();
        },
        get shown() {
            return shown;
        },
    };
}

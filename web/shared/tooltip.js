// SPDX-License-Identifier: GPL-3.0-or-later
//
// 悬停说明：界面自己画的提示框，替代元素的 title 属性。
//
// 为什么不用 title：title 的提示框由系统画（WebView2 里是白底灰框的小字），页面样式改不到，也不跟窗口缩放。
//
// 用法：元素写 data-tip="<文字>"，多行用 \n 隔开（样式里 white-space: pre-line 按行显示）。
//   - document 上单一委托，不给每个元素挂监听；整页只有一个提示框，挂在 body 下，position: fixed，
//     不会被卡片的 overflow 裁掉，层级在外壳的所有面板与弹窗之上。
//   - 鼠标停 300 ms 出现；已经有一个开着时，挪到另一个带提示的元素上立刻换。
//   - 可聚焦的元素在 :focus-visible 时立刻出现（鼠标点出来的焦点不算）。
//   - 鼠标离开、失焦、Esc、滚轮、按下鼠标、窗口失焦、窗口改尺寸时消失；
//     目标被重画、从 DOM 里拿掉、被藏起来（hidden、class、style 都算，目标自己或祖先被藏都一样），
//     或 data-tip 被删掉、清空时也消失（只在开着或等着出现时观察 DOM）；等着出现的那 300 ms 里这样也不出框。
//   - 滚动：鼠标出来的消失；键盘出来的跟着目标重新定位，目标滚出视口才消失（见 onScroll）。
//   - 开着时页面重排把目标挤到别处（上方插进一块内容之类），框跟着重新定位。
//     hidden 的切换在哪个元素上都检查：目标里的图标切换 hidden，目标变宽变窄，框跟着挪，目标塌掉就收。
//     style、class 的变动只在发生在目标自己或它的祖先上时才检查：电平表之类的元素每帧都在改 style，
//     不为它们各做一次布局查询；兄弟元素只改了 style、class（没有增删节点，也没切换 hidden）而把目标挤开，框不会跟着动。
//   - 等着出现时 data-tip 被清空又补回：补回之后要等指针再进入（包括移到目标的子元素上）才重新排队出框，
//     原地不动不会自己出来。
//
// 配方：默认墨色（ink）。目标外层某个容器声明了 data-tip-variant="lavender"（报告页距离卡）就换薰衣草，
// 容器里的每个提示都算，不用逐个元素标。框上写 data-variant，样式（连同小三角的颜色）见 shell-glass.css。
//
// 对准：鼠标触发时，框与小三角对准鼠标进入目标那一刻的横坐标（夹在目标左右之间），之后不跟着鼠标走；
// 宽的目标（标尺、整条警告条）上，框出现在鼠标附近而不是远处的中点。键盘触发时对准目标中心。
//
// 读屏：提示框加 aria-hidden，读屏看不到它，所以也不标 role=tooltip，不给目标加 aria-describedby。
// 完整说明由元素自己交给读屏：按钮写在 aria-label 里，其余放一份视觉隐藏（sr-only）的文字。
// 框里那句只是同一句的可见版本，让读屏再读到就重复了。
//
// 缩放：外壳用 CSS zoom 缩放（shell-fit.js）。提示框在外壳之外，不继承那个 zoom，所以给它设同一个倍率，
// 字号、内边距、圆角跟着界面一起放大缩小。目标的 getBoundingClientRect 与视口尺寸是缩放后的视口坐标，
// 而提示框自己的 left、top 会再被它的 zoom 乘一次，所以写进样式前除以倍率。
// 旧 rect 语义的系统上外壳缩放锁在 1（见 hit.js），倍率恒为 1，两种语义逐字相同。
//
// 模块顶层没有副作用；installTooltip 被调用时才挂监听。placeTip 是纯函数，Node 里可直接断言。

import { shellFitFactor } from "./shell-fit.js";

/** 带提示的元素的选择器。 */
export const TIP_SELECTOR = "[data-tip]";
/** 鼠标停多久出现（毫秒）。 */
export const TIP_DELAY_MS = 300;
/** 框与目标之间、框与窗口边之间的距离（设计 px，随缩放倍率换算）。 */
export const TIP_GAP_PX = 8;
/**
 * 小三角中心离框左右边缘的最近距离（设计 px）：两种配方共用，按圆角大的那种算，
 * 圆角 10 加三角半宽约 7，再留 1。框被窗口边挡住、挪进来时，三角仍尽量对准，但不会跑到圆角上。
 */
export const TIP_ARROW_INSET_PX = 18;
/** 框上 data-variant 的取值；容器上写了别的值一律按第一个（墨色）。 */
export const TIP_VARIANTS = ["ink", "lavender"];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

/**
 * 提示框的位置，纯几何（一律视口坐标，单位与 getBoundingClientRect 相同）。
 *
 * 默认在目标上方居中；上方放不下（框顶会越过窗口上边距）就翻到下方。两边都放不下时放在空间大的一边，
 * 再整体夹进窗口。左右贴着窗口边时框整体往里挪，离窗口边至少 edge；框比可用宽度还宽时贴左边距。
 * 对准的横坐标默认是目标中心；给了 o.x（鼠标进入时的横坐标）就对准它，先夹进目标的左右两边之间。
 * 框以它为中心，小三角的横坐标（相对框左缘）对准它，夹在 [inset, 框宽 − inset] 之内。
 *
 * @param {{left:number, top:number, right:number, bottom:number}} anchor 目标的矩形
 * @param {{w:number, h:number}} size 提示框的尺寸
 * @param {{w:number, h:number}} view 视口尺寸
 * @param {{gap?:number, edge?:number, inset?:number, x?:number|null}} [o]
 * @returns {{left:number, top:number, side:"top"|"bottom", arrowX:number}}
 */
export function placeTip(anchor, size, view, o = {}) {
    const gap = o.gap ?? TIP_GAP_PX;
    const edge = o.edge ?? TIP_GAP_PX;
    const inset = o.inset ?? TIP_ARROW_INSET_PX;
    const cx = Number.isFinite(o.x) ? clamp(o.x, anchor.left, anchor.right) : (anchor.left + anchor.right) / 2;
    const above = anchor.top - gap - size.h;
    const below = anchor.bottom + gap;
    let side = "top";
    if (above < edge) {
        const fitsBelow = below + size.h <= view.h - edge;
        // 下方放得下就翻下去；两边都放不下时留在空间大的一边
        if (fitsBelow || view.h - anchor.bottom > anchor.top) side = "bottom";
    }
    const top = clamp(side === "top" ? above : below, edge, Math.max(edge, view.h - edge - size.h));
    const left = clamp(cx - size.w / 2, edge, Math.max(edge, view.w - edge - size.w));
    const arrowX = clamp(cx - left, Math.min(inset, size.w / 2), Math.max(size.w - inset, size.w / 2));
    return { left, top, side, arrowX };
}

/** 节点所在的带提示元素；文字节点取它的父元素。没有、或提示文字为空时返回 null。 */
function anchorOf(node) {
    const elm = node && node.nodeType === 1 ? node : node && node.parentElement;
    const a = elm && typeof elm.closest === "function" ? elm.closest(TIP_SELECTOR) : null;
    return a && a.getAttribute("data-tip") ? a : null;
}

/** 元素是否处在 :focus-visible（不认这个伪类的旧引擎一律当否）。 */
function focusVisible(node) {
    try {
        return !!node && typeof node.matches === "function" && node.matches(":focus-visible");
    } catch {
        return false;
    }
}

/**
 * 安装提示框，返回卸载函数。同一个文档重复安装是无害的：先卸掉上一次的。
 * @param {Document} [doc] 缺省取 globalThis.document
 * @param {() => number} [zoomOf] 倍率来源，缺省取 shellFitFactor；测试里可以注入
 * @returns {() => void}
 */
export function installTooltip(doc = globalThis.document, zoomOf = shellFitFactor) {
    if (!doc || !doc.body) return () => {};
    if (doc.__mcTipOff) doc.__mcTipOff();
    const win = doc.defaultView || globalThis;

    const text = doc.createElement("span");
    text.className = "sc-tip__text";
    const tip = doc.createElement("div");
    tip.id = "sc-tip";
    tip.className = "sc-tip";
    tip.setAttribute("aria-hidden", "true");
    tip.setAttribute("data-part", "tooltip");
    tip.setAttribute("data-variant", TIP_VARIANTS[0]);
    tip.hidden = true;
    tip.append(text);
    doc.body.append(tip);

    let shown = null; // 提示框此刻属于哪个元素
    let via = null; // 它是怎么出来的："pointer" 或 "focus"
    let shownX = null; // 对准的横坐标：鼠标进入目标时的 clientX；键盘出来的为 null，对准中心
    let placedAt = null; // 上次定位时目标的矩形 [left, top, right, bottom]
    let hovered = null; // 指针此刻停在哪个带提示的元素上
    let pending = null; // 等着出现的元素
    let timer = 0;
    let watching = false;

    const observer = typeof win.MutationObserver === "function" ? new win.MutationObserver(onMutate) : null;
    function watch(on) {
        if (!observer || on === watching) return;
        watching = on;
        if (on)
            observer.observe(doc.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ["data-tip", "hidden", "style", "class"],
            });
        else observer.disconnect();
    }

    function cancel() {
        if (timer) win.clearTimeout(timer);
        timer = 0;
        pending = null;
        if (!shown) watch(false);
    }

    function hide() {
        cancel();
        shown = null;
        via = null;
        shownX = null;
        placedAt = null;
        if (!tip.hidden) tip.hidden = true;
        watch(false);
    }

    /** 目标还在页面上、看得见：已经拿掉、藏起来（display:none）的不再给它出框。 */
    const alive = (a) => !!a && a.isConnected && a.getClientRects().length > 0;

    const viewOf = () => {
        const de = doc.documentElement;
        return { w: de.clientWidth || win.innerWidth, h: de.clientHeight || win.innerHeight };
    };

    /** 目标至少有一部分在视口里。 */
    function inView(a) {
        const r = a.getBoundingClientRect();
        const v = viewOf();
        return r.bottom > 0 && r.right > 0 && r.top < v.h && r.left < v.w;
    }

    /** 目标的矩形与上次定位时不同：被页面重排挤开了，或滚动了。 */
    function moved(a) {
        const r = a.getBoundingClientRect();
        const p = placedAt;
        return !p || r.left !== p[0] || r.top !== p[1] || r.right !== p[2] || r.bottom !== p[3];
    }

    // 只写提示框自己的 style、hidden 与 data-side：这些会被 DOM 观察记下（观察的属性含 style、hidden），
    // 但提示框里的变动在 onMutate 里一律排除（relevant），所以在 onMutate 里调它不会自己触发自己
    function place(a, x) {
        const f = zoomOf() || 1;
        tip.style.zoom = String(f);
        // 先放在左上角量尺寸：放在右边缘附近量，可用宽度变窄，量出来的框会被提前折行
        tip.style.left = "0px";
        tip.style.top = "0px";
        tip.hidden = false;
        const box = tip.getBoundingClientRect();
        const ar = a.getBoundingClientRect();
        placedAt = [ar.left, ar.top, ar.right, ar.bottom];
        const p = placeTip(ar, { w: box.width, h: box.height }, viewOf(), {
            gap: TIP_GAP_PX * f,
            edge: TIP_GAP_PX * f,
            inset: TIP_ARROW_INSET_PX * f,
            x,
        });
        tip.style.left = `${(p.left / f).toFixed(2)}px`;
        tip.style.top = `${(p.top / f).toFixed(2)}px`;
        tip.style.setProperty("--tip-ax", `${(p.arrowX / f).toFixed(2)}px`);
        tip.setAttribute("data-side", p.side);
    }

    /** 目标用哪种配方：看最近的、声明了 data-tip-variant 的祖先（含自己）。 */
    function variantOf(a) {
        const v = a.closest("[data-tip-variant]")?.getAttribute("data-tip-variant");
        return TIP_VARIANTS.includes(v) ? v : TIP_VARIANTS[0];
    }

    function show(a, how, x = null) {
        if (timer) win.clearTimeout(timer);
        timer = 0;
        pending = null;
        // 等待期间目标被拿掉、藏起来，或 data-tip 被删空：不出框（出了也只是一个只有小三角的空框）
        if (!alive(a) || !a.getAttribute("data-tip")) {
            hide();
            return;
        }
        shown = a;
        via = how;
        shownX = x;
        text.textContent = a.getAttribute("data-tip");
        // 配方与深色面要在量尺寸之前定下来：两种配方的字号、内边距不同
        tip.setAttribute("data-variant", variantOf(a));
        // 目标在深色面上时，框换成深色面上的版本（见 shell-glass.css）
        if (a.closest(".dk")) tip.setAttribute("data-on", "dark");
        else tip.removeAttribute("data-on");
        place(a, x);
        watch(true);
    }

    function schedule(a, x) {
        cancel();
        pending = a;
        watch(true);
        timer = win.setTimeout(() => {
            timer = 0;
            if (pending === a) show(a, "pointer", x);
        }, TIP_DELAY_MS);
    }

    /**
     * 这条变动记录是否可能影响提示框：提示框自己的变动不算（place 写自己的 style 也在此排除，不会循环）；
     * 子节点增删照旧都算（目标被拿掉、被重画、上方插进内容）；hidden 的切换在哪个元素上都算——
     * 目标里的图标切换 hidden 会让目标变宽、变窄甚至塌掉，框要跟着挪或收起，目标的后代也不能漏；
     * style、class 的变动只看目标本身或它的祖先：电平表这类元素每帧都在改 style，
     * 与目标无关的 style、class 变动不值得为它做一次布局查询。
     */
    function relevant(r) {
        if (tip.contains(r.target)) return false;
        if (r.type !== "attributes" || r.attributeName === "hidden") return true;
        return (!!shown && r.target.contains(shown)) || (!!pending && r.target.contains(pending));
    }

    function onMutate(records) {
        if (!records.some(relevant)) return;
        if (pending) {
            // 等着出现时文字没了：取消等待，同时忘掉“指针停在它上面”。不然补回文字后指针还在这个元素里
            //（包括移到它的子元素上），onOver 里 a === hovered 会提前返回，不会重新排队，要离开再进入才行。
            // 置空之后，指针下一次进入它（或移到它的子元素上）就重新排队，横坐标记在这一次进入；
            // 原地不动则不会自己出来，因为没有新的 pointerover。
            if (!pending.getAttribute("data-tip")) {
                hovered = null;
                cancel();
            } else if (!alive(pending)) cancel();
        }
        if (!shown) return;
        const next = shown.getAttribute("data-tip");
        if (!next || !alive(shown)) hide();
        else if (next !== text.textContent) show(shown, via, shownX);
        // 文字没变、目标还在，但被挤到了别处：框跟着重新定位，仍对准原来的横坐标。
        // 没挪就不动框：电平读数这类高频更新也会走到这里，不必每次都重写框的样式
        else if (moved(shown)) place(shown, shownX);
    }

    // 滚动：鼠标出来的收起。键盘出来的不收：Tab 到视口外的元素时，浏览器在 focusin 之后才把它滚进视口，
    // 那次滚动不能把刚出来的框收掉。框跟着目标重新定位；目标整个滚出视口才收起。
    function onScroll() {
        if (via !== "focus") hide();
        else if (!alive(shown) || !inView(shown)) hide();
        else if (moved(shown)) place(shown, shownX);
    }

    // 只在进入一个新的带提示元素时记下横坐标；在同一个元素里挪（包括挪到它的子元素上）不更新
    function onOver(e) {
        if (e.pointerType === "touch") return;
        const a = anchorOf(e.target);
        if (a === hovered) return;
        hovered = a;
        if (!a) {
            cancel();
            if (via === "pointer") hide();
        } else if (shown) show(a, "pointer", e.clientX);
        else schedule(a, e.clientX);
    }

    // 指针离开整个文档时不会再有 pointerover：relatedTarget 为空就在这里收
    function onOut(e) {
        if (e.relatedTarget) return;
        hovered = null;
        cancel();
        if (via === "pointer") hide();
    }

    function onFocusIn(e) {
        const a = anchorOf(e.target);
        if (a && focusVisible(e.target)) show(a, "focus");
    }

    function onFocusOut(e) {
        if (via === "focus" && !(shown && e.relatedTarget && shown.contains(e.relatedTarget))) hide();
    }

    // Esc 只收提示框，不拦下这个键：弹窗、菜单照常收到它
    const onKey = (e) => {
        if (e.key === "Escape") hide();
    };

    const capture = { capture: true, passive: true };
    const listeners = [
        [doc, "pointerover", onOver, { passive: true }],
        [doc, "pointerout", onOut, { passive: true }],
        [doc, "focusin", onFocusIn, undefined],
        [doc, "focusout", onFocusOut, undefined],
        [doc, "keydown", onKey, true],
        [doc, "pointerdown", hide, capture],
        [doc, "scroll", onScroll, capture],
        [doc, "wheel", hide, capture],
        [win, "blur", hide, undefined],
        [win, "resize", hide, undefined],
    ];
    for (const [t, ev, fn, opt] of listeners) t.addEventListener(ev, fn, opt);

    const off = () => {
        for (const [t, ev, fn, opt] of listeners) t.removeEventListener(ev, fn, opt);
        hide();
        tip.remove();
        doc.__mcTipOff = null;
    };
    doc.__mcTipOff = off;
    return off;
}

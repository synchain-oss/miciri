// SPDX-License-Identifier: GPL-3.0-or-later
//
// 外壳：设计盒里的页眉、左栏与主区的挂载点、页脚、模态层与提示条，以及窗口缩放和语言。
// 只做外壳和共享组件；步骤条、测试面板、叠卡和报告由后面的页面往挂载点里填。
//
// 数据流：原生推 miciri.state（完整快照，整体替换），外壳只读；用户操作经桥回到原生，
// 界面不自己改状态，只对语言做乐观更新（失败回退）。缩放档位以快照里的 uiScale 为准。
//
// 挂载点（createShell 的返回值 regions）：header、steps（页眉中间的空位）、left、main、footer、
// layers.{detail,modal,tour,toast}。状态订阅：onState(cb)，登记时若已有快照会立刻回调一次。
//
// 第一次打开（快照的 langChosen 为假）时先出选语言页，盖住整个外壳；选完在外壳根上派发 miciri:lang-picked，
// 等着它的页面（首次启动的指南）这时才接着往下走。langPickOpen() 供它们判断这一层是否还开着。
//
// 全程只用 DOM API，文字走 textContent 或词条，不拼 HTML。

import { BRIDGE_API_VERSION } from "../../shared/bridge-api.js";
import { DESIGN } from "../../shared/design-box.js";
import { el, makeT, svg } from "../../shared/dom.js";
import { installGlow } from "../../shared/glow.js";
import { installTooltip } from "../../shared/tooltip.js";
import { decimal, setNumberLocale } from "../../shared/numfmt.js";
import { applyI18n, installDicts, LANGS } from "../../shared/i18n.js";
import { createModal } from "../../shared/modal.js";
import { installMenu } from "../../shared/menu.js";
import { createToast } from "../../shared/toast.js";
import { createScaleUi } from "../../shared/scale-ui.js";
import { createScaleConfirm } from "../../shared/shell-scale-confirm.js";
import { enforceZoomLock, installShellFit, zoomLocked } from "../../shared/shell-fit.js";
import { createLangPick } from "./lang-pick.js";
import strings from "./shell-strings.js";
import commonStrings from "../../shared/strings-common.js";

/** 页脚显示的版本号；打包时由发布流程替换。 */
export const SHELL_VERSION = "0.1.0";
const CONTACT = "contact@synchain.ca";
const MARK =
    "M8 2.2a2.5 2.5 0 0 1 2.5 2.5v3.2a2.5 2.5 0 0 1-5 0V4.7A2.5 2.5 0 0 1 8 2.2z|M3.7 8.4a4.3 4.3 0 0 0 8.6 0|M8 12.7V16|M15.8 6.7L9.8 12.7";
const HELP = "M6.5 6.9a2.6 2.6 0 1 1 4 2.2c-.9.6-1.5 1.1-1.5 2.2|M9 13.7h.01";

/** 18×18 画布上的描边图标，路径用竖线分段。 */
function icon(paths, size) {
    return svg(
        "svg",
        {
            viewBox: "0 0 18 18",
            width: size,
            height: size,
            fill: "none",
            "stroke-width": "1.6",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "aria-hidden": "true",
        },
        paths.split("|").map((d) => svg("path", { d })),
    );
}

/** 开窗前（还没有快照）的语言：跟浏览器语言，中文与法语各认一种，其余英文。 */
export function defaultLang(win) {
    const nav = ((win && win.navigator && win.navigator.language) || "").toLowerCase();
    if (nav.startsWith("zh")) return "zh";
    return nav.startsWith("fr") ? "fr" : "en";
}

/**
 * 浏览器语言是不是三种界面语言之一：是就返回它，不是返回 null。
 * defaultLang 把其余语言都归到英文，分不出“系统就是英文”和“系统是别的语言、退到英文”；
 * 选语言页的“系统语言”小标只在前一种情况下挂，所以另要这一个。只看主语言子标签（zh-Hans-CN 是 zh）。
 */
export function systemLang(win) {
    const nav = ((win && win.navigator && win.navigator.language) || "").toLowerCase();
    const tag = nav.split("-")[0];
    return LANGS.includes(tag) ? tag : null;
}

/** 语言开关上的字：各语言用自己的名字，英文与法语用大写缩写以保持窄位。 */
const LANG_LABEL = { zh: "中文", en: "EN", fr: "FR" };

/**
 * @param {{bridge: object, doc?: Document, win?: Window}} o
 * @returns 外壳对象，见文件头
 */
export function createShell(o) {
    const { bridge } = o;
    const doc = o.doc || document;
    const win = o.win || doc.defaultView;
    installDicts(commonStrings, strings);

    let lang = defaultLang(win);
    let nativeLang = lang;
    let pendingLang = null;
    let langRequest = 0;
    let state = null;
    const listeners = new Set();
    let t = makeT(lang);

    // 最近一次操作是不是键盘：翻页后脚本把焦点交给整页（叠卡、报告、录音），整页的焦点框只在这时画。
    // 不能只靠 :focus-visible：macOS 的 WebKit 里点按钮不给按钮焦点，之后脚本移过去的焦点一律算“可见”，用鼠标也会画出框
    win.addEventListener("keydown", () => doc.documentElement.setAttribute("data-keys", ""), true);
    win.addEventListener("pointerdown", () => doc.documentElement.removeAttribute("data-keys"), true);

    // ---- 骨架 ----
    const root = doc.getElementById("shell");
    const stepsSlot = el("div", { id: "steps", class: "mc-steps", data: { part: "steps" } });
    const langButtons = LANGS.map((l) =>
        el("button", {
            type: "button",
            class: "sc-seg__item",
            data: { lang: l, glow: "1" },
            text: LANG_LABEL[l],
            on: { click: () => chooseLang(l) },
        }),
    );
    // 品牌标记：页眉一份，选语言页再建一份（那一层盖住了页眉）
    const brand = () =>
        el(
            "div",
            { class: "brand" },
            icon(MARK, 18),
            el("span", { class: "brand__name", text: "Miciri" }),
            // 日文名“見切り”（Miciri 名字的来源）：lang="ja" 让汉字按日文字形排
            el("span", { class: "brand__cn", lang: "ja", text: "見切り" }),
        );
    const header = el(
        "header",
        { id: "hdr", class: "hdr", data: { part: "header" } },
        brand(),
        stepsSlot,
        el("div", { class: "sc-seg lang", role: "group", data: { "t-aria": "shell.lang.aria" } }, langButtons),
    );
    const left = el("section", { id: "lcol", class: "lcol", data: { part: "left" } });
    const main = el("main", { id: "main", class: "main", data: { part: "main" } });

    const scaleBtn = el("button", {
        type: "button",
        class: "sc-select",
        id: "scale-btn",
        data: { glow: "1", part: "scale-button" },
    });
    const scaleWrap = el("div", { class: "scalesel" }, scaleBtn);
    const versionBtn = el("button", {
        type: "button",
        class: "ver",
        data: { glow: "1", part: "version" },
        on: { click: () => openAbout() },
    });
    const helpBtn = el(
        "button",
        {
            type: "button",
            class: "help",
            data: { glow: "1", part: "help", "t-aria": "shell.help.aria" },
            on: { click: () => root.dispatchEvent(new CustomEvent("miciri:help", { bubbles: true })) },
        },
        icon(HELP, 13),
    );
    // 旧 rect 语义的系统上缩放锁在 100%，这行提示在安装 shell-fit 之后按判定结果显示
    const lockHint = el("span", {
        class: "ftr__lock",
        hidden: true,
        data: { part: "scale-lock" },
    });
    const footer = el(
        "footer",
        { id: "ftr", class: "ftr", data: { part: "footer" } },
        el("span", { class: "ftr__hint", data: { t: "shell.hint" } }),
        el("div", { class: "ftr__right" }, lockHint, scaleWrap, versionBtn, helpBtn),
    );

    const layers = {
        detail: el("div", { id: "layer-detail", class: "layer" }),
        modal: el("div", { id: "layer-modal", class: "layer" }),
        tour: el("div", { id: "layer-tour", class: "layer" }),
        toast: el("div", { id: "layer-toast", class: "layer" }),
    };
    root.append(
        ...[1, 2, 3].map((n) => el("i", { class: `sc-halo sc-halo--${n}`, data: { decor: "1" } })),
        header,
        left,
        main,
        footer,
        ...Object.values(layers),
    );

    // ---- 提示条：一次一条，4 秒消失 ----
    const toast = createToast({ host: layers.toast, timers: win });
    const showToast = (key, tone = "red") => toast.show({ key, tone, t });

    // ---- 缩放：档位下拉、10 秒确认回退 ----
    const bgNodes = [header, left, main];
    const errKey = (e) => (e && e.reason === "scale-locked" ? "shell.err.scaleLocked" : "shell.err.generic");
    // 回执 ok:false 在这里变成提示条；抛错（比如原生侧还没登记这个函数）继续往外抛，由调用方的 catch 收尾。
    // 保存和回退都在确认窗关闭之后才发桥调用，失败时用户只能靠提示条知道，所以两条路都必须接住。
    const receipt = (r) => {
        if (r && r.ok === false) showToast(errKey(r));
        return r;
    };
    const scaleBridge = {
        setUiScale: async (f) => receipt(await bridge.setUiScale(f)),
        commitUiScale: async () => receipt(await bridge.commitUiScale()),
    };
    const bridgeFailed = () => showToast("shell.err.generic");
    const confirm = createScaleConfirm({
        host: layers.modal,
        inert: bgNodes,
        returnTo: () => scaleBtn,
        onKeep: () => scaleUi.keep().catch(bridgeFailed),
        onCancel: () => scaleUi.revert().catch(bridgeFailed),
    });
    const currentScale = () => (state && Number.isFinite(state.uiScale) && state.uiScale > 0 ? state.uiScale : 1);
    const scaleUi = createScaleUi({
        role: "shell",
        bridge: scaleBridge,
        getScale: currentScale,
        getScreen: () => ({ availWidth: win.screen.availWidth, availHeight: win.screen.availHeight }),
        onChange: (s) => {
            // 确认期间页脚抬到遮罩之上，缩放钮仍可点；再选档只重置倒计时
            root.setAttribute("data-keep-ftr", s.confirming ? "1" : "0");
            confirm.update({ ...s, t });
        },
        onError: bridgeFailed,
    });
    installMenu({
        btn: scaleBtn,
        wrap: scaleWrap,
        part: "scale-menu",
        align: "right",
        items: () =>
            scaleUi.options().map((opt) => ({
                id: String(opt.factor),
                label: `${decimal(String(opt.factor))}×`,
                note: opt.titleKey ? t(opt.titleKey) : undefined,
                selected: opt.factor === currentScale(),
                disabled: opt.disabled,
            })),
        onPick: (id) => {
            scaleUi.preview(Number(id));
        },
    });
    win.addEventListener("pagehide", () => scaleUi.pagehide());

    // ---- 关于窗 ----
    const aboutTitle = el("h2", { class: "sc-modal__title", id: "about-title", data: { t: "about.title" } });
    const aboutClose = el("button", {
        type: "button",
        class: "sc-btn sc-btn--cta sc-btn--lg",
        data: { glow: "1", t: "common.close" },
        on: { click: () => about.hide() },
    });
    const aboutLicense = el("button", {
        type: "button",
        class: "sc-btn sc-btn--dark",
        data: { glow: "1", t: "about.license" },
        on: { click: () => openLicense() },
    });
    const about = createModal({
        host: layers.modal,
        part: "about",
        width: 420,
        inert: bgNodes.concat([footer]),
        onEsc: () => about.hide(),
        returnTo: () => versionBtn,
        initialFocus: () => aboutClose,
    });
    // 联系行整句走词条（标点随语言），邮箱作占位符填入
    const aboutContact = el("p", { class: "sc-modal__body", data: { part: "about-contact" } });
    about.panel.setAttribute("aria-labelledby", aboutTitle.id);
    about.panel.append(
        aboutTitle,
        el("p", { class: "sc-modal__body", data: { t: "about.body" } }),
        el("p", { class: "sc-modal__body", data: { part: "about-copyright", t: "about.copyright" } }),
        el("p", { class: "sc-modal__body", data: { t: "about.gpl" } }),
        aboutContact,
        el("div", { class: "mc-modal__actions" }, aboutLicense, aboutClose),
    );
    function openAbout() {
        about.show();
    }
    // 桥上没有这个函数（原生侧还没登记）、调用抛错或回执 ok:false，都要让用户知道，不留未处理的 rejection
    function openLicense() {
        if (typeof bridge.showLicense !== "function") {
            showToast("shell.err.generic");
            return;
        }
        Promise.resolve()
            .then(() => bridge.showLicense())
            .then(receipt)
            .catch(bridgeFailed);
    }

    // ---- 渲染 ----
    function render() {
        setNumberLocale(lang);
        t = makeT(lang);
        applyI18n(root, lang);
        for (const b of langButtons) b.setAttribute("aria-pressed", String(b.getAttribute("data-lang") === lang));
        // 带可见文字的按钮，无障碍名称要包含可见文字（语音控制按可见标签点按钮，WCAG 2.5.3），所以这两个钮手写 aria-label
        const scaleText = `${decimal(String(currentScale()))}×`;
        scaleBtn.replaceChildren(el("span", { class: "sc-num", text: scaleText }));
        scaleBtn.setAttribute("aria-label", `${t("shell.scale.aria")} ${scaleText}`);
        lockHint.replaceChildren(...t("common.scale.lockedLegacy", null, "nodes"));
        versionBtn.replaceChildren(...t("shell.version", { v: SHELL_VERSION }, "nodes"));
        versionBtn.setAttribute("aria-label", t("shell.about.aria", { v: SHELL_VERSION }));
        aboutContact.textContent = t("about.contact", { mail: CONTACT });
    }

    function notifyState() {
        if (state) for (const cb of listeners) cb(state);
    }

    function chooseLang(code) {
        if (code !== lang) return changeLang(code);
    }

    async function changeLang(code, firstPick = false) {
        const request = ++langRequest;
        pendingLang = code;
        lang = code;
        render();
        // 先让步骤条、主区、左栏和已打开的指南重画，再撤下选语言页，避免同屏混语。
        notifyState();
        if (firstPick) closeLangPick();
        let failed = false;
        try {
            const r = await bridge.setLang(code);
            failed = !!(r && r.ok === false);
        } catch {
            failed = true;
        }
        // 用户可能已经从页眉又换了语言，旧回执不能结束新请求，也不能回退或弹提示。
        if (request !== langRequest) return;
        pendingLang = null;
        if (!failed) {
            nativeLang = code;
            return;
        }
        if (nativeLang === code) return;
        lang = nativeLang;
        render();
        if (langPick.isOpen()) langPick.open(lang);
        notifyState();
        showToast("shell.err.generic");
    }

    // ---- 第一次打开时的选语言页 ----
    // 本页记住“选过了”，不等快照回来：选完到快照回来之间页面不该再闪出来；保存没成功时快照里仍是
    // 没选过，这一次开窗也不再问（下次打开再问）。
    let langPicked = false;
    const langPick = createLangPick({ root, brand, systemLang: () => systemLang(win), onPick: pickLang });
    function closeLangPick() {
        if (!langPick.isOpen()) return;
        const previous = langPick.close();
        // 下层窗口还开着时，焦点回到原来的控件；只有页眉解锁后，才交给当前语言的切换钮。
        const back = header.hasAttribute("inert")
            ? previous
            : langButtons.find((b) => b.getAttribute("data-lang") === lang);
        if (back?.isConnected && !back.closest("[inert], [hidden]")) back.focus({ preventScroll: true });
        root.dispatchEvent(new CustomEvent("miciri:lang-picked", { bubbles: true }));
    }
    function pickLang(code) {
        langPicked = true;
        // 即使选的是当前语言，也要发 setLang，原生靠它记下“选过语言”。
        return changeLang(code, true);
    }

    function setState(next) {
        if (!next || typeof next !== "object") return;
        state = next;
        // 快照照常供订阅方更新，其语言留作失败时回退；回执到达前维持用户刚选的语言。
        if (LANGS.includes(next.lang)) {
            nativeLang = next.lang;
            lang = pendingLang ?? nativeLang;
        }
        // 旧 rect 语义下宿主按存档档位开窗时请回 100%：只改窗口、不提交，存档原样留着
        enforceZoomLock(currentScale(), (f) => scaleBridge.setUiScale(f).catch(bridgeFailed));
        render();
        // 只认明确的 false：字段缺失（旧的原生侧不带它）当作选过，不出选语言页。
        // 排在通知订阅方之前：它们要靠 langPickOpen() 知道这一层开着（首次启动的指南等它关了才开）。
        if (next.langChosen === false && !langPicked) langPick.open(lang);
        else closeLangPick();
        notifyState();
    }

    const fit = installShellFit({ el: root, box: DESIGN.shell });
    lockHint.hidden = !zoomLocked();
    installGlow(doc);
    // 悬停说明：页面里写 data-tip 的元素都走它，不用系统画的 title 提示
    installTooltip(doc);
    render();

    return {
        root,
        bridge,
        regions: { header, steps: stepsSlot, left, main, footer, layers },
        apiVersion: BRIDGE_API_VERSION,
        t: (...args) => t(...args),
        getLang: () => lang,
        getState: () => state,
        setState,
        onState(cb) {
            listeners.add(cb);
            if (state) cb(state);
            return () => listeners.delete(cb);
        },
        showToast,
        openAbout,
        langPickOpen: () => langPick.isOpen(),
        onBridgeError(e) {
            showToast(errKey(e));
        },
        fit,
    };
}

// SPDX-License-Identifier: GPL-3.0-or-later
//
// 选语言页页面冒烟（无头浏览器）：预览页用假桥装载真源外壳，端到端核对第一次打开时的选语言页
//   ① 出现：快照的 langChosen 为假时盖住整个外壳（对话框、有名字、aria-modal），三枚按钮齐全、各带 lang，
//      三句标题各用自己的语言、预选语言那一句排第一，焦点在预选的那一枚上，外壳里其余节点都 inert；
//   ② 键盘：上下方向键在三枚之间移动并回绕，Tab 不离开这一层，翻页键翻不动后面的流程页；
//      Esc 等于选预选的那一枚；回车、空格选中焦点所在的那一枚（按钮自带的行为，用真实按键输入核对）；
//   ③ 选了就写：选哪一枚都调 setLang，语言没变也调；这一层立刻收起（不等快照回来），之后快照怎么变都不再出现；
//      页眉的语言切换照常可用；首次启动的指南等这一层收起才开，用的是刚选的语言；
//   ④ 不出现：langChosen 为真，或字段缺失（旧的原生侧不带它）；
//   ⑤ 系统语言不是三种之一：预选英文，不挂“系统语言”小标；
//   ⑥ 保存失败：界面回到原来的语言并提示，这一次开窗不再出现；语言没变时不提示；
//   ⑦ 三种语言下版面不裁字、不溢出，小字不发虚；全程没有页面异常、没有外网请求。
// 没有浏览器时整套跳过（退出码 2），不是通过。
//
// 用法：node web-preview/tests/smoke-langpick-page.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { NO_BROWSER_HINT, findBrowser, launchBrowser } from "./lib/browser.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { checkFontsLoaded } from "./lib/fonts.mjs";
import { checkLegibility } from "./lib/legibility.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";

const ROOT = repoRoot();
const run = createRun("选语言页（页面）");
if (!findBrowser()) run.skip(NO_BROWSER_HINT);

const at = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const T = (await at("web/app/shell/shell-strings.js")).default;
const flow = (await at("web/app/flow/flow-strings.js")).default;
const guide = (await at("web/app/guide/guide-strings.js")).default;
const meter = (await at("web/app/meter/meter-strings.js")).default;
const { LANGS } = await at("web/shared/i18n.js");

const FD = "document.getElementById('frame').contentDocument";
const MOCK = "window.__MICIRI_MOCK__";
const WIN = { width: 1120, height: 700 };
const LP = '[data-part="lang-pick"]';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = await startStaticServer(ROOT);
const browser = await launchBrowser({ width: WIN.width, height: WIN.height });
try {
    const page = await browser.newPage();
    await page.send("Emulation.setDeviceMetricsOverride", {
        width: WIN.width,
        height: WIN.height,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: 1400,
        screenHeight: 1000,
    });
    // 真实按键输入要页面有焦点；无头浏览器的窗口没有系统焦点，让它当作有
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    const requests = await page.recordRequests();
    const q = (sel) => `${FD}.querySelector(${JSON.stringify(sel)})`;
    const click = (sel) => page.eval(`${q(sel)}.click()`);
    const calls = () => page.eval(`${MOCK}.calls.map((c) => c.name + ":" + JSON.stringify(c.args))`);
    const langCalls = async () => (await calls()).filter((c) => c.startsWith("setLang"));
    const mutate = (js) => page.eval(`${MOCK}.mutate((s) => { ${js} })`);
    const shown = () => page.eval(`!!${q(LP)}`);
    const htmlLang = () => page.eval(`${FD}.documentElement.lang`);
    // 焦点所在按钮的语言；焦点不在选语言页里时是 null
    const focusLang = () =>
        page.eval(`${FD}.activeElement?.closest(${JSON.stringify(LP)}) ? ${FD}.activeElement.dataset.lang : null`);
    const chosenInSnapshot = () => page.eval(`${MOCK}.requestInitialState().then((s) => s.langChosen ?? null)`);
    const anyInert = () => page.eval(`${FD}.querySelectorAll("[inert]").length`);
    const guideOpen = () => page.eval(`!!${q('[data-part="guide"]')}`);
    const activeIn = (sel) => page.eval(`!!${FD}.activeElement.closest(${JSON.stringify(sel)})`);
    const partShown = (part) => `!${q(`[data-part="${part}"]`)}.closest("[hidden]")`;
    const toastKey = () =>
        page.eval(
            `(() => { const t = ${q('[data-part="toast"]')}; return t && !t.hidden ? t.dataset.state : null; })()`,
        );
    // 合成的按键事件：方向键、Tab、Esc 由页面自己的按键处理接住，合成事件就够
    const key = (k, extra = "") =>
        page.eval(
            `(${FD}.activeElement || ${FD}.body).dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, ${extra} bubbles: true, cancelable: true }))`,
        );
    // 回车、空格选中靠的是按钮自带的行为，合成事件触发不了它，所以这两个键走浏览器的真实按键输入
    const press = async (k, code, vk, text) => {
        const base = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
        await page.send("Input.dispatchKeyEvent", { type: "keyDown", text, ...base });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    };

    // 页面按浏览器语言判断预选的那一枚是不是“系统语言”：每次装载前钉住它，结果不随跑测试的机器变
    let pinned = null;
    const load = async (query, navLang) => {
        if (pinned) await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: pinned });
        const source = `Object.defineProperty(Navigator.prototype, "language", { get: () => ${JSON.stringify(navLang)}, configurable: true });`;
        pinned = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source })).identifier;
        await page.goto(`${server.url}/web-preview/index.html${query}`);
        await page.waitFor(
            `${FD}?.documentElement.dataset.ready === "1" || !!${FD}?.documentElement.dataset.bootError`,
            { label: "首个快照应用后 data-ready 应为 1" },
        );
        run.eq(await page.eval(`${FD}.documentElement.dataset.bootError ?? null`), null, "不应有启动错误");
        run.eq(await page.eval(`${FD}.defaultView.navigator.language`), navLang, `浏览器语言应钉成 ${navLang}`);
    };
    // 这一层现在的样子：角色与名字、三句标题、三枚按钮、焦点、背景是否都 inert、是否盖住了页眉
    const read = () =>
        page.eval(`(() => {
            const d = ${FD};
            const w = d.defaultView;
            const lp = d.querySelector(${JSON.stringify(LP)});
            if (!lp) return null;
            const shell = d.getElementById("shell");
            const label = d.getElementById(lp.getAttribute("aria-labelledby"));
            const desc = d.getElementById(lp.getAttribute("aria-describedby"));
            const a = shell.getBoundingClientRect();
            const b = lp.getBoundingClientRect();
            const h = d.querySelector('.lang [data-lang="en"]').getBoundingClientRect();
            const hit = d.elementFromPoint(h.left + h.width / 2, h.top + h.height / 2);
            return {
                role: lp.getAttribute("role"),
                modal: lp.getAttribute("aria-modal"),
                label: label ? label.tagName + ":" + label.textContent : null,
                desc: desc ? desc.lang + ":" + desc.textContent : null,
                titles: [...lp.querySelectorAll(".lp__title")].map((n) => n.lang + ":" + n.textContent),
                rows: [...lp.querySelectorAll("button[data-lang]")].map((r) => ({
                    lang: r.dataset.lang,
                    attr: r.lang,
                    type: r.type,
                    name: r.querySelector(".lp__name").textContent,
                    primary: r.dataset.primary === "1",
                    part: r.dataset.part ?? null,
                    badge: r.querySelector('[data-part="lang-pick-sys"]')?.textContent ?? null,
                    gradient: w.getComputedStyle(r).backgroundImage.startsWith("linear-gradient("),
                    color: w.getComputedStyle(r).color,
                })),
                focus: d.activeElement?.dataset.lang ?? null,
                inert: [...shell.children].filter((n) => n !== lp).every((n) => n.hasAttribute("inert")),
                covers: Math.abs(a.width - b.width) <= 2 && Math.abs(a.height - b.height) <= 2 && !!hit?.closest(${JSON.stringify(LP)}),
            };
        })()`);
    // 一种预选语言下这一层应有的样子。sys 为假表示浏览器语言与预选的不一致，不挂小标
    const expectPick = async (label, primary, sys) => {
        await page.waitFor(`!!${q(LP)}`, { label: `${label}：langChosen 为假时应出现选语言页` });
        const got = await read();
        run.eq([got.role, got.modal], ["dialog", "true"], `${label}：是对话框，带 aria-modal`);
        run.eq(got.label, `H1:${T[primary]["shell.langpick.t"]}`, `${label}：对话框的名字是预选语言的标题`);
        run.eq(got.desc, `${primary}:${T[primary]["shell.langpick.sub"]}`, `${label}：说明用预选语言写`);
        run.eq(
            got.titles,
            [primary, ...LANGS.filter((l) => l !== primary)].map((l) => `${l}:${T[l]["shell.langpick.t"]}`),
            `${label}：三句标题各用自己的语言、带 lang，预选语言那一句排第一`,
        );
        run.eq(
            got.rows.map((r) => [r.lang, r.attr, r.type, r.name]),
            LANGS.map((l) => [l, l, "button", T[l]["shell.langpick.name"]]),
            `${label}：三枚按钮齐全、顺序固定，名字各用自己的语言、带 lang`,
        );
        run.eq(
            got.rows.filter((r) => r.primary).map((r) => [r.lang, r.part]),
            [[primary, "lang-pick-go"]],
            `${label}：只有预选的那一枚是主按钮`,
        );
        run.eq(
            got.rows.map((r) => r.gradient),
            LANGS.map((l) => l === primary),
            `${label}：只有主按钮是渐变底`,
        );
        run.eq(got.rows.find((r) => r.primary).color, "rgb(255, 255, 255)", `${label}：主按钮上是白字`);
        run.eq(
            got.rows.map((r) => r.badge),
            LANGS.map((l) => (sys && l === primary ? T[primary]["shell.langpick.sys"] : null)),
            sys ? `${label}：“系统语言”小标只挂在预选的那一枚上` : `${label}：预选的不是系统语言，不挂小标`,
        );
        run.eq(got.focus, primary, `${label}：打开时焦点在预选的那一枚上`);
        run.check(got.inert, `${label}：外壳里其余节点都 inert`);
        run.check(got.covers, `${label}：盖住整个外壳，页眉的语言切换点不到`);
        run.eq(await htmlLang(), primary, `${label}：html lang 是预选语言`);
        run.eq(await langCalls(), [], `${label}：还没选，不应调 setLang`);
        await page.eval(`${FD}.fonts.ready.then(() => 1)`);
        run.eq(await pageLayoutProblems(page, FD, WIN), [], `${label}：版面不裁字、不溢出、不压住别的字`);
        await checkLegibility(run, page, FD, label, { monoText: false });
    };
    const expectGone = async (label) => {
        run.eq(await shown(), false, `${label}：选语言页已收起`);
        run.eq(await anyInert(), 0, `${label}：inert 全部解除`);
    };

    // ---- ① 出现（中文，系统语言就是中文） ----
    await load("?langPick=1", "zh-CN");
    await expectPick("中文", "zh", true);
    await checkFontsLoaded(run, page, FD, "选语言页");
    run.eq(await guideOpen(), false, "指南已看过，不开指南");

    // ---- ② 键盘 ----
    await key("ArrowDown");
    run.eq(await focusLang(), "en", "下方向键：到下一枚");
    await key("ArrowDown");
    run.eq(await focusLang(), "fr", "下方向键：到第三枚");
    await key("ArrowDown");
    run.eq(await focusLang(), "zh", "下方向键：从最后一枚回到第一枚");
    await key("ArrowUp");
    run.eq(await focusLang(), "fr", "上方向键：从第一枚绕到最后一枚");
    await key("ArrowUp");
    run.eq(await focusLang(), "en", "上方向键：到上一枚");
    const seen = [];
    for (let i = 0; i < 6; i++) {
        await key("Tab");
        seen.push(await focusLang());
    }
    run.eq(seen, ["fr", "zh", "en", "fr", "zh", "en"], "Tab 连按 6 次，焦点只在三枚按钮间循环");
    await key("Tab", "shiftKey: true,");
    run.eq(await focusLang(), "zh", "Shift+Tab 反向，也不离开这一层");
    // 焦点落到空白处（点了这一层的空白）时，方向键把它拉回预选的那一枚
    await page.eval(`${FD}.activeElement.blur()`);
    await key("ArrowDown");
    run.eq(await focusLang(), "zh", "焦点不在按钮上时按方向键，回到预选的那一枚");
    const stepBefore = await page.eval(`${q(".stk")}?.dataset.step ?? null`);
    await key("PageDown");
    await sleep(150);
    run.eq(await page.eval(`${q(".stk")}?.dataset.step ?? null`), stepBefore, "翻页键翻不动被盖住的流程页");
    run.eq(await shown(), true, "方向键、Tab、翻页键都不会关掉选语言页");

    // Esc 等于选预选的那一枚，哪怕焦点在别的按钮上；语言没变也要调 setLang（“选过语言”靠它记下）
    await key("ArrowDown");
    run.eq(await focusLang(), "en", "焦点先挪到英文那一枚");
    for (const modifier of ["ctrlKey", "altKey", "metaKey", "shiftKey"]) {
        const keys =
            modifier === "shiftKey" ? ["Escape", "ArrowUp", "ArrowDown"] : ["Escape", "ArrowUp", "ArrowDown", "Tab"];
        for (const k of keys) {
            run.eq(await key(k, `${modifier}: true,`), true, `${modifier}+${k} 应放行`);
            run.eq(await focusLang(), "en", `${modifier}+${k} 不移动焦点，也不收起选语言页`);
        }
    }
    run.eq(await langCalls(), [], "组合键不提交");
    await key("Escape");
    await expectGone("Esc");
    run.eq(await langCalls(), ['setLang:["zh"]'], "Esc 选的是预选的那一枚（中文），语言没变也调了 setLang");
    run.eq(await htmlLang(), "zh", "Esc 之后界面仍是中文");
    run.eq(
        await page.eval(`${FD}.activeElement?.closest(".lang") ? ${FD}.activeElement.dataset.lang : null`),
        "zh",
        "收起后焦点交给页眉里当前语言的切换钮",
    );
    run.eq(await toastKey(), null, "保存成功，没有错误提示");
    run.eq(await chosenInSnapshot(), true, "setLang 之后快照的 langChosen 为真");

    // ---- ③ 选过之后 ----
    // 保存没成功、快照里仍是没选过：这一次开窗也不再问
    await mutate("s.langChosen = false;");
    await sleep(300);
    run.eq(await shown(), false, "选过之后快照退回没选过，这一次开窗也不再出现");
    run.eq(await anyInert(), 0, "不再出现时也没有残留的 inert");
    // 页眉的语言切换照常可用
    await click('.lang [data-lang="en"]');
    await page.waitFor(`${FD}.documentElement.lang === "en"`, { label: "点页眉的 EN 后 html lang 应为 en" });
    run.eq(await langCalls(), ['setLang:["zh"]', 'setLang:["en"]'], "页眉的语言切换照常调 setLang");

    // 点一枚：立刻收起，不等快照回来；首次启动的指南这时才开，用刚选的语言
    await load("?langPick=1&guide=fresh", "zh-CN");
    await page.waitFor(`!!${q(LP)}`, { label: "首次启动：先出选语言页" });
    await sleep(500); // 留足指南自动打开的时间窗口：选语言页开着时一直不应弹出
    run.eq(await guideOpen(), false, "选语言页开着时不开指南");
    const regionsCopy = `[
        ${q('.step[data-step="connect"] .step__name')}?.textContent,
        ${q('[data-part="connect"] .pn__title')}?.textContent,
        ${q('[data-part="input-card"] .lcard__head .sc-eyebrow')}?.textContent
    ]`;
    const regionsFr = [flow.fr["flow.step.connect"], flow.fr["flow.cn.title.first"], meter.fr["meter.in.title"]];
    // 收起信号一发出就读，确认订阅方重画发生在撤下遮罩之前。
    await page.eval(`(() => {
        ${FD}.addEventListener("miciri:lang-picked", () => { window.copyAtLangPickClose = ${regionsCopy}; }, { once: true });
    })()`);
    await page.eval(`${MOCK}.holdCall("setLang")`); // 回执与快照都压住，看页面是不是自己先收起
    await click(`${LP} button[data-lang="fr"]`);
    // 这里不看 inert：指南紧跟着打开，背景的 inert 归它管
    run.eq(await shown(), false, "点法语那一枚：回执还没回来，选语言页已经收起");
    run.eq(await langCalls(), ['setLang:["fr"]'], "点法语那一枚：调了 setLang fr");
    run.eq(await htmlLang(), "fr", "点法语那一枚：界面先换成法语");
    run.eq(await page.eval("window.copyAtLangPickClose"), regionsFr, "收起时步骤条、主区和左栏已是法语");
    await page.waitFor(`!!${q('[data-part="guide-callout"]')}`, { label: "选完语言后应自动打开首次启动的指南" });
    run.eq(
        await page.eval(`${q(".guide-call__title")}.textContent`),
        guide.fr["guide.input.t"],
        "指南用刚选的语言（法语）",
    );
    run.eq(await chosenInSnapshot(), false, "回执压着时快照里还是没选过");
    await mutate('s.lang = "zh"; s.uiScale = 0.8;');
    run.eq(await page.eval(`${q("#scale-btn")}.textContent`), "0,8×", "旧语言快照的缩放档位照常更新");
    run.eq(await htmlLang(), "fr", "旧语言快照到达时界面仍是法语");
    run.eq(await page.eval(regionsCopy), regionsFr, "旧语言快照到达时步骤条、主区和左栏仍是法语");
    run.eq(await page.eval(`${q(".guide-call__title")}.textContent`), guide.fr["guide.input.t"], "指南仍是法语");
    await page.eval(`${MOCK}.releaseCall("setLang")`);
    await sleep(300);
    run.eq(await chosenInSnapshot(), true, "回执放行后快照的 langChosen 为真");
    run.eq(await shown(), false, "快照回来之后也不再出现");
    run.eq(await guideOpen(), true, "快照回来之后指南还开着");
    run.eq(
        await page.eval(`${q(".guide-call__title")}.textContent`),
        guide.fr["guide.input.t"],
        "快照回来之后指南仍是法语",
    );
    await key("Escape");
    await page.waitFor(`${MOCK}.calls.some((c) => c.name === "setGuideSeen")`, { label: "关掉指南后应记“指南已看”" });
    run.eq(await guideOpen(), false, "指南关得掉");

    // ---- 回车与空格（英文、法语两种预选，顺带核对这两种语言的版面） ----
    await load("?langPick=1&lang=en", "en-US");
    await expectPick("英文", "en", true);
    await press("Enter", "Enter", 13, "\r");
    await page.waitFor(`!${q(LP)}`, { label: "回车应选中焦点所在的那一枚" });
    run.eq(await langCalls(), ['setLang:["en"]'], "回车选的是焦点所在的预选那一枚（英文）");
    await expectGone("回车");

    await load("?langPick=1&lang=fr", "fr-FR");
    await expectPick("法语", "fr", true);
    await key("ArrowUp");
    run.eq(await focusLang(), "en", "焦点挪到英文那一枚");
    await press(" ", "Space", 32, " ");
    await page.waitFor(`!${q(LP)}`, { label: "空格应选中焦点所在的那一枚" });
    run.eq(await langCalls(), ['setLang:["en"]'], "空格选的是焦点所在的那一枚（英文），不是预选的法语");
    await page.waitFor(`${FD}.documentElement.lang === "en"`, { label: "选英文后 html lang 应为 en" });
    await expectGone("空格");

    // ---- ④ 不出现 ----
    await load("", "zh-CN");
    await sleep(300);
    run.eq(await shown(), false, "langChosen 为真时不出现");
    run.eq(await anyInert(), 0, "不出现时没有 inert");
    await mutate("delete s.langChosen;");
    await sleep(300);
    run.eq(await chosenInSnapshot(), null, "这份快照里没有 langChosen");
    run.eq(await shown(), false, "字段缺失（旧的原生侧）当作选过，不出现");
    // 同一页上快照明确变成 false 才出现，说明上面两条不是“这一页永远不出”
    await mutate("s.langChosen = false;");
    await page.waitFor(`!!${q(LP)}`, { label: "快照的 langChosen 变成 false 后应出现" });
    run.eq(await focusLang(), "zh", "后来才出现时焦点同样在预选的那一枚上");
    await mutate("s.langChosen = true;");
    await page.waitFor(`!${q(LP)}`, { label: "原生侧说已经选过，选语言页收起" });
    await expectGone("原生侧说已经选过");
    run.eq(await langCalls(), [], "不是用户选的，不调 setLang");

    // ---- ⑤ 系统语言不是三种之一 ----
    await load("?langPick=1&lang=en", "de-DE");
    await expectPick("系统语言是德语", "en", false);
    await key("Escape");
    await expectGone("系统语言是德语，Esc");
    run.eq(await langCalls(), ['setLang:["en"]'], "系统语言不是三种之一：Esc 选的是英文");
    // 浏览器语言与原生给的界面语言对不上时，同样不说那是“系统语言”
    await load("?langPick=1&lang=fr", "en-US");
    await expectPick("界面法语、浏览器英文", "fr", false);

    // ---- ⑥ 保存失败 ----
    const stub = (body) => page.eval(`(() => { ${MOCK}.setLang = ${body}; })()`);
    await stub(`() => { throw new Error("native-missing"); }`);
    await click(`${LP} button[data-lang="zh"]`);
    await expectGone("保存失败（桥调用抛错）");
    await page.waitFor(
        `(() => { const t = ${q('[data-part="toast"]')}; return !!t && !t.hidden && t.dataset.state === "shell.err.generic"; })()`,
        { label: "语言没换成时应弹通用错误提示" },
    );
    run.eq(await htmlLang(), "fr", "保存失败：界面回到原来的语言");
    await mutate("s.connect.allZero = false;");
    await sleep(300);
    run.eq(await shown(), false, "保存失败后快照里仍是没选过，这一次开窗也不再出现");

    await load("?langPick=1", "zh-CN");
    await page.waitFor(`!!${q(LP)}`, { label: "再开一次：出现选语言页" });
    await stub(`() => ({ ok: false, reason: "bad-lang" })`);
    await key("Escape");
    await expectGone("保存失败（回执 ok:false），语言没变");
    await sleep(400);
    run.eq(await htmlLang(), "zh", "语言没变：界面仍是中文");
    run.eq(await toastKey(), null, "语言没变时不弹错误提示（界面已经是用户要的语言）");

    await load("?langPick=1", "zh-CN");
    await page.eval(`void (window.originalSetLang = ${MOCK}.setLang)`);
    await stub(`(code) => code === "fr"
        ? new Promise((resolve) => { window.finishFirstLang = resolve; })
        : window.originalSetLang(code)`);
    await click(`${LP} button[data-lang="fr"]`);
    run.eq(await htmlLang(), "fr", "首个切换仍在途时先显示法语");
    await click('.lang [data-lang="en"]');
    await page.waitFor(`${MOCK}.requestInitialState().then((s) => s.lang === "en" && s.langChosen)`, {
        label: "页眉切到英文的请求应已成功",
    });
    await page.eval(`window.finishFirstLang({ ok: false, reason: "bad-lang" }); new Promise((r) => setTimeout(r, 0))`);
    run.eq(await htmlLang(), "en", "较早的切换失败，界面仍是后来选的英文");
    run.eq(await toastKey(), null, "较早的切换失败时不弹提示");

    // 换语言成功的回执比快照先到：这时再换一次而失败，要回到刚换成的语言，不是更早的那一种
    await load("?langPick=1", "zh-CN");
    await stub(`(code) => ({ ok: code === "fr" })`);
    await click(`${LP} button[data-lang="fr"]`);
    await expectGone("选了法语，回执成功，快照还没来");
    await sleep(100);
    await click('.lang [data-lang="en"]');
    await page.waitFor(`${q('[data-part="toast"]')}?.dataset.state === "shell.err.generic"`, {
        label: "第二次切换失败应弹提示",
    });
    run.eq(await htmlLang(), "fr", "第二次切换失败：回到刚换成的法语");

    // 点了空白处、焦点不在按钮上时，回车同样选预选的那一枚
    await load("?langPick=1", "zh-CN");
    await page.eval(`${FD}.activeElement.blur()`);
    run.eq(await key("Enter", "shiftKey: true,"), true, "shiftKey+Enter 应放行");
    run.eq(await shown(), true, "组合键不收起选语言页");
    await key("Enter");
    await expectGone("焦点在空白处时按回车");
    run.eq(await langCalls(), ['setLang:["zh"]'], "焦点在空白处时按回车，选的是预选的中文");

    // ---- ⑦ 与已经打开的指南和模态窗叠放 ----
    await load("", "zh-CN");
    await click('[data-part="help"]');
    run.eq(await guideOpen(), true, "先打开指南");
    // 快照同时改语言，指南会重建说明框，选语言页关闭后也要把焦点交还给它。
    await mutate('s.lang = "fr"; s.langChosen = false;');
    run.eq(await focusLang(), "fr", "指南已开时，选语言页拿到焦点");
    await key("ArrowRight");
    run.eq(
        await page.eval(`${q(".guide-call__title")}.textContent`),
        guide.fr["guide.input.t"],
        "上层开着时指南不翻页",
    );
    await key("Tab");
    run.eq(await focusLang(), "zh", "Tab 由选语言页处理");
    await key("Escape");
    run.eq(await shown(), false, "Esc 先收起选语言页");
    run.eq(await guideOpen(), true, "Esc 不关下层指南");
    run.check(await activeIn('[data-part="guide-callout"]'), "焦点回到重新画过的指南");
    run.eq(await anyInert(), 4, "下层指南仍锁住背景");
    await key("Escape");
    run.eq(await guideOpen(), false, "再按 Esc 关闭指南");
    run.eq(await anyInert(), 0, "指南关闭后解除背景锁");

    await load("", "zh-CN");
    await click('[data-part="version"]');
    run.eq(await page.eval(partShown("about")), true, "先打开关于窗");
    await mutate("s.langChosen = false;");
    await key("Escape");
    run.eq(await shown(), false, "关于窗上方的选语言页已收起");
    run.eq(await page.eval(partShown("about")), true, "关于窗仍开着");
    run.check(await activeIn('[data-part="about"]'), "关于窗仍开着时焦点回到窗内");
    run.eq(await anyInert(), 4, "下层关于窗仍锁住背景");
    await key("Escape");
    run.eq(await page.eval(partShown("about")), false, "再按 Esc 关闭关于窗");
    run.eq(await anyInert(), 0, "关于窗关闭后解除背景锁");

    await load("", "zh-CN");
    await click("#scale-btn");
    await click('[data-part="scale-menu"] [data-id="0.8"]');
    await page.waitFor(partShown("scale-confirm"), { label: "先打开缩放确认窗" });
    await mutate("s.langChosen = false;");
    run.eq(await focusLang(), "zh", "缩放确认窗上方的选语言页拿到焦点");
    await page.waitFor(`!(${partShown("scale-confirm")})`, { timeout: 13000, label: "缩放确认窗到时自动关闭" });
    run.check((await read())?.inert, "缩放超时关闭后，选语言页仍锁住全部背景");
    run.eq(await focusLang(), "zh", "缩放超时关闭后，焦点仍在选语言页");
    await key("Escape");
    await expectGone("缩放确认窗超时后选完语言");

    // ---- 全程 ----
    const external = requests
        .map((r) => (typeof r === "string" ? r : r.url))
        .filter((u) => !/^(http:\/\/127\.0\.0\.1|data:|about:)/.test(u));
    run.eq(external, [], "不应有任何外网请求");
    const errors = page.errors.filter((e) => !/\.woff2/.test(e));
    run.eq(errors, [], "不应有页面异常或 console.error");
} finally {
    await browser.close();
    await server.close();
}
run.finish();

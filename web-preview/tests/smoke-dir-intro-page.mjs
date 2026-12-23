// SPDX-License-Identifier: GPL-3.0-or-later
//
// 指向的提示卡冒烟（无头浏览器）：指向可以不做，第一次进来时准备页之前先显示一张说明“这一步可选”的卡。
//   ① 什么时候出：第一次从步骤条、连接页的“下一步：指向（可选）”、翻页键、露出来的相邻卡片进来都先是这张卡，不开始任何测量；
//   ② 卡片的样子：三种语言的文字、两个一样大的按钮、读屏名称就是标题、右栏和准备页写一样的测试项；淡紫，不是警告的红和琥珀；
//      对比度够；四档窗口缩放、没有声音、横幅叠在一起时都放得下，中文正文不从词中间折行，两个按钮都能按；
//      只用键盘也能操作，焦点顺序和增益警告页一样；
//   ③ 按钮的去处：“跳过”去增益，和准备页上的跳过同一个去处；“测指向”换成准备页，由用户自己点开始；
//   ④ 只提示一次：按过任一个按钮、从卡上翻走、直接打开过准备页，之后再进指向都是准备页；
//   ⑤ 什么时候不出：指向测过（有结果、过期、作废、正在测）；用户点名要测（报告的“去测试”、报告顶部的按钮、详情里的“去测话筒指向”、
//      单项重测）；耳机麦没有这一步；
//   ⑥ 关窗重开：停在卡上的还是这张卡，看过的还记得；新实例、重开工程（只存了页面）再提示一次；旧的原生端不带 dirSeen 时
//      在本窗口内照样只提示一次。
// 没有浏览器时整套跳过（退出码 2），不是通过。
//
// 用法：node web-preview/tests/smoke-dir-intro-page.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { NO_BROWSER_HINT, findBrowser, launchBrowser } from "./lib/browser.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { contrastRatio, paintedColours } from "./lib/contrast.mjs";
import { checkFontRoles, checkLegibility } from "./lib/legibility.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";
import { DESIGN } from "../../web/shared/design-box.js";

const ROOT = repoRoot();
const run = createRun("指向的提示卡（页面）");
if (!findBrowser()) run.skip(NO_BROWSER_HINT);
const { default: S } = await import(pathToFileURL(path.join(ROOT, "web/app/flow/flow-strings.js")).href);

const FD = "document.getElementById('frame').contentDocument";
const M = "window.__MICIRI_MOCK__";
const SKIP = '[data-part="intro-skip"]';
const GO = '[data-part="intro-go"]';
const BOX = '[data-part="intro"] .gate__box';
const START = '[data-part="prep"] [data-part="cta"]';
const LANGS = ["zh", "en", "fr"];
const CARD = ["intro", "direction"];
const PREP = ["prep", "direction"];

const server = await startStaticServer(ROOT);
const browser = await launchBrowser({ width: 1400, height: 1000 });
try {
    const page = await browser.newPage();
    const viewport = (width, height) =>
        page.send("Emulation.setDeviceMetricsOverride", {
            width,
            height,
            deviceScaleFactor: 1,
            mobile: false,
            screenWidth: width,
            screenHeight: height,
        });
    await viewport(1400, 1000);
    // 不放翻页动画：量版面时卡片已经停在原位
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const q = (sel) => `${FD}.querySelector(${JSON.stringify(sel)})`;
    const exists = (sel) => page.eval(`!!${q(sel)}`);
    const text = (sel) => page.eval(`${q(sel)}?.textContent ?? null`);
    const click = (sel) => page.eval(`${q(sel)}.click()`);
    const call = (js) => page.eval(`${M}.${js}`);
    const mutate = (js) => call(`mutate((s) => { ${js} })`);
    const nav = () => call("currentNav()");
    const started = () =>
        page.eval(`${M}.calls.filter((c) => c.name === "startStep" && c.args[0] !== "connect").map((c) => c.args[0])`);
    const PANEL = '.panel[data-part], [data-part="report-page"]';
    // 主区现在是哪种页、哪一步
    const at = () =>
        page.eval(`(() => { const p = ${q(PANEL)}; return p ? [p.dataset.part, p.dataset.step ?? null] : null; })()`);
    const waitAt = ([part, step], label) =>
        page.waitFor(
            `(() => { const p = ${q(PANEL)}; return p?.dataset.part === "${part}" && p.dataset.step === "${step}"; })()`,
            { label },
        );
    const goStep = async (id) => {
        await click(`.step[data-step="${id}"]`);
        await page.waitFor(`${q(".stk")}?.dataset.step === ${JSON.stringify(id)}`, { label: `翻到 ${id}` });
    };
    // 新开一个插件实例，停在连接页；signal 是连接页听到的信号
    const open = async (query = "", signal = "ok") => {
        await page.openPreview(`${server.url}/web-preview/index.html${query}`);
        await mutate(`s.connect.signalState = ${JSON.stringify(signal)};`);
    };
    const openCard = async (query = "", signal = "ok") => {
        await open(query, signal);
        await goStep("direction");
        await waitAt(CARD, `${query || "新实例"}：提示卡`);
    };
    const reopen = async (label) => {
        await page.eval(`(${FD}.documentElement.dataset.closed = "1", true)`);
        await call(`closeEditor()`);
        await page.eval(`(document.getElementById("frame").contentWindow.location.reload(), true)`);
        await page.waitFor(
            `(() => { const d = ${FD}?.documentElement; return !!d && d.dataset.closed !== "1" && d.dataset.ready === "1"; })()`,
            { label },
        );
    };
    // 真的按键（经浏览器的输入管线）：Tab 移焦点、回车按按钮都是浏览器自带的行为，合成事件触发不了
    const press = async (key, vk, extra = {}) => {
        const base = { key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
        await page.send("Input.dispatchKeyEvent", { type: "keyDown", ...base, ...extra });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    };
    const tab = () => press("Tab", 9);
    const focused = () => page.eval(`${FD}.activeElement?.dataset.part ?? null`);
    const layout = async (label, f = 1) =>
        run.eq(
            await pageLayoutProblems(page, FD, { width: DESIGN.shell.w * f, height: DESIGN.shell.h * f }),
            [],
            `${label}：不溢出、不重叠`,
        );
    /** 卡片的内容都在面板里，按钮不贴着、也不越过面板底边；有横幅时不用滚动就看得全。 */
    const fits = async (label) => {
        const r = await page.eval(`(() => {
            const p = ${q('[data-part="intro"]')};
            const box = p.getBoundingClientRect();
            const z = box.width / p.offsetWidth;
            const card = p.closest(".stk__cur");
            const text = p.querySelector(".gate__text").getBoundingClientRect();
            const frame = p.querySelector(".gate__box").getBoundingClientRect();
            return {
                room: Math.min(...[...p.querySelectorAll(".pn__cta .sc-btn")].map((b) => box.bottom - b.getBoundingClientRect().bottom)) / z,
                inside: text.top >= frame.top && text.bottom <= frame.bottom,
                scroll: card.scrollHeight - card.clientHeight,
            };
        })()`);
        run.check(r.room >= 8 && r.inside && r.scroll <= 0, `${label}：文字与按钮都在卡片里 ${JSON.stringify(r)}`);
    };
    /** 正文画出来的每一行：逐字量位置，换了高度就是另起一行。 */
    const bodyLines = () =>
        page.eval(`(() => {
            const walk = ${FD}.createTreeWalker(${q(`${BOX} p`)}, NodeFilter.SHOW_TEXT);
            const lines = [];
            let top = null;
            for (let n = walk.nextNode(); n; n = walk.nextNode())
                for (let i = 0; i < n.data.length; i++) {
                    const r = ${FD}.createRange();
                    r.setStart(n, i);
                    r.setEnd(n, i + 1);
                    const y = r.getBoundingClientRect().top;
                    if (top === null || Math.abs(y - top) > 2) lines.push("");
                    top = y;
                    lines[lines.length - 1] += n.data[i];
                }
            return lines;
        })()`);
    /** 中文哪两个字之间都能折行，“话筒的哪一 / 面该朝向你”读着会断错：每一行都要停在标点上，“哪一面”在同一行里。 */
    const wholePhrases = async (label) => {
        const lines = await bodyLines();
        run.check(
            lines.length > 1 && lines.every((l) => /[，；。]$/.test(l)) && lines.some((l) => l.includes("哪一面")),
            `${label}：正文只在标点后面折行，“哪一面”不拆成两行 ${JSON.stringify(lines)}`,
        );
    };
    /** 一个图标的描边路径，用来认是哪个图标。 */
    const paths = (sel) => page.eval(`[...${q(sel)}.querySelectorAll("path")].map((p) => p.getAttribute("d"))`);
    const enabled = () =>
        page.eval(`[${q(SKIP)}, ${q(GO)}].map((b) => !b.disabled && !b.hasAttribute("aria-disabled"))`);

    // ---- ① 第一次进来：四种入口 ----
    const pageKey = (key) =>
        page.eval(
            `${FD}.dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", bubbles: true, cancelable: true }))`,
        );
    for (const [how, enter] of [
        ["步骤条", () => click('.step[data-step="direction"]')],
        ["连接页的“下一步：指向（可选）”", () => click('[data-part="connect"] [data-part="cta"]')],
        ["PageDown", () => pageKey("PageDown")],
        ["露出来的下一张卡", () => click('.stk__peek[data-pos="down"]')],
        [
            "增益页上面露出来的那张卡",
            async () => {
                await goStep("gain");
                await click('.stk__peek[data-pos="up"]');
            },
        ],
    ]) {
        await open();
        await page.waitFor(`!${q('[data-part="connect"] [data-part="cta"]')}?.disabled`, { label: "连接页可以往下走" });
        await enter();
        await waitAt(CARD, `${how}：先是提示卡`);
        run.eq(
            [await started(), await exists(START), (await nav()).dirSeen],
            [[], false, false],
            `${how}：没有开始测量，也没有“开始”`,
        );
    }

    // ---- ② 卡片的样子 ----
    for (const lang of LANGS) {
        const s = S[lang];
        await openCard(`?lang=${lang}`);
        run.eq(
            [await text(`${BOX} h2`), await text(`${BOX} p`), await text(SKIP), await text(GO)],
            [s["flow.dirintro.t"], s["flow.dirintro.body"], s["flow.pn.skip"], s["flow.dirintro.go"]],
            `${lang}：标题、正文与两个按钮`,
        );
        // 读屏名称就是标题；role 是 note，整页没有哪个名字叫“警告”
        const a11y = await page.eval(`(() => {
            const b = ${q(BOX)};
            const names = [...${FD}.querySelectorAll('[data-part="intro"], [data-part="intro"] *')]
                .flatMap((e) => [e.getAttribute("aria-label"), e.getAttribute("role")]).filter(Boolean);
            return [b.getAttribute("role"), ${FD}.getElementById(b.getAttribute("aria-labelledby"))?.textContent, names];
        })()`);
        run.eq(a11y, ["note", s["flow.dirintro.t"], ["note"]], `${lang}：读屏名称是标题，不叫警告`);
        run.eq(await enabled(), [true, true], `${lang}：两个按钮都能按`);
        // 右上角的小标签：指向的准星小于 16 px 时中间的圆圈糊成一点，看着像加号
        const chip = await page.eval(
            `(() => { const c = ${q('[data-part="intro"] .pn__head .sc-chip')}; return [c.textContent, c.querySelector("svg").getBoundingClientRect().width]; })()`,
        );
        run.check(
            chip[0] === s["flow.step.dir"] && chip[1] >= 16,
            `${lang}：小标签写着步骤名，图标至少 16 px ${JSON.stringify(chip)}`,
        );
        await checkLegibility(run, page, FD, `${lang} 指向的提示卡`);
        await checkFontRoles(run, page, FD, `${lang} 指向的提示卡`);
        const look = await page.eval(`(() => {
            const [a, b] = [${q(SKIP)}, ${q(GO)}].map((e) => [e.getBoundingClientRect(), getComputedStyle(e)]);
            return {
                size: Math.abs(a[0].width - b[0].width) < 1 && Math.abs(a[0].height - b[0].height) < 1,
                font: a[1].fontSize === b[1].fontSize,
                bg: a[1].backgroundImage !== b[1].backgroundImage,
                gradient: a[1].backgroundImage.includes("gradient"),
                order: a[0].right <= b[0].left,
            };
        })()`);
        run.eq(
            look,
            { size: true, font: true, bg: true, gradient: true, order: true },
            `${lang}：两个按钮一样大，跳过在左边、是渐变的主按钮`,
        );
        for (const sel of [`${BOX} h2`, `${BOX} p`, SKIP, GO]) {
            const ratio = contrastRatio(await paintedColours(page, FD, sel));
            run.check(ratio >= 4.5, `${lang}：${sel} 的对比度 ${ratio.toFixed(2)} ≥ 4.5`);
        }
        // 右栏和准备页一样：同一个图标、同样的测试项
        const right = async () => [
            await paths(".pn__viz .pn__ring svg"),
            await page.eval(`[...${FD}.querySelectorAll(".pn__viz .pn__row")].map((r) => r.textContent)`),
        ];
        const onCard = await right();
        await click(GO);
        await waitAt(PREP, `${lang}：测指向`);
        run.eq(
            [onCard.every((v) => v.length > 0), onCard],
            [true, await right()],
            `${lang}：右栏和准备页写一样的测试项`,
        );
    }
    // 不是警告的颜色：截图里大卡的底色偏蓝（淡紫），图标的线也是；同一个量法在增益警告页上量出来偏红，说明分得开
    const warmth = async (sel) => {
        const { bg } = await paintedColours(page, FD, sel);
        return bg[0] - bg[2];
    };
    const iconWarmth = (sel) =>
        page.eval(
            `(() => { const [r, , b] = getComputedStyle(${q(sel)}).stroke.match(/[\\d.]+/g).map(Number); return r - b; })()`,
        );
    await openCard();
    const cool = [await warmth(BOX), await iconWarmth(`${BOX} svg`)];
    const introIcon = await paths(`${BOX} svg`);
    await page.openPreview(`${server.url}/web-preview/index.html?lang=zh&scene=gateLow`);
    await page.waitFor(`!!${q('[data-part="gate"]')}`, { label: "增益警告页" });
    const warm = [await warmth(".gate__box"), await iconWarmth(".gate__box svg")];
    run.check(
        cool.every((v) => v < 0) && warm.every((v) => v > 0),
        `提示卡的底和图标偏蓝（${cool}），增益警告页的偏红（${warm}）`,
    );
    const warningIcon = await paths(".gate__box svg");
    run.check(
        introIcon.length > 0 && warningIcon.length > 0 && introIcon.join() !== warningIcon.join(),
        `提示卡的图标不是警告的三角（${introIcon}）`,
    );

    // 四档窗口缩放
    await viewport(2400, 1600);
    for (const lang of LANGS)
        for (const f of [1, 1.25, 1.5, 2]) {
            await openCard(`?lang=${lang}&scale=${f}`);
            const label = `${lang} ×${f}`;
            run.eq(
                await page.eval(`document.getElementById("frame").getBoundingClientRect().width`),
                DESIGN.shell.w * f,
                `${label}：窗口真的按这一档开`,
            );
            await layout(label, f);
            await fits(label);
            if (lang === "zh") await wholePhrases(label);
        }
    await viewport(1400, 1000);
    // 没有声音、宿主离线渲染、采样率变过：卡照常显示，按钮都能按；横幅一两条时也放得下
    for (const lang of LANGS)
        for (const [what, signal, offline, rate, banners] of [
            ["没有声音", "all-zero-from-start", false, false, 0],
            ["还没听过声音", "waiting", false, false, 0],
            ["宿主离线渲染", "ok", true, false, 1],
            ["离线渲染，采样率也变过", "no-callback", true, true, 2],
        ]) {
            await openCard(`?lang=${lang}`, signal);
            await mutate(
                `s.device.offlineRender = ${offline}; s.steps.connect.invalidReason = "${rate ? "rate-changed" : "none"}";`,
            );
            const label = `${lang}（${what}）`;
            await page.waitFor(`${FD}.querySelectorAll(".stk__banner .sc-banner").length === ${banners}`, { label });
            run.eq([await at(), await enabled()], [CARD, [true, true]], `${label}：照常显示，两个按钮都能按`);
            await layout(label);
            await fits(label);
            if (lang === "zh") await wholePhrases(label);
        }
    // 现在是没有声音、离线渲染：测指向到准备页，那里的“开始”照旧不能按
    await click(GO);
    await waitAt(PREP, "没有声音时按“测指向”");
    run.eq(
        [await page.eval(`${q(START)}.disabled`), await exists("#pp-why")],
        [true, true],
        "没有声音：准备页上的开始不可用，写着原因",
    );
    await openCard("", "all-zero-from-start");
    await click(SKIP);
    await waitAt(["prep", "gain"], "没有声音时按“跳过”");

    // 只用键盘：进来时焦点在这一页，第一下 Tab 是主按钮，第二下是另一个，和增益警告页同一个顺序
    const tabOrder = async () => {
        const parts = [await page.eval(`${FD}.activeElement?.matches(".stk__cur")`)];
        for (let i = 0; i < 2; i++) {
            await tab();
            parts.push(await focused());
        }
        return parts;
    };
    await openCard();
    run.eq(await tabOrder(), [true, "intro-skip", "intro-go"], "Tab：先是跳过，再是测指向");
    await press("Enter", 13, { text: "\r" });
    await waitAt(PREP, "回车按“测指向”");
    run.eq(await page.eval(`${FD}.activeElement?.matches(".stk__cur")`), true, "换成准备页后焦点留在这一页里");
    await page.openPreview(`${server.url}/web-preview/index.html?lang=zh&scene=gateLow`);
    await goStep("room");
    run.eq(await tabOrder(), [true, "gate-fix", "gate-go"], "对照：增益警告页也是主按钮在前");

    // ---- ③④ 按钮的去处，只提示一次 ----
    await openCard();
    await click(SKIP);
    await waitAt(["prep", "gain"], "跳过：去增益");
    await page.waitFor(`${M}.currentNav().dirSeen === true`, { label: "跳过：看过了，报给处理器" });
    await goStep("direction");
    run.eq(await at(), PREP, "跳过之后再点指向：直接是准备页");
    const prepButtons = () =>
        page.eval(
            `[...${FD}.querySelectorAll('[data-part="prep"] .pn__cta .sc-btn')].map((b) => b.textContent.trim())`,
        );
    run.eq(await prepButtons(), [S.zh["flow.pn.start"], S.zh["flow.pn.skip"]], "准备页保持原样：开始与跳过都在");
    await click('[data-part="prep"] .pn__cta .sc-btn:not(.sc-btn--cta)');
    await waitAt(["prep", "gain"], "准备页上的跳过：同一个去处");

    await openCard();
    await click(GO);
    await waitAt(PREP, "测指向：换成准备页");
    await page.waitFor(`${M}.currentNav().dirSeen === true`, { label: "测指向：看过了" });
    run.eq(
        [await started(), await nav()],
        [[], { page: "direction", retest: false, queue: [], armed: false, gainAck: null, dirSeen: true }],
        "测指向：不直接开始，也不算从报告发起的重测",
    );
    await goStep("connect");
    await goStep("direction");
    run.eq(await at(), PREP, "测指向之后翻走再回来：准备页");
    await click(START);
    await page.waitFor(`${M}.sim.runningStep() === "direction"`, { label: "准备页的开始照常能用" });

    // 从卡上翻走也算看过：步骤条、翻页键、连接页那张卡
    for (const [how, leave] of [
        ["步骤条", () => goStep("report")],
        ["PageDown", () => pageKey("PageDown")],
        ["上面露出来的卡", () => click('.stk__peek[data-pos="up"]')],
    ]) {
        await openCard();
        await leave();
        await page.waitFor(`${q(".stk")}?.dataset.step !== "direction"`, { label: `${how}：离开提示卡` });
        await page.waitFor(`${M}.currentNav().dirSeen === true`, { label: `${how}：看过了` });
        await goStep("direction");
        run.eq(await at(), PREP, `从卡上翻走（${how}）再回来：准备页`);
    }

    // ---- ⑤ 不出的时候 ----
    const withResult = `import("/web-preview/mock/results.js").then((m) => m.resultsFor("direction"))`;
    for (const [what, status, result, want] of [
        ["有结果", "done", true, ["result", "direction"]],
        ["过期", "stale", true, ["result", "direction"]],
        ["作废，没有结果", "invalid", false, PREP],
    ]) {
        await open();
        await page.eval(
            `${withResult}.then((r) => (${M}.mutate((s) => { if (${result}) Object.assign(s.results, r); s.steps.direction.status = "${status}"; if (${status === "stale"}) s.results.direction.stale = true; }), 1))`,
        );
        await goStep("direction");
        run.eq([await at(), (await nav()).dirSeen], [want, false], `指向${what}：不出提示卡`);
    }
    // 没经过页面开始的一轮（宿主测试的探针）：正在测时不出，取消以后也不出
    await open();
    await call(`startStep("direction")`);
    await page.waitFor(`${q(".rm")}?.dataset.step === "direction"`, { label: "正在测指向" });
    run.eq(await exists('[data-part="intro"]'), false, "正在测：不出提示卡");
    await call(`cancelStep()`);
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消指向" });
    await waitAt(PREP, "取消以后是准备页");
    // 耳机麦没有这一步：往下翻直接是增益；换回别的话筒，第一次进来照样提示
    await open();
    await mutate(`s.micType = "headset";`);
    await page.waitFor(`!${q('.step[data-step="direction"]')}`, { label: "耳机麦：没有指向" });
    await pageKey("PageDown");
    await waitAt(["prep", "gain"], "耳机麦：连接的下一页是增益");
    run.eq((await nav()).dirSeen, false, "耳机麦：没看过提示卡");
    await mutate(`s.micType = "unknown";`);
    await page.waitFor(`!!${q('.step[data-step="direction"]')}`, { label: "换回别的话筒" });
    await goStep("direction");
    run.eq(await at(), CARD, "换回别的话筒：第一次进指向照样提示");

    // 点名要测指向：报告的“去测试”、报告顶部的主按钮与次按钮、详情里的“去测话筒指向”，都直接到准备页，也算看过
    const loadScene = async (scene) => {
        await open();
        await page.eval(
            `import("/web-preview/mock/report-fixtures.js").then((m) => (${M}.mutate((s) => Object.assign(s, m.SCENES.${scene}(), { lang: s.lang })), 1))`,
        );
        await goStep("report");
    };
    for (const [how, scene, sel] of [
        ["报告的“去测试”", "veryBoomy", '[data-part="dir-go"]'],
        ["报告顶部的次按钮", "conflicting", ".fix__btns .sc-btn:not(.sc-btn--cta)"],
        ["报告顶部的主按钮", "maybeTooFar", ".fix__btns .sc-btn--cta"],
        ["详情里的“去测话筒指向”", "veryBoomy", ".dt__cta .sc-btn"],
    ]) {
        await loadScene(scene);
        if (sel.startsWith(".dt")) {
            await click('[data-part="card-open"][data-card="dir"]');
            await page.waitFor(`${q(sel)}?.textContent === "去测话筒指向"`, { label: "指向的详情窗" });
        }
        await click(sel);
        await waitAt(PREP, `${how}：直接到准备页`);
        await page.waitFor(`${M}.currentNav().dirSeen === true`, { label: `${how}：准备页打开过，算看过` });
        run.eq(await started(), [], `${how}：不直接开始`);
        await goStep("gain");
        await goStep("direction");
        run.eq(await at(), PREP, `${how}之后翻走再进指向：准备页`);
    }
    // 单项重测（结果已过期）：停在准备页等开始，重测的去处照旧
    await loadScene("ready");
    await page.eval(
        `${withResult}.then((r) => (${M}.mutate((s) => { Object.assign(s.results, r); s.steps.direction.status = "done"; }), 1))`,
    );
    await page.waitFor(`!!${q('[data-part="card-retest"][data-card="dir"]')}`, { label: "指向卡有重测图标" });
    await click('[data-part="card-retest"][data-card="dir"]');
    await waitAt(PREP, "单项重测：准备页");
    await page.waitFor(`${M}.currentNav().page === "direction"`, { label: "单项重测：报给处理器" });
    run.eq(
        await nav(),
        { page: "direction", retest: true, queue: [], armed: true, gainAck: null, dirSeen: true },
        "单项重测：仍是从报告发起、停着等开始",
    );
    // 结果这时作废了（比如宿主换了状态）：等开始的准备页不换成提示卡
    await mutate(`delete s.results.direction; s.steps.direction.status = "idle";`);
    await reopen("停在重测的准备页时关窗再开");
    run.eq([await at(), (await nav()).retest], [PREP, true], "重测途中：没有结果了也仍是准备页");

    // ---- ⑥ 关窗重开 ----
    await openCard();
    await page.waitFor(`${M}.currentNav().page === "direction"`, { label: "停在指向，报给处理器" });
    await reopen("停在提示卡上时关窗再开");
    run.eq([await at(), (await nav()).dirSeen], [CARD, false], "停在卡上关窗重开：还是这张卡");
    await click(SKIP);
    await page.waitFor(`${M}.currentNav().dirSeen === true && ${M}.currentNav().page === "gain"`, { label: "跳过" });
    await reopen("跳过以后关窗再开");
    run.eq(await at(), ["prep", "gain"], "跳过以后关窗重开：落在增益");
    await goStep("direction");
    run.eq(await at(), PREP, "跳过以后关窗重开：记得看过");
    // 重开工程：处理器只从工程里读回页面
    await call(
        `setNavRaw({ page: "direction", retest: false, queue: [], armed: false, gainAck: null, dirSeen: false })`,
    );
    await reopen("重开工程，存的页面是指向");
    run.eq(await at(), CARD, "工程里存的页面是指向：重开时先出卡");
    await open();
    await goStep("direction");
    run.eq(await at(), CARD, "换一个插件实例：再提示一次");
    // 旧的原生端：nav 里没有 dirSeen，存的时候也把它丢掉
    const forget = () => page.eval(`(() => { const n = ${M}.currentNav(); delete n.dirSeen; ${M}.setNavRaw(n); })()`);
    await page.waitFor(`${M}.currentNav().page === "direction"`, { label: "停在指向" });
    await forget();
    await reopen("旧的原生端开窗");
    run.eq(await at(), CARD, "旧的原生端：照样先提示");
    await click(SKIP);
    await waitAt(["prep", "gain"], "旧的原生端：跳过");
    await forget();
    await mutate(`s.uiRev = (s.uiRev || 0) + 1;`);
    await goStep("direction");
    run.eq(await at(), PREP, "旧的原生端：在本窗口内一直记得");
    await page.waitFor(`${M}.currentNav().page === "direction"`, { label: "旧的原生端：停在指向" });
    await forget();
    await reopen("旧的原生端再开窗");
    run.eq(await at(), CARD, "旧的原生端：关窗后再提示一次");

    run.eq(page.errors, [], "不应有页面异常或 console.error");
} finally {
    await browser.close();
    await server.close();
}
run.finish();

// SPDX-License-Identifier: GPL-3.0-or-later
//
// 悬停说明页面冒烟（无头浏览器，真的移动鼠标、真的按键）：界面自己画的提示框替代系统的 title 白框。zh、en、fr 各跑一遍：
//   ① 报告页（“上次 → 现在”的距离卡）：从标尺偏左的地方进入，停够 300ms 才出现；文字等于 report.dist.axis；
//      整个框在视口内、离窗口边不少于 8px；小三角在框朝向目标的那条边上、对准鼠标进入时的横坐标（键盘出来的对准目标中心），
//      鼠标在标尺里再挪，框不跟着走；目标上没有 title；鼠标挪到没有提示的地方就消失；
//   ② 开着时挪到读数胶囊上立刻换，文字等于胶囊的完整说明（与它给读屏的隐藏文字相同）；滚轮让它消失；
//   ③ 弱提示场景：推荐距离、右上角的小标签（贴着右边，框整体往里挪到离窗口边 8px）、提示行各悬停一次，文字对；
//   ④ 卡角的重测按钮：键盘 Tab 聚焦立刻出现，文字等于 aria-label（aria-label 不变）；Esc 消失、焦点不动；
//   ⑤ 目标从 DOM 里拿掉（页面重画）时框跟着消失；
//   ⑥ 距离页右栏的警告条：悬停出现，文字是完整的原句（一条一行，与给读屏的隐藏原句相同）；左栏电平卡的频宽胶囊同理；
//   ⑦ 报告页、距离页、接通页渲染后，界面 iframe 里没有带 title 属性的元素（白名单见 TITLE_ALLOWED）；
//   ⑧ 整页只有一个提示框：挂在 body 下、position: fixed、aria-hidden（读屏从目标自己那里拿完整说明）、不接收指针、
//      层级高于外壳里的所有层；淡入约 120ms，prefers-reduced-motion 时不做动画；
//   ⑨ 配方：距离卡里的（标尺、读数胶囊、推荐距离、小标签、提示行）是 lavender，其余（重测按钮、警告条、频宽胶囊、页眉）是 ink，
//      按框上的 data-variant 断言，不比像素颜色；从距离卡挪到卡外的重测按钮，配方与小三角一起换；
//      目标在深色面（.dk）上时两种配方各换深色面版本（墨色加一圈细边，薰衣草不加边）。
// 另外：页眉右上角临时挂一条提示，核对上方放不下时翻到目标下方、删掉 data-tip 后框消失；
// 临时造一个滚动容器，键盘 Tab 到起始在视口外的按钮：浏览器把它滚进来时框不收、对准它，再滚一点框跟着挪，
// 目标滚出视口才收起；鼠标出来的提示遇到滚动照旧收起；
// 提示开着时在标尺上方插进一块把它挤下去，框跟着下移、小三角仍对准鼠标进入时的横坐标，块拿掉后回到原处；
// 临时造一个按钮核对：悬停没满 300ms 就删掉或清空 data-tip，过了 300ms 仍不出框（清空又补回、指针没离开时，
// 移到目标的子元素上重新排队出框）；提示开着时目标里的后代切换 hidden 让目标变宽变高，框跟着挪；提示开着时目标经 class、style.display
// （自己或祖先）被藏起来，框收起；别处的元素连改 style、class 时框不收、位置不变、也不去查目标的布局，
// 目标的祖先改 style（没藏起来）才查、框跟着挪，框自己写 style 不引起新一轮检查；
// 在 1.5 倍缩放下核对框的字号、内边距跟着放大（与 1 倍时成比例），位置与间距按倍率换算。
// 没有浏览器时整套跳过（退出码 2），不是通过。
//
// 用法：node web-preview/tests/smoke-tooltip-page.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { NO_BROWSER_HINT, findBrowser, launchBrowser } from "./lib/browser.mjs";
import { startStaticServer } from "./lib/static-server.mjs";

const ROOT = repoRoot();
const run = createRun("悬停说明（页面）");
if (!findBrowser()) run.skip(NO_BROWSER_HINT);
const { default: STRINGS } = await import(pathToFileURL(path.join(ROOT, "web/app/report/report-strings.js")).href);
const { SCENES } = await import(pathToFileURL(path.join(ROOT, "web-preview/mock/report-fixtures.js")).href);

/**
 * 允许保留 title 属性的元素（选择器）。现在是空的：界面里所有悬停说明都走 data-tip。
 * 以后真有必须保留的（例如系统控件自己要的 title），加一条选择器并在这里写明为什么不能换成 data-tip。
 */
const TITLE_ALLOWED = [];

const FD = "document.getElementById('frame').contentDocument";
const M = "window.__MICIRI_MOCK__";
const VIEW = { width: 1400, height: 1000 };
const VIEW_BIG = { width: 1800, height: 1200 };

const server = await startStaticServer(ROOT);
const browser = await launchBrowser(VIEW);
try {
    const page = await browser.newPage();
    const q = (sel) => `${FD}.querySelector(${JSON.stringify(sel)})`;
    const tip = `${FD}.getElementById("sc-tip")`;
    const wait = (ms) => page.eval(`new Promise((r) => setTimeout(r, ${ms}))`);

    const open = async (query) => {
        await page.goto(`${server.url}/web-preview/index.html${query}`);
        await page.waitFor(`${FD}?.documentElement.dataset.ready === "1"`, {
            label: "首个快照应用后 data-ready 应为 1",
        });
        await page.eval(`${FD}.fonts.ready.then(() => 1)`);
    };
    // 换上报告场景并进报告页（做法同 smoke-report-page：先停掉界面自己开的那一轮接通观察）
    const report = async (query, scene, lang) => {
        await open(query);
        const snap = SCENES[scene]();
        await page.eval(
            `${M}.sim.cancel(), ${M}.mutate((s) => Object.assign(s, ${JSON.stringify(snap)}, { lang: ${JSON.stringify(lang)} }))`,
        );
        await wait(100);
        await page.eval(`${M}.sim.runningStep() === "connect" && ${M}.sim.cancel()`);
        await page.eval(`${q('.step[data-step="report"]')}.click()`);
        await page.waitFor(`!!${q('[data-part="report-page"]')}`, { label: `报告页（${scene}）` });
        await page.eval(`${FD}.fonts.ready.then(() => 1)`);
        await arm();
    };
    // 在 iframe 里记时间：最后一次 pointerover 的时刻，以及提示框出现、换字的时刻（都用同一个时钟）
    const arm = () =>
        page.eval(`(() => {
            const d = ${FD};
            const w = d.defaultView;
            const t = d.getElementById("sc-tip");
            if (!t) return false;
            w.__tt = { over: 0, shownAfter: null, switchedAfter: null, wasHidden: t.hidden, text: t.textContent };
            d.addEventListener("pointerover", () => { w.__tt.over = performance.now(); }, true);
            new w.MutationObserver(() => {
                const now = performance.now();
                if (!t.hidden && w.__tt.wasHidden) w.__tt.shownAfter = now - w.__tt.over;
                else if (!t.hidden && t.textContent !== w.__tt.text) w.__tt.switchedAfter = now - w.__tt.over;
                w.__tt.wasHidden = t.hidden;
                w.__tt.text = t.textContent;
            }).observe(t, { attributes: true, childList: true, subtree: true, characterData: true });
            return true;
        })()`);
    const timing = () => page.eval(`${FD}.defaultView.__tt`);
    const resetTiming = () =>
        page.eval(`Object.assign(${FD}.defaultView.__tt, { shownAfter: null, switchedAfter: null })`);

    // 元素上一点在顶层页面里的坐标（iframe 没有边框）：横向取宽度的 fx 处，纵向取中线；
    // 第三项是同一点在 iframe 视口里的横坐标，也就是 iframe 里指针事件的 clientX
    const point = (sel, fx = 0.5) =>
        page.eval(`(() => {
            const f = document.getElementById("frame").getBoundingClientRect();
            const e = ${q(sel)};
            if (!e) return null;
            const r = e.getBoundingClientRect();
            const x = r.x + r.width * ${fx};
            return [f.x + x, f.y + r.y + r.height / 2, x];
        })()`);
    const mouse = (x, y) => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    const hover = async (sel, fx = 0.5) => {
        const p = await point(sel, fx);
        run.check(!!p, `有元素 ${sel}`);
        if (p) await mouse(p[0], p[1]);
        return p;
    };
    const key = async (k, code, vk, modifiers = 0) => {
        for (const type of ["keyDown", "keyUp"])
            await page.send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: vk, modifiers });
    };
    const shown = (label) => page.waitFor(`${tip} && !${tip}.hidden`, { timeout: 3000, label });
    const isHidden = () => page.eval(`${tip}.hidden`);
    const hiddenSoon = (label) => page.waitFor(`${tip}.hidden`, { timeout: 2000, label });

    // 提示框与目标的几何：框、目标、视口、倍率，以及小三角的中心
    // （::after 的偏移从框的内边距盒算起、是未缩放的 px：加上框的细边宽与方块半宽 5px 才是中心离框外缘的距离）。
    // 另带配方（data-variant）、深色面标记，以及框底与小三角的计算底色（只比两者是否相同，不比具体颜色）
    const geom = (sel) =>
        page.eval(`(() => {
            const d = ${FD};
            const w = d.defaultView;
            const t = d.getElementById("sc-tip");
            const g = ${q(sel)}.getBoundingClientRect();
            const r = t.getBoundingClientRect();
            const cs = w.getComputedStyle(t);
            const a = w.getComputedStyle(t, "::after");
            const f = parseFloat(t.style.zoom) || 1;
            const bw = parseFloat(cs.borderTopWidth) || 0;
            const side = t.dataset.side;
            const ax = r.left + (bw + parseFloat(a.left) + 5) * f;
            const ay = side === "top" ? r.top + (bw + parseFloat(a.top) + 5) * f : r.bottom - (bw + parseFloat(a.bottom) + 5) * f;
            return {
                text: t.textContent,
                variant: t.dataset.variant,
                on: t.dataset.on ?? null,
                bw,
                arrowBw: parseFloat(a.borderRightWidth) || 0,
                boxBg: cs.backgroundColor,
                ring: cs.borderTopColor,
                arrowBg: a.backgroundColor,
                weight: cs.fontWeight,
                side,
                f,
                shell: parseFloat(d.getElementById("shell").style.zoom) || 1,
                vw: d.documentElement.clientWidth,
                vh: d.documentElement.clientHeight,
                tip: [r.left, r.top, r.right, r.bottom],
                target: [g.left, g.top, g.right, g.bottom],
                ax,
                ay,
                titled: ${q(sel)}.hasAttribute("title"),
            };
        })()`);
    // 通用几何判据：框在视口内（离边不少于 8px × 倍率）、与目标隔 8px × 倍率、不压目标、三角在朝向目标的边上，
    // 并对准 aim（鼠标进入时 iframe 里的横坐标，夹进目标左右之间）；aim 为 null（键盘出来的）时对准目标中心
    const checkGeom = (g, label, aim = null) => {
        const [l, t, r, b] = g.tip;
        const [tl, tt, tr, tb] = g.target;
        const edge = 8 * g.f;
        const inset = 18 * g.f;
        const cx = aim === null ? (tl + tr) / 2 : Math.max(tl, Math.min(aim, tr));
        const aimed = aim === null ? "目标中心" : "鼠标进入时的横坐标";
        run.eq(g.f, g.shell, `${label}：提示框的缩放倍率与外壳相同`);
        run.check(
            l >= edge - 0.5 && r <= g.vw - edge + 0.5 && t >= edge - 0.5 && b <= g.vh - edge + 0.5,
            `${label}：整个框在视口内，离窗口边不少于 ${edge}px（框 ${g.tip.map(Math.round)}，视口 ${g.vw}×${g.vh}）`,
        );
        run.check(g.side === "top" || g.side === "bottom", `${label}：框在目标的上方或下方（${g.side}）`);
        const gap = g.side === "top" ? tt - b : t - tb;
        run.check(Math.abs(gap - edge) <= 1, `${label}：框与目标隔 ${edge}px（实测 ${gap.toFixed(1)}）`);
        run.check(
            Math.abs(g.ay - (g.side === "top" ? b : t)) <= 1.5 * g.f,
            `${label}：小三角在框${g.side === "top" ? "下" : "上"}边（朝向目标）`,
        );
        const clamped = cx < l + inset || cx > r - inset;
        run.check(
            clamped ? Math.abs(g.ax - (cx < l + inset ? l + inset : r - inset)) <= 1 : Math.abs(g.ax - cx) <= 1,
            `${label}：小三角对准${aimed}（三角 ${g.ax.toFixed(1)}，${aimed} ${cx.toFixed(1)}）`,
        );
        run.eq(g.titled, false, `${label}：目标上没有 title 属性`);
    };
    // iframe 里带 title 属性的元素（白名单以外）
    const titled = () =>
        page.eval(`[...${FD}.querySelectorAll("[title]")]
            .filter((e) => !${JSON.stringify(TITLE_ALLOWED)}.some((s) => e.matches(s)))
            .map((e) => e.tagName.toLowerCase() + "." + [...e.classList].join(".") + " title=" + JSON.stringify(e.title))`);
    const away = () => hover(".brand"); // 页眉的品牌名：没有悬停说明
    const retestAny = '[data-part="card-retest"]:not([data-card="dir"])'; // 卡角的重测按钮（距离卡之外）
    // 配方：按框上的 data-variant 断言；小三角的底色只比关系——墨色三角沿用框底，薰衣草三角有自己的纯色
    // （薰衣草框的底是渐变，backgroundColor 是透明，三角若照搬框底就是透明的）
    const checkVariant = (g, variant, label) => {
        run.eq(g.variant, variant, `${label}：配方是 ${variant}`);
        if (variant === "ink") run.eq(g.arrowBg, g.boxBg, `${label}：小三角与框同一个底色`);
        else run.check(g.arrowBg !== "rgba(0, 0, 0, 0)", `${label}：小三角是不透明的纯色（${g.arrowBg}）`);
    };

    const sizeAt1 = {};
    for (const lang of ["zh", "en", "fr"]) {
        const T = STRINGS[lang];
        const qs = `?lang=${lang}&scale=1`;

        // ---- ⑦ 接通页 ----
        await open(qs);
        run.eq(await titled(), [], `${lang}：接通页里没有带 title 的元素`);

        // ---- ⑧ 提示框本身 ----
        await report(qs, "closer", lang);
        run.eq(
            await page.eval(`(() => {
                const t = ${tip};
                const cs = ${FD}.defaultView.getComputedStyle(t);
                return [${FD}.querySelectorAll(".sc-tip").length, t.parentElement === ${FD}.body, t.getAttribute("aria-hidden"),
                    t.getAttribute("role"), cs.position, cs.pointerEvents, Number(cs.zIndex) > 150, t.hidden];
            })()`),
            [1, true, "true", null, "fixed", "none", true, true],
            `${lang}：整页一个提示框，挂在 body 下，aria-hidden、不标 role，fixed、不接收指针、层级高于外壳各层，平时藏着`,
        );
        run.eq(await titled(), [], `${lang}：报告页里没有带 title 的元素`);

        // ---- ① 标尺：从偏左 30% 处进入，框与三角对准进入点；在标尺里再挪，框不跟着走 ----
        await away();
        const in1 = await hover('[data-part="compare"]', 0.3);
        await shown(`${lang}：悬停标尺，提示框出现`);
        const t1 = await timing();
        run.check(
            t1.shownAfter !== null && t1.shownAfter >= 290,
            `${lang}：停够约 300ms 才出现（实测 ${t1.shownAfter?.toFixed(0)}ms）`,
        );
        const g1 = await geom('[data-part="compare"]');
        run.eq(g1.text, T["report.dist.axis"], `${lang}：标尺的提示文字是 report.dist.axis`);
        checkGeom(g1, `${lang} 标尺`, in1[2]);
        checkVariant(g1, "lavender", `${lang} 标尺`);
        run.eq(g1.weight, "500", `${lang} 标尺：薰衣草配方的字重 500`);
        const mid = (g1.target[0] + g1.target[2]) / 2;
        run.check(
            g1.ax < mid - 20,
            `${lang}：从偏左处进入，三角在标尺中点左边（三角 ${g1.ax.toFixed(1)}，中点 ${mid.toFixed(1)}）`,
        );
        await hover('[data-part="compare"]', 0.7);
        await wait(50);
        const g1b = await geom('[data-part="compare"]');
        run.eq([g1b.tip, g1b.ax], [g1.tip, g1.ax], `${lang}：鼠标在标尺里挪到偏右处，框与三角不跟着走`);
        if (lang === "zh") sizeAt1.axis = [g1.tip[2] - g1.tip[0], g1.tip[3] - g1.tip[1]];
        run.eq(
            await page.eval(`(() => {
                const cs = ${FD}.defaultView.getComputedStyle(${tip});
                return [cs.animationName, cs.animationDuration, cs.whiteSpace, cs.fontFamily.includes("Mono")];
            })()`),
            ["fadeIn", "0.12s", "pre-line", false],
            `${lang}：淡入 0.12s、按 \\n 换行、用界面的无衬线字体`,
        );
        await away();
        await hiddenSoon(`${lang}：鼠标挪到没有提示的地方，提示框消失`);

        // ---- ② 开着时换到读数胶囊：立刻换；滚轮让它消失 ----
        await hover('[data-part="compare"]');
        await shown(`${lang}：再悬停标尺`);
        await resetTiming();
        const in2 = await hover('.dist .ev[data-k="dr"]');
        const t2 = await timing();
        run.check(
            t2.switchedAfter !== null && t2.switchedAfter < 100,
            `${lang}：开着时挪到读数胶囊，立刻换（实测 ${t2.switchedAfter?.toFixed(0)}ms）`,
        );
        const ev = await page.eval(`(() => {
            const c = ${q('.dist .ev[data-k="dr"]')};
            return [${tip}.textContent, c.dataset.tip, c.querySelector(".sr-only").textContent];
        })()`);
        run.check(!!ev[1] && ev[0] === ev[1] && ev[1] === ev[2], `${lang}：读数胶囊的提示是完整说明，与读屏文字相同`);
        const g2 = await geom('.dist .ev[data-k="dr"]');
        checkGeom(g2, `${lang} 读数胶囊`, in2[2]);
        checkVariant(g2, "lavender", `${lang} 读数胶囊`);
        // 开着时从距离卡里挪到卡外的重测按钮：立刻换成墨色，小三角跟着换
        const retest = retestAny;
        const inR = await hover(retest);
        const gR = await geom(retest);
        run.eq(
            gR.text,
            await page.eval(`${q(retest)}.getAttribute("aria-label")`),
            `${lang}：挪到重测按钮，立刻换成它的说明`,
        );
        checkVariant(gR, "ink", `${lang} 重测按钮（鼠标）`);
        run.eq(gR.weight, "400", `${lang} 重测按钮：墨色配方的字重 400`);
        run.check(gR.arrowBg !== g2.arrowBg, `${lang}：从薰衣草换到墨色，小三角的底色跟着换`);
        checkGeom(gR, `${lang} 重测按钮（鼠标）`, inR[2]);
        await hover('.dist .ev[data-k="dr"]');
        const p2 = await point('.dist .ev[data-k="dr"]');
        await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: p2[0], y: p2[1], deltaX: 0, deltaY: 120 });
        await hiddenSoon(`${lang}：滚轮让提示框消失`);

        // ---- ④ 重测按钮：键盘 Tab 聚焦立刻出现，Esc 消失 ----
        await away();
        const focused = await page.eval(`(() => {
            const b = ${q(retest)};
            if (!b) return null;
            b.parentElement.querySelector('[data-part="card-open"]').focus();
            return b.dataset.card;
        })()`);
        run.check(!!focused, `${lang}：有卡角的重测按钮`);
        await key("Tab", "Tab", 9);
        const kb = await page.eval(`(() => {
            const b = ${FD}.activeElement;
            return [b.dataset.part, b.dataset.card, b.matches(":focus-visible"), !${tip}.hidden, ${tip}.textContent,
                b.getAttribute("aria-label"), b.hasAttribute("title")];
        })()`);
        run.eq(kb.slice(0, 4), ["card-retest", focused, true, true], `${lang}：Tab 聚焦重测按钮，提示框立刻出现`);
        run.check(!!kb[5] && kb[4] === kb[5], `${lang}：重测按钮的提示文字等于它的 aria-label`);
        run.eq(kb[6], false, `${lang}：重测按钮上没有 title`);
        const gK = await geom(`${retest}[data-card="${focused}"]`);
        checkGeom(gK, `${lang} 重测按钮（键盘）`);
        checkVariant(gK, "ink", `${lang} 重测按钮（键盘）`);
        await key("Escape", "Escape", 27);
        run.eq(
            [await isHidden(), await page.eval(`${FD}.activeElement.dataset.part`)],
            [true, "card-retest"],
            `${lang}：Esc 让提示框消失，焦点留在按钮上`,
        );
        await key("Tab", "Tab", 9, 8);
        await key("Tab", "Tab", 9);
        run.eq(await isHidden(), false, `${lang}：离开再回来，提示框又出现`);
        await key("Tab", "Tab", 9, 8);
        run.eq(await isHidden(), true, `${lang}：焦点离开，提示框消失`);

        // ---- ⑤ 目标被拿掉 ----
        await hover('[data-part="compare"]');
        await shown(`${lang}：悬停标尺（拿掉之前）`);
        await page.eval(`${q('[data-part="compare"]')}.remove()`);
        await hiddenSoon(`${lang}：目标从 DOM 里拿掉，提示框跟着消失`);
        await away();

        // ---- ③ 弱提示：推荐距离、右上角的小标签 ----
        await report(qs, "maybeTooFar", lang);
        await away();
        const inRec = await hover('.dist [data-part="rec-dist"]');
        await shown(`${lang}：悬停推荐距离`);
        const rec = await page.eval(`(() => {
            const r = ${q('.dist [data-part="rec-dist"]')};
            return [${tip}.textContent, r.dataset.tip, r.querySelector(".sr-only").textContent];
        })()`);
        run.check(!!rec[1] && rec[0] === rec[1] && rec[1] === rec[2], `${lang}：推荐距离的提示是整句，与读屏文字相同`);
        const gRec = await geom('.dist [data-part="rec-dist"]');
        checkGeom(gRec, `${lang} 推荐距离`, inRec[2]);
        checkVariant(gRec, "lavender", `${lang} 推荐距离`);
        const inHint = await hover('.dist [data-part="hint"]');
        const gh = await geom('.dist [data-part="hint"]');
        run.eq(gh.text, T["report.dist.hint-read"], `${lang}：右上角小标签的提示是完整的一句`);
        checkGeom(gh, `${lang} 右上角小标签`, inHint[2]);
        checkVariant(gh, "lavender", `${lang} 右上角小标签`);
        // 小标签贴着距离卡右上角：居中放会出右边界，框整体往里挪到离窗口右边 8px，小三角仍对准小标签（checkGeom 已核对）
        const hintCx = (gh.target[0] + gh.target[2]) / 2;
        const hintW = gh.tip[2] - gh.tip[0];
        run.check(
            hintCx + hintW / 2 > gh.vw - 8 && Math.abs(gh.tip[2] - (gh.vw - 8)) <= 0.5,
            `${lang}：右上角小标签的提示贴右边，框往里挪到离窗口右边 8px（框右缘 ${gh.tip[2].toFixed(1)}）`,
        );
        await hover(".dist .dist__hint");
        run.eq(
            await page.eval(`[${tip}.textContent, ${tip}.dataset.variant]`),
            [T["report.dist.hint-read"], "lavender"],
            `${lang}：提示行的悬停说明是完整的一句，薰衣草配方`,
        );
        await away();
        await hiddenSoon(`${lang}：挪开后消失`);
        run.eq(await titled(), [], `${lang}：弱提示的报告页里没有带 title 的元素`);

        // ---- ⑥ 距离页右栏的警告条与电平卡的频宽胶囊 ----
        await open(`${qs}&scene=bandwidthLowCut`);
        await arm();
        await page.eval(`${q('.step[data-step="position"]')}.click()`);
        await page.waitFor(`!!${q('[data-part="position-bandwidth"] .pn__bw-bar[data-tip]')}`, {
            label: `${lang}：距离页右栏有警告条`,
        });
        await page.eval(`Promise.all(${q(".stk__track")}.getAnimations().map((a) => a.finished)).then(() => 1)`);
        run.eq(await titled(), [], `${lang}：距离页里没有带 title 的元素`);
        await away();
        const inBar = await hover('[data-part="position-bandwidth"] .pn__bw-bar', 0.2);
        await shown(`${lang}：悬停警告条`);
        const bar = await page.eval(`(() => {
            const b = ${q('[data-part="position-bandwidth"] .pn__bw-bar')};
            return [${tip}.textContent, b.dataset.tip, [...b.querySelectorAll(".sr-only")].map((n) => n.textContent).join("\\n"),
                [...b.querySelectorAll(".pn__bw-msg")].map((n) => n.textContent).join("\\n")];
        })()`);
        run.check(!!bar[1] && bar[0] === bar[1], `${lang}：警告条的提示是条上的完整说明`);
        run.eq(bar[1], bar[2], `${lang}：警告条的提示是完整的原句，一条一行，与读屏的隐藏原句相同`);
        run.check(bar[1] !== bar[3], `${lang}：提示里不是条上看得见的短句`);
        const gBar = await geom('[data-part="position-bandwidth"] .pn__bw-bar');
        checkGeom(gBar, `${lang} 警告条`, inBar[2]);
        checkVariant(gBar, "ink", `${lang} 警告条`);
        const inPill = await hover('[data-part="bandwidth-pill"]');
        const pill = await page.eval(`(() => {
            const p = ${q('[data-part="bandwidth-pill"]')};
            return [${tip}.textContent, p.dataset.tip ?? null, p.querySelector(".sr-only").textContent, p.hidden];
        })()`);
        run.eq(pill[3], false, `${lang}：电平卡的频宽胶囊显示着`);
        run.check(!!pill[1] && pill[0] === pill[1], `${lang}：频宽胶囊的提示是完整说明`);
        run.eq(pill[2], (pill[1] ?? "").split("\n").join(" "), `${lang}：频宽胶囊给读屏的隐藏文字与提示相同`);
        const gPill = await geom('[data-part="bandwidth-pill"]');
        checkGeom(gPill, `${lang} 频宽胶囊`, inPill[2]);
        checkVariant(gPill, "ink", `${lang} 频宽胶囊`);
        await away();
    }

    // ---- 上方放不下翻到下方：界面里现有的提示都放得下上方，借页眉右上角的语言开关临时挂一条，测完就删 ----
    await report("?lang=zh&scale=1", "closer", "zh");
    await page.eval(`${q(".lang")}.dataset.tip = ${JSON.stringify(STRINGS.zh["report.dist.hint-read"])}`);
    await away();
    const inLang = await hover(".lang");
    await shown("页眉：悬停临时挂的提示");
    const gt = await geom(".lang");
    run.eq(gt.side, "bottom", "页眉贴着窗口上边：上方放不下，提示框翻到目标下方");
    checkGeom(gt, "页眉（翻到下方）", inLang[2]);
    checkVariant(gt, "ink", "页眉");
    await page.eval(`delete ${q(".lang")}.dataset.tip`);
    await hiddenSoon("页眉：data-tip 删掉后提示框消失");
    await away();

    // ---- 键盘 Tab 到视口外的元素：浏览器在 focusin 之后把它滚进视口，那次滚动不能把框收掉 ----
    // 界面里现有的提示都在视口里，临时造一个贴着窗口下边的小滚动容器：上面一个没有提示的按钮，
    // 隔一大段空白是带提示的按钮，起始在视口之外；测完就删
    const sx = await page.eval(`(() => {
        const d = ${FD};
        const box = d.createElement("div");
        box.id = "tt-scroll";
        Object.assign(box.style, { position: "fixed", left: "40px", bottom: "20px", width: "220px", height: "60px", overflow: "auto" });
        const a = d.createElement("button");
        a.id = "tt-scroll-a";
        a.textContent = "A";
        const gap = d.createElement("div");
        gap.style.height = "600px";
        const b = d.createElement("button");
        b.id = "tt-scroll-b";
        b.textContent = "B";
        b.dataset.tip = ${JSON.stringify(STRINGS.zh["report.dist.axis"])};
        box.append(a, gap, b);
        d.body.append(box);
        box.addEventListener("scroll", () => { box.dataset.scrolls = String(Number(box.dataset.scrolls || 0) + 1); });
        a.focus();
        return [b.getBoundingClientRect().top, d.documentElement.clientHeight];
    })()`);
    run.check(sx[0] > sx[1], `键盘滚动：带提示的按钮起始在视口之外（顶 ${sx[0].toFixed(0)}，视口高 ${sx[1]}）`);
    await key("Tab", "Tab", 9);
    await wait(150);
    run.eq(
        await page.eval(`(() => {
            const box = ${q("#tt-scroll")};
            return [${FD}.activeElement.id, box.scrollTop > 0, Number(box.dataset.scrolls || 0) > 0, ${tip}.hidden];
        })()`),
        ["tt-scroll-b", true, true, false],
        "键盘滚动：Tab 到视口外的按钮，浏览器把它滚进来，提示框仍开着",
    );
    const gS0 = await geom("#tt-scroll-b");
    run.eq(gS0.text, STRINGS.zh["report.dist.axis"], "键盘滚动：文字是这个按钮的说明");
    checkGeom(gS0, "键盘滚动（滚进来之后）");
    checkVariant(gS0, "ink", "键盘滚动");
    // 再往回滚一点：目标还在视口里，框跟着下移同样的距离、仍对准目标中心
    await page.eval(`${q("#tt-scroll")}.scrollTop -= 10, 1`);
    await wait(100);
    const gS1 = await geom("#tt-scroll-b");
    run.eq(await isHidden(), false, "键盘滚动：滚一点，目标还在视口里，提示框不收");
    run.check(
        Math.abs(gS1.target[1] - gS0.target[1] - 10) <= 0.5 && Math.abs(gS1.tip[1] - gS0.tip[1] - 10) <= 0.5,
        `键盘滚动：目标与框一起下移 10px（目标 ${(gS1.target[1] - gS0.target[1]).toFixed(1)}，框 ${(gS1.tip[1] - gS0.tip[1]).toFixed(1)}）`,
    );
    checkGeom(gS1, "键盘滚动（跟着滚）");
    // 滚回顶上：目标整个滚出视口，收起
    await page.eval(`${q("#tt-scroll")}.scrollTop = 0, 1`);
    await hiddenSoon("键盘滚动：目标滚出视口，提示框收起");
    // 鼠标出来的照旧在滚动时收起：滚回能看见按钮，焦点挪走，鼠标悬停出框，再发一个原地的 scroll 事件
    // （不真的滚，免得鼠标底下换了元素，分不清是滚动收的还是离开目标收的）
    await page.eval(`(() => {
        const box = ${q("#tt-scroll")};
        box.scrollTop = box.scrollHeight;
        ${FD}.getElementById("tt-scroll-b").blur();
        return 1;
    })()`);
    await wait(100);
    await hover("#tt-scroll-b");
    await shown("鼠标滚动：悬停按钮，提示框出现");
    await page.eval(`${q("#tt-scroll")}.dispatchEvent(new Event("scroll")), 1`);
    run.eq(await isHidden(), true, "鼠标滚动：鼠标出来的提示，滚动时照旧收起");
    await page.eval(`${q("#tt-scroll")}.remove(), 1`);
    await away();

    // ---- 提示开着时目标被挤开：框跟着重新定位，小三角仍对准鼠标进入时的横坐标 ----
    const cmp = '[data-part="compare"]';
    const inPush = await hover(cmp, 0.3);
    await shown("挤开目标：悬停标尺");
    const gP0 = await geom(cmp);
    // 挤下去的量小于标尺半高：鼠标还停在标尺上，不会因为鼠标底下换了元素而收起
    const push = Math.max(4, Math.floor((gP0.target[3] - gP0.target[1]) / 3));
    await page.eval(`(() => {
        const s = ${FD}.createElement("div");
        s.id = "tt-push";
        s.style.height = "${push}px";
        ${q(cmp)}.before(s);
        return 1;
    })()`);
    await wait(50);
    const gP1 = await geom(cmp);
    run.eq(await isHidden(), false, "挤开目标：提示框仍开着");
    run.check(
        Math.abs(gP1.target[1] - gP0.target[1] - push) <= 0.5 && Math.abs(gP1.target[0] - gP0.target[0]) <= 0.5,
        `挤开目标：在目标上方插进 ${push}px 高的块，目标下移 ${(gP1.target[1] - gP0.target[1]).toFixed(1)}px`,
    );
    run.check(
        Math.abs(gP1.tip[1] - gP0.tip[1] - push) <= 0.5 && Math.abs(gP1.tip[0] - gP0.tip[0]) <= 0.5,
        `挤开目标：框跟着下移同样的距离，左右不动（下移 ${(gP1.tip[1] - gP0.tip[1]).toFixed(1)}px）`,
    );
    checkGeom(gP1, "挤开目标后", inPush[2]);
    await page.eval(`${FD}.getElementById("tt-push").remove(), 1`);
    await wait(50);
    const gP2 = await geom(cmp);
    run.eq(
        gP2.tip.map((v) => Math.round(v * 2)),
        gP0.tip.map((v) => Math.round(v * 2)),
        "挤开目标：块拿掉后，框回到原处",
    );
    await away();

    // ---- 等着出现时丢了文字、开着时目标被藏起来、无关元素的属性变动 ----
    // 临时造一个带提示的目标：固定位置的外框 #tt-h-wrap 里一个按钮 #tt-h-b（键盘从 #tt-h-a Tab 过来），另有一个无关的 #tt-h-other，
    // 再放一条 .tt-h-off 样式（display:none）；测完全部删掉。按钮做得够高，下面外框挪 10px 时鼠标仍停在按钮上
    const TT = STRINGS.zh["report.dist.axis"];
    const bEval = (js) =>
        page.eval(`(() => {
            const b = ${FD}.getElementById("tt-h-b");
            ${js};
            return 1;
        })()`);
    await page.eval(`(() => {
        const d = ${FD};
        const st = d.createElement("style");
        st.id = "tt-h-style";
        st.textContent = ".tt-h-off { display: none !important; }";
        const wrap = d.createElement("div");
        wrap.id = "tt-h-wrap";
        Object.assign(wrap.style, { position: "fixed", left: "420px", top: "300px", zIndex: "150" });
        const b = d.createElement("button");
        b.id = "tt-h-b";
        Object.assign(b.style, { width: "120px", height: "40px" });
        b.dataset.tip = ${JSON.stringify(TT)};
        const c = d.createElement("span"); // 按钮里居中的一小块：指针可以从按钮自己移到它上面
        c.id = "tt-h-c";
        Object.assign(c.style, { display: "inline-block", width: "30px", height: "30px" });
        b.append(c);
        wrap.append(b);
        const a = d.createElement("button"); // 键盘从它 Tab 到按钮 B
        a.id = "tt-h-a";
        a.textContent = "A";
        Object.assign(a.style, { position: "fixed", left: "560px", top: "300px" });
        const other = d.createElement("div");
        other.id = "tt-h-other";
        Object.assign(other.style, { position: "fixed", left: "700px", top: "300px", width: "10px", height: "10px" });
        d.body.append(st, a, wrap, other);
        return 1;
    })()`);

    // 悬停没满 300ms 就把 data-tip 删掉（再一轮是清成空串）：等过 300ms，提示框仍藏着，不出一个只有小三角的空框
    for (const [how, edit] of [
        ["删掉", "delete b.dataset.tip"],
        ["清空", 'b.dataset.tip = ""'],
    ]) {
        await away();
        await hover("#tt-h-b");
        await wait(100);
        run.eq(await isHidden(), true, `等待期间（${how}）：悬停 100ms，提示框还没出来`);
        await bEval(edit);
        await wait(450);
        run.eq(await isHidden(), true, `等待期间 data-tip 被${how}：过了 300ms，提示框仍藏着，不出空框`);
        // 对照：补回文字，鼠标挪开再回来，提示框能出来（这个目标本身是可以悬停出框的）
        await bEval(`b.dataset.tip = ${JSON.stringify(TT)}`);
        await away();
        await hover("#tt-h-b");
        await shown(`等待期间（${how}）对照：补回文字后再悬停，提示框出现`);
        run.eq(await page.eval(`${tip}.textContent`), TT, `等待期间（${how}）对照：框里是补回的文字`);
        await away();
        await hiddenSoon(`等待期间（${how}）对照：挪开后消失`);
    }

    // 等着出现时清空、又补回文字，指针一直没离开目标：指针移到目标的子元素上，重新排队，提示框出现，
    // 横坐标记在这一次进入（不是第一次进入）。不是移到子元素、原地不动则不会自己出来（没有新的 pointerover）
    await away();
    await hover("#tt-h-b", 0.9); // 按钮自己，不在子元素上
    await wait(100);
    await bEval('b.dataset.tip = ""');
    await wait(50);
    await bEval(`b.dataset.tip = ${JSON.stringify(TT)}`);
    await wait(450); // 过了原来该出现的时刻
    const inChild = await hover("#tt-h-c");
    const reshown = await page.waitFor(`${tip} && !${tip}.hidden`, { timeout: 1500, label: "提示框出现" }).then(
        () => true,
        () => false,
    );
    run.check(reshown, "等待期间清空又补回、指针没离开：移到目标的子元素上，重新排队，提示框出现");
    if (reshown) checkGeom(await geom("#tt-h-b"), "清空又补回后移到子元素", inChild[2]);
    await away();
    await hiddenSoon("清空又补回后移到子元素：挪开后消失");

    // 提示开着时把目标藏起来：目标自己或它的祖先，经 class 或 style.display
    for (const [how, apply, undo] of [
        ["目标自己加 class（display:none）", 'b.classList.add("tt-h-off")', 'b.classList.remove("tt-h-off")'],
        ["目标自己设 style.display = none", 'b.style.display = "none"', 'b.style.display = ""'],
        [
            "祖先加 class（display:none）",
            'b.parentElement.classList.add("tt-h-off")',
            'b.parentElement.classList.remove("tt-h-off")',
        ],
        ["祖先设 style.display = none", 'b.parentElement.style.display = "none"', 'b.parentElement.style.display = ""'],
    ]) {
        // 用键盘 Tab 出框、鼠标停在别处：鼠标停在目标上时，目标一藏，鼠标底下换了元素，指针事件自己就会收框。
        // 键盘出框也一样：焦点所在的元素被藏起来时浏览器会发 focusout，onFocusOut 同样收框。
        // 这两条都不是要测的，所以在 window 的捕获阶段拦下 focusout，只留 DOM 观察这一条路
        await away();
        await page.eval(`(() => {
            const w = ${FD}.defaultView;
            w.__blockFocusOut = (e) => e.stopPropagation();
            w.addEventListener("focusout", w.__blockFocusOut, true);
            ${FD}.getElementById("tt-h-a").focus();
            return 1;
        })()`);
        await key("Tab", "Tab", 9);
        await shown(`藏起目标（${how}）：Tab 聚焦，提示框出现`);
        run.eq(await page.eval(`${FD}.activeElement.id`), "tt-h-b", `藏起目标（${how}）：焦点在目标上`);
        await bEval(apply);
        // 不用 hiddenSoon：它超时会直接抛错，后面几种藏法就看不到了
        const closed = await page.waitFor(`${tip}.hidden`, { timeout: 1500, label: "提示框收起" }).then(
            () => true,
            () => false,
        );
        run.check(closed, `藏起目标（${how}）：提示框收起`);
        await bEval(undo);
        await page.eval(
            `${FD}.defaultView.removeEventListener("focusout", ${FD}.defaultView.__blockFocusOut, true), 1`,
        );
    }

    // 目标里的后代切换 hidden：目标变宽变高，框跟着挪（hidden 的切换在哪个元素上都要检查，不只看目标与祖先）。
    // 按钮 #tt-w-b 贴着窗口下边（用 bottom 定位：变高时往上长，框在上方，目标上边移动，框必须跟着动），
    // 里面一个宽 200、高 60 的块 #tt-w-c，先藏着；指针停在按钮上，换成显示再藏回去，鼠标始终还在按钮内
    await page.eval(`(() => {
        const d = ${FD};
        const wrap = d.createElement("div");
        wrap.id = "tt-w-wrap";
        Object.assign(wrap.style, { position: "fixed", left: "420px", bottom: "120px", zIndex: "150" });
        const w = d.createElement("button");
        w.id = "tt-w-b";
        Object.assign(w.style, { minWidth: "40px", minHeight: "24px" });
        w.dataset.tip = ${JSON.stringify(TT)};
        const c = d.createElement("div");
        c.id = "tt-w-c";
        Object.assign(c.style, { width: "200px", height: "60px" });
        c.hidden = true;
        w.append(c);
        wrap.append(w);
        d.body.append(wrap);
        return 1;
    })()`);
    await away();
    const inW = await hover("#tt-w-b");
    await shown("后代切换 hidden：悬停按钮，提示框出现");
    await wait(100);
    const gW0 = await geom("#tt-w-b");
    checkGeom(gW0, "后代切换 hidden（藏着时）", inW[2]);
    await page.eval(`${FD}.getElementById("tt-w-c").hidden = false, 1`);
    await wait(100);
    const gW1 = await geom("#tt-w-b");
    run.check(
        gW0.target[1] - gW1.target[1] > 10 && gW1.target[2] - gW1.target[0] > gW0.target[2] - gW0.target[0] + 100,
        `后代切换 hidden：显示出来后目标变宽变高（上边上移 ${(gW0.target[1] - gW1.target[1]).toFixed(1)}px，宽 ${(gW0.target[2] - gW0.target[0]).toFixed(0)}→${(gW1.target[2] - gW1.target[0]).toFixed(0)}）`,
    );
    run.eq(await isHidden(), false, "后代切换 hidden：目标变宽变高，提示框仍开着");
    run.check(
        Math.abs(gW0.tip[1] - gW1.tip[1] - (gW0.target[1] - gW1.target[1])) <= 0.5,
        `后代切换 hidden：框跟着目标上移同样的距离（目标 ${(gW0.target[1] - gW1.target[1]).toFixed(1)}，框 ${(gW0.tip[1] - gW1.tip[1]).toFixed(1)}）`,
    );
    checkGeom(gW1, "后代切换 hidden（显示后）", inW[2]);
    await page.eval(`${FD}.getElementById("tt-w-c").hidden = true, 1`);
    await wait(100);
    const gW2 = await geom("#tt-w-b");
    run.eq(await isHidden(), false, "后代切换 hidden：藏回去后提示框仍开着");
    run.eq(
        gW2.tip.map((v) => Math.round(v * 2)),
        gW0.tip.map((v) => Math.round(v * 2)),
        "后代切换 hidden：藏回去后，框回到原处",
    );
    checkGeom(gW2, "后代切换 hidden（藏回去后）", inW[2]);
    await away();
    await hiddenSoon("后代切换 hidden：挪开后消失");
    await page.eval(`${FD}.getElementById("tt-w-wrap").remove(), 1`);

    // 反例：提示开着时，别处的元素连改 style、class，框不收、位置不变，而且不为它们去查目标的布局
    // （给目标实例挂一个计数，数 getClientRects 与 getBoundingClientRect 被调了几次）；
    // 目标的祖先改了 style 但没藏起来：要查，框跟着目标挪；框自己写 style 不会引起新一轮检查
    await bEval(`
        const gcr = b.getClientRects.bind(b);
        const gbr = b.getBoundingClientRect.bind(b);
        b.__calls = 0;
        b.getClientRects = () => (b.__calls++, gcr());
        b.getBoundingClientRect = () => (b.__calls++, gbr())`);
    const calls = () => page.eval(`${FD}.getElementById("tt-h-b").__calls`);
    const zeroCalls = () => bEval("b.__calls = 0");
    await away();
    const inU = await hover("#tt-h-b");
    await shown("无关变动：悬停目标，提示框出现");
    await wait(100); // 让提示框自己写样式引起的观察回调先走完
    const gU0 = await geom("#tt-h-b");
    await zeroCalls();
    for (let i = 1; i <= 6; i++) {
        await bEval(`const o = ${FD}.getElementById("tt-h-other");
            o.style.width = "${10 + i * 7}px";
            o.style.opacity = "${i % 2 ? 0.5 : 1}";
            o.className = "${i % 2 ? "x" : ""}"`);
        await wait(20);
    }
    run.eq(await calls(), 0, "无关变动：别处的元素连改 style、class，没有去查目标的布局");
    run.eq(await isHidden(), false, "无关变动：提示框不收");
    const gU1 = await geom("#tt-h-b");
    run.eq([gU1.tip, gU1.side, gU1.ax], [gU0.tip, gU0.side, gU0.ax], "无关变动：框的位置、朝向、小三角都不变");
    // 祖先改 style、目标还看得见：框跟着下移 10px，仍对准鼠标进入时的横坐标
    await zeroCalls();
    await bEval('b.parentElement.style.top = "310px"');
    await wait(100);
    run.check((await calls()) > 0, "祖先改 style：检查了目标（计数有效，也说明祖先的变动没被漏掉）");
    run.eq(await isHidden(), false, "祖先改 style（没藏起来）：提示框仍开着");
    const gA = await geom("#tt-h-b");
    run.check(
        Math.abs(gA.target[1] - gU1.target[1] - 10) <= 0.5 && Math.abs(gA.tip[1] - gU1.tip[1] - 10) <= 0.5,
        `祖先改 style：目标与框一起下移 10px（目标 ${(gA.target[1] - gU1.target[1]).toFixed(1)}，框 ${(gA.tip[1] - gU1.tip[1]).toFixed(1)}）`,
    );
    checkGeom(gA, "祖先改 style 后", inU[2]);
    await wait(100);
    await zeroCalls();
    await wait(300);
    run.eq(await calls(), 0, "框重新定位时自己写 style：不引起新一轮检查（静置 300ms 没有再查目标）");
    await away();
    await hiddenSoon("无关变动：挪开后消失");
    await page.eval(`(() => {
        const d = ${FD};
        for (const id of ["tt-h-wrap", "tt-h-a", "tt-h-other", "tt-h-style"]) d.getElementById(id)?.remove();
        return 1;
    })()`);

    // ---- 深色面：两种配方各有深色面版本（整个外壳挂上 .dk，模拟深色面） ----
    // 平时（浅色面）两种配方都没有边
    const gLight = await (async () => {
        await hover('[data-part="compare"]');
        await shown("浅色面：悬停标尺");
        return geom('[data-part="compare"]');
    })();
    run.eq([gLight.on, gLight.bw], [null, 0], "浅色面：没有深色面标记，框没有边");
    await away();
    await hiddenSoon("浅色面：挪开后消失");
    await page.eval(`${FD}.getElementById("shell").classList.add("dk")`);
    const inDk = await hover('[data-part="compare"]');
    await shown("深色面：悬停标尺");
    const gDl = await geom('[data-part="compare"]');
    run.eq(
        [gDl.on, gDl.variant, gDl.bw, gDl.arrowBw],
        ["dark", "lavender", 0, 0],
        "深色面上的薰衣草：仍是薰衣草，不透明的浅框本身够醒目，不加边",
    );
    checkGeom(gDl, "深色面 标尺", inDk[2]);
    const inDkR = await hover(retestAny);
    const gDi = await geom(retestAny);
    run.eq(
        [gDi.on, gDi.variant, gDi.bw, gDi.arrowBw],
        ["dark", "ink", 1, 1],
        "深色面上的墨色：加一圈 1px 的浅色细边，小三角的两条斜边接着画同一圈边",
    );
    run.check(
        gDi.ring !== "rgba(0, 0, 0, 0)" && gDi.ring !== gDi.boxBg,
        `深色面上的墨色：细边是可见的颜色（${gDi.ring}）`,
    );
    checkGeom(gDi, "深色面 重测按钮", inDkR[2]);
    await page.eval(`${FD}.getElementById("shell").classList.remove("dk")`);
    await away();
    await hiddenSoon("深色面：挪开后消失");

    // ---- 减少动态 ----
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await hover('[data-part="compare"]');
    await shown("减少动态：悬停标尺");
    run.eq(
        await page.eval(`${FD}.defaultView.getComputedStyle(${tip}).animationName`),
        "none",
        "prefers-reduced-motion 时不做淡入",
    );
    await page.send("Emulation.setEmulatedMedia", { features: [] });
    await away();

    // ---- 1.5 倍缩放：框跟着放大，位置按倍率换算 ----
    await page.setViewport(VIEW_BIG.width, VIEW_BIG.height);
    await report("?lang=zh&scale=1.5", "closer", "zh");
    await away();
    await hover('[data-part="compare"]');
    await shown("1.5 倍：悬停标尺");
    const gb = await geom('[data-part="compare"]');
    run.eq(gb.shell, 1.5, "1.5 倍：外壳缩放是 1.5");
    checkGeom(gb, "1.5 倍 标尺");
    const big = [gb.tip[2] - gb.tip[0], gb.tip[3] - gb.tip[1]];
    run.check(
        !!sizeAt1.axis && big.every((v, i) => Math.abs(v - sizeAt1.axis[i] * 1.5) <= 2),
        `1.5 倍：提示框的宽高是 1 倍时的 1.5 倍（1 倍 ${sizeAt1.axis?.map(Math.round)}，1.5 倍 ${big.map(Math.round)}）`,
    );
    run.eq(page.errors, [], "页面没有报错");
} finally {
    await browser.close();
    server.close();
}
run.finish();

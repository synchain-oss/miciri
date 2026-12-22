// SPDX-License-Identifier: GPL-3.0-or-later
//
// 报告页面冒烟（无头浏览器）：预览页用假桥装载真源页面，端到端核对
//   ① 整页报告：顶部“最该改”与距离标尺，九张结果卡加“做了改动？”格，内容都在设计盒内、卡内不溢出；
//   ② 齿音与口水音卡片无色（不着绿）、过期卡变灰、未测卡写“未测试”；
//   ③ 报告动作：三个“我动过了”走 reportChange，快照回来后顶部换成过期的说法，并弹出确认框（写记下了什么、哪些结果过期，
//      “稍后”与 Esc 关窗、焦点回到点的按钮，“现在重测这几项”开始第一步）；“重测这几项”先开第一步，做完停在这一步的结果页，
//      点继续才落在下一项的准备页；
//   ④ 方向提示：方向卡上的小按钮进方向准备页；耳机麦没有方向卡；
//   ⑤ 复制结果：剪贴板可用时给提示条，不可用时弹出手动复制窗；
//   ⑥ 滚轮不会从报告翻回前一步；英文下没有占位符残留与汉字；
//   ⑦ 详情面板：点卡打开、Esc 与遮罩关闭、焦点还回去；过期卡写明已过期并能重测它所属的步骤；方向有雷达与四行表；
//      D/R 拍手太少时报告的卡、详情与距离步结果页都写出需要几次（中英法文）。
//   ⑧ 按钮措辞（写重测哪一步：重测距离、重测话筒指向）、首次测量、电流声写“高出背景噪声”；
//   ⑨ 证据画布：按 evidenceRev 取数、图例、Ctrl+滚轮横向缩放、Alt+滚轮与 ↑ ↓ 纵向放大（读数、截断红线、复位）、键盘、快照更新后缩放与焦点不丢、没有证据时整块不渲染；
//   ⑩ getEvidence 回 no-evidence、回 null、抛错：详情窗照常，没有画布与空框，页面不报错，恢复后能画出来；
//   ⑬ 单项重测：有结果的卡右上角有重测图标（名字写重测哪一步、为哪张卡，在卡内、不压住卡名，各场景 zh 与 en 都量），
//      点了开始产出它的整步、做完停在这一步的结果页（成功屏写“下一步：查看这一项的结果”，主按钮写“继续重测：{下一项}”或“回到报告”，
//      点了才走）；底噪在增益过期时先测增益（名字写“重测增益和底噪”）；方向先开准备页，做完同样停在结果页；
//      详情里有结果的卡都有重测按钮；取消（报告发起的、队列里的、准备页开始的）不显示成功屏，报告发起的回报告；
//      取消的桥调用抛错时这一步还在跑，之后正常做完仍算完成；不能测时去接通页。
//   ⑭ 重开窗口回到上次的页面（关窗重开，导航状态留在“处理器”里）：停在报告、结果页、准备页重开还在原处；从报告发起的重测进行中、
//      排队中途、等开始的准备页、成功屏上与结果页上（继续按钮还在）关窗重开，照样按队列走完回报告；停在结果页翻走就作废；
//      重开后取消回报告；连续重开两次不丢；点重测到第一份“在跑”
//      快照之间关窗也接得上；页面被强制换页（耳机麦没有方向步）时重测的去处作废；处理器给了坏值回接通页。
//   ⑮ 工程里存的上次结果：页顶一行写测于何时（中英法文、不是今年带年份、法语的最长写法），只占一行，最挤的场景加上它卡片仍不溢出；
//      “我动过了”不让它消失，做完新的一步就没了。重开工程时“处理器”读回了结果和存的页面：存的是报告，开窗首屏就是报告、
//      页顶那一行在；存的是别的页（或没存，回接通页）就落在那一页。
//   ⑯ 结果卡的内容不越过卡的内缘：九张卡都带“上次 → 现在”，常见读数、最宽的读数、最长的原因、方向与齿音最长的说明，
//      中英法三种语言、七档窗口缩放（0.5 到 2）、页顶有没有提示行（缺高频的带宽提示、工程里存的上次结果、两行都有）下，
//      卡里每个元素的下沿与右沿都不越过卡的内缘（法语重测后曾被切掉最后一行）；页顶没有提示行的常见场景放得下、不需要整页滚动；
//      中文“上次 → 现在”折行时“现在”两个字不拆开，中文的状态词（“话筒可能指向错误”）占一整行。
// 没有浏览器时整套跳过（退出码 2），不是通过。
//
// 用法：node web-preview/tests/smoke-report-page.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { NO_BROWSER_HINT, findBrowser, launchBrowser } from "./lib/browser.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { checkLegibility, checkFontRoles } from "./lib/legibility.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";
import { readText } from "./lib/files.mjs";

const ROOT = repoRoot();
const run = createRun("报告页（页面）");
const THRESHOLDS = JSON.parse(readText(ROOT, "thresholds.json"));
if (!findBrowser()) run.skip(NO_BROWSER_HINT);
const { default: STRINGS } = await import(pathToFileURL(path.join(ROOT, "web/app/report/report-strings.js")).href);
const { default: FLOW_STRINGS } = await import(pathToFileURL(path.join(ROOT, "web/app/flow/flow-strings.js")).href);
const { SCENES, restoredFrom, withBandwidthNotice } = await import(
    pathToFileURL(path.join(ROOT, "web-preview/mock/report-fixtures.js")).href
);
const { resultsFor } = await import(pathToFileURL(path.join(ROOT, "web-preview/mock/results.js")).href);

const FD = "document.getElementById('frame').contentDocument";
const M = "window.__MICIRI_MOCK__";

const server = await startStaticServer(ROOT);
const browser = await launchBrowser({ width: 1400, height: 1000 });
try {
    const page = await browser.newPage();
    await page.send("Emulation.setDeviceMetricsOverride", {
        width: 1400,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: 1400,
        screenHeight: 1000,
    });
    const q = (sel) => `${FD}.querySelector(${JSON.stringify(sel)})`;
    const qa = (sel) => `${FD}.querySelectorAll(${JSON.stringify(sel)})`;
    const exists = (sel) => page.eval(`!!${q(sel)}`);
    const text = (sel) => page.eval(`${q(sel)}?.textContent ?? null`);
    // 推荐距离是唯一写厘米的地方：查文案里有没有厘米数，要先把它拿掉
    const plain = (sel) =>
        page.eval(
            `(() => { const r = ${q(sel)}.cloneNode(true); r.querySelectorAll('[data-part="rec-dist"]').forEach((n) => n.remove()); return r.textContent; })()`,
        );
    const click = (sel) => page.eval(`${q(sel)}.click()`);
    const calls = () => page.eval(`${M}.calls.map((c) => [c.name, ...c.args])`);
    const load = async (query, scene) => {
        await page.openPreview(`${server.url}/web-preview/index.html${query}`);
        await show(scene, (/lang=(en|fr)/.exec(query) || [])[1] || "zh");
    };
    const show = async (scene, lang = "zh") => {
        const snap = typeof scene === "function" ? scene() : SCENES[scene]();
        // 开窗时落在接通页，界面已经自己开了一轮接通观察：停掉模拟里的那一轮和换场景放在同一拍里。
        // 停掉的那一刻信号还不正常，界面可能已经发出下一轮：等它到了也停掉。场景里信号正常，界面不再开
        await page.eval(
            `${M}.sim.cancel(), ${M}.mutate((s) => Object.assign(s, ${JSON.stringify(snap)}, { lang: ${JSON.stringify(lang)} }))`,
        );
        await page.eval(`new Promise((r) => setTimeout(r, 100))`);
        await page.eval(`${M}.sim.runningStep() === "connect" && ${M}.sim.cancel()`);
        await page.eval(`${q('.step[data-step="report"]')}.click()`);
        await page.waitFor(`!!${q('[data-part="report-page"]')}`, {
            label: `报告页（${typeof scene === "function" ? "自拟快照" : scene}）`,
        });
    };
    // 开始的测量：接通观察是界面在接通页上自己开的，不算
    const measured = async () =>
        (await calls()).filter((c) => c[0] === "startStep" && c[1] !== "connect").map((c) => c[1]);
    const settle = () => page.waitFor(`!!${q('[data-part="report-page"]')}`, { label: "报告页" });

    // ---- ① 整页报告 ----
    await load("", "veryBoomy");
    run.eq(await page.eval(`${q(".fix")}.dataset.tone`), "red", "T20 很混：顶部是红色");
    run.check((await text(".fix__head")).length > 4, "顶部有一句话");
    run.eq(await page.eval(`${qa(".rp__grid .rc")}.length`), 9, "九张结果卡");
    run.eq(await exists(".chg"), true, "有“做了改动？”格");
    run.eq(await page.eval(`${q('[data-part="distance"]')}.dataset.st`), "fresh", "距离卡");
    run.eq(await exists(".stk--report .rp"), true, "报告在整页容器里，没有叠卡的上下露出");
    run.eq(await page.eval(`${qa(".stk__peek")}.length`), 0, "报告页没有摘要卡");
    // 法语恢复结果的检查可略过顶部行高和图标，相关布局另由 smoke-fr-page 检查。
    // 有增益警告时允许卡片超出首屏底边，但仍要检查卡内溢出，并确认能滚到最后一行。
    const fitReport = async (skip = [], observeScroll) => {
        const { bad, needsScroll } = await page.eval(`(() => {
        const skip = ${JSON.stringify(skip)};
        const main = ${q("#main")}.getBoundingClientRect();
        const mayScroll = skip.includes("main");
        const rp = ${q(".rp")};
        const viewport = rp.getBoundingClientRect();
        const bottom = mayScroll ? Math.min(main.bottom, viewport.bottom) : main.bottom;
        const bad = [];
        let needsScroll = false;
        // 顶部卡片要留在顶部一行内，避免压住下方的读数卡。
        const top = ${q(".rp__top")}.getBoundingClientRect();
        for (const n of skip.includes("top") ? [] : ${qa(".rp .fix, .rp .dist")}) {
            if (n.getBoundingClientRect().bottom > top.bottom + 1) bad.push(n.className + " 超出顶部一行");
        }
        for (const n of ${qa(".rp .rc, .rp .fix, .rp .dist, .rp .chg, .rp__restored, .rp__bandwidth, .rp__bandwidth > span")}) {
            const r = n.getBoundingClientRect();
            if (r.left < main.left - 1 || r.right > main.right + 1 || r.top < main.top - 1 || (!mayScroll && r.bottom > bottom + 1)) bad.push(n.className + " 超出主区");
            if (mayScroll && r.bottom > bottom + 1) needsScroll = true;
            if (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1) bad.push((n.dataset.card || n.className || n.localName) + " 内容溢出");
        }
        // 卡角的重测图标叠在卡上：整个在卡内，不压住卡名、词和数字
        for (const b of skip.includes("icon") ? [] : ${qa(".rp .rc-slot__retest")}) {
            const card = b.parentElement.querySelector(".rc");
            const c = card.getBoundingClientRect();
            const r = b.getBoundingClientRect();
            const id = card.dataset.card;
            if (r.left < c.left - 0.5 || r.right > c.right + 0.5 || r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5) bad.push("重测图标超出卡 " + id);
            for (const t of card.querySelectorAll(".rc__eb .sc-eyebrow, .rc__word span, .rc__num b")) {
                const x = t.getBoundingClientRect();
                if (x.right > r.left && x.left < r.right && x.bottom > r.top && x.top < r.bottom) bad.push("重测图标压住了 " + id + " 的 " + t.className);
            }
        }
        if (needsScroll) {
            const overflowY = ${FD}.defaultView.getComputedStyle(rp).overflowY;
            if (rp.scrollHeight <= rp.clientHeight || !["auto", "scroll"].includes(overflowY)) {
                bad.push("卡片超出首屏，报告无法纵向滚动");
            } else {
                const start = rp.scrollTop;
                rp.scrollTop = rp.scrollHeight;
                const rowTop = ${q(".rp__grid .chg")}.getBoundingClientRect().top;
                const lastRow = [...${qa(".rp__grid > *")}]
                    .map((n) => n.getBoundingClientRect())
                    .filter((r) => Math.abs(r.top - rowTop) <= 1);
                if (lastRow.some((r) => r.top < Math.max(main.top, viewport.top) - 1 || r.bottom > bottom + 1)) {
                    bad.push("报告滚到底时最后一行卡片未完整显示");
                }
                rp.scrollTop = start;
            }
        }
        return { bad, needsScroll };
    })()`);
        observeScroll?.(needsScroll);
        return bad;
    };
    run.eq(await fitReport(), [], "报告里的卡片都在主区内、内容不溢出（卡内不滚动）");
    // “下一步：录音”在“最该改”卡内容区的右下角：靠右缘；整个在建议文字与按钮列的下面（与最后一条建议同一水平或更低），不压它们
    async function nextProblems(label) {
        const bad = await page.eval(`(() => {
            const rect = (s) => ${FD}.querySelector(s).getBoundingClientRect();
            const fix = rect(".fix");
            const next = rect('.fix [data-part="report-phrase"]');
            const acts = rect(".fix__acts");
            const btns = rect(".fix__btns");
            const lastAct = ([...${qa(".fix__acts li")}].pop() || ${q(".fix__acts")}).getBoundingClientRect();
            const pad = parseFloat(${FD}.defaultView.getComputedStyle(${q(".fix")}).paddingRight);
            const bad = [];
            if (Math.abs(fix.right - 1 - pad - next.right) > 2) bad.push("没靠内容区右缘");
            if (next.bottom < lastAct.bottom - 1) bad.push("比最后一条建议高");
            if (next.top < btns.bottom - 1) bad.push("压住按钮列");
            if (next.left < acts.right - 1) bad.push("压住建议列表");
            if (next.bottom > fix.bottom + 1 || next.left < fix.left) bad.push("出了卡片");
            return bad;
        })()`);
        return bad.map((b) => `${label}：${b}`);
    }
    run.eq(await nextProblems("veryBoomy"), [], "T20 很混：录音入口在右下角，不压左边的字与按钮列");

    // ---- ② 色调与未测 ----
    const tone = (id) => page.eval(`${q(`.rp .rc[data-card="${id}"]`)}.dataset.tone`);
    run.check((await tone("sib")) === "green" && (await tone("mouth")) === "green", "齿音与口水音优秀：绿色");
    run.eq(await text('.rp .rc[data-card="sib"] .rc__word'), "优秀", "齿音卡的词是三档的词“优秀”，不是“正常”");
    run.eq(await page.eval(`${q('.rp .rc[data-card="dir"]')}.dataset.st`), "none", "方向没测：灰色未测卡");
    run.check((await text('.rp .rc[data-card="dir"]')).includes("未测试"), "未测卡写“未测试”，不写“可信”");
    run.eq(await page.eval(`${qa(".dist__list .ev")}.length`), 3, "第一次测位置也列三项读数");

    // ---- ③ 报告动作 ----
    await click(".chg .sc-btn:nth-of-type(1)");
    await page.waitFor(`${q(".fix")}?.dataset.tone === "gray"`, { label: "调了增益后顶部变成灰色" });
    run.eq(
        (await calls()).some((c) => c[0] === "reportChange" && c[1] === "gain"),
        true,
        "“我调了增益”走 reportChange",
    );
    run.eq((await page.eval(`${qa('.rp .rc[data-st="stale"]')}.length`)) > 0, true, "过期的卡变成虚线灰卡");
    run.check((await text(".fix__head")).includes("增益"), "顶部写“增益改过了”");
    // 点了“我调了增益”：弹出确认框，写记下了什么、哪些结果过期了；“稍后”关窗，焦点回到点的那个按钮
    const dialogShown = () => page.eval(`!${q('[data-part="change-dialog"]')}?.closest("[hidden]")`);
    await page.waitFor(`!${q('[data-part="change-dialog"]')}?.closest("[hidden]")`, { label: "调了增益后弹出确认框" });
    run.eq(
        [
            await text('[data-part="change-dialog"] .sc-modal__title'),
            await page.eval(`${q('[data-part="change-dialog"]')}.dataset.kind`),
            (await text('[data-part="change-body"]')).includes("增益"),
            await page.eval(`${qa('[data-part="change-dialog"] button')}.length`),
            await text('[data-part="change-now"]'),
            await text('[data-part="change-later"]'),
        ],
        ["已记下：你调了增益", "gain", true, 2, "现在重测这几项", "稍后"],
        "确认框：标题记下调了增益，正文说哪些结果过期，两个按钮“现在重测这几项”和“稍后”",
    );
    run.eq(
        await page.eval(`${FD}.activeElement?.dataset?.part`),
        "change-now",
        "确认框打开时焦点在主按钮“现在重测这几项”上",
    );
    run.eq(await page.eval(`${q("#main")}.hasAttribute("inert")`), true, "确认框打开时背景不可操作");
    await click('[data-part="change-later"]');
    await page.waitFor(`${q('[data-part="change-dialog"]')}?.closest("[hidden]") !== null`, {
        label: "稍后关闭确认框",
    });
    run.eq(await dialogShown(), false, "点“稍后”：确认框关了");
    run.eq(
        [await page.eval(`${q("#main")}.hasAttribute("inert")`), await page.eval(`${FD}.activeElement?.dataset?.part`)],
        [false, "change-gain"],
        "关窗后背景恢复，焦点回到“我调了增益”按钮",
    );
    run.eq(await measured(), [], "点“稍后”不开始任何测量");
    // Esc 等于“稍后”
    await click('[data-part="change-gain"]');
    await page.waitFor(`!${q('[data-part="change-dialog"]')}?.closest("[hidden]")`, { label: "再点一次又弹出确认框" });
    await page.eval(
        `${FD}.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
    );
    await page.waitFor(`${q('[data-part="change-dialog"]')}?.closest("[hidden]") !== null`, {
        label: "Esc 关闭确认框",
    });
    run.eq(await measured(), [], "Esc 关窗，不开始任何测量");
    await click(".fix__btns .sc-btn--cta");
    await page.waitFor(`${M}.calls.some((c) => c.name === "startStep" && c.args[0] !== "connect")`, {
        label: "重测这几项开始第一步",
    });
    run.eq(await measured(), ["gain"], "重测这几项：先开第一步（增益）");
    await page.eval(`${M}.sim.advance(100)`);
    // 做完一步停在这一步自己的结果页，上面是继续按钮；点了才去下一项的准备页，下一项由用户自己点开始
    await page.waitFor(`${q('[data-part="result"]')}?.dataset.step === "gain"`, {
        timeout: 8000,
        label: "第一步做完后落在增益的结果页",
    });
    run.eq(
        [await text('[data-retest="continue"]'), await exists('[data-retest="continue"].sc-btn--cta')],
        ["继续重测：底噪", true],
        "增益结果页：主按钮写“继续重测：底噪”",
    );
    run.eq((await measured()).length, 1, "停在结果页：界面不替用户开下一步");
    await click('[data-retest="continue"]');
    await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "quiet"`, {
        timeout: 8000,
        label: "点继续后落在下一步的准备页",
    });
    run.eq((await measured()).length, 1, "下一步由用户自己点开始，界面不替他开");
    // 点“现在重测这几项”：和报告顶部卡的“重测这几项”一样，开始第一步
    await load("", "veryBoomy");
    await click('[data-part="change-position"]');
    await page.waitFor(`!${q('[data-part="change-dialog"]')}?.closest("[hidden]")`, { label: "挪了位置后弹出确认框" });
    run.eq(
        [
            await text('[data-part="change-dialog"] .sc-modal__title'),
            (await text('[data-part="change-body"]')).includes("位置"),
        ],
        ["已记下：你挪了位置", true],
        "挪了位置：标题与正文写位置",
    );
    await click('[data-part="change-now"]');
    await page.waitFor(`${M}.calls.some((c) => c.name === "startStep" && c.args[0] !== "connect")`, {
        label: "“现在重测这几项”开始第一步",
    });
    run.eq(await measured(), ["gain"], "“现在重测这几项”：先开第一步（增益），后面的排队");
    run.eq(await dialogShown(), false, "开始后确认框已关");
    await load("", "veryBoomy");
    await click('[data-part="change-room"]');
    await page.waitFor(`!${q('[data-part="change-dialog"]')}?.closest("[hidden]")`, { label: "换了房间后弹出确认框" });
    run.eq(
        await text('[data-part="change-dialog"] .sc-modal__title'),
        "已记下：你换了房间",
        "换了房间：标题写换了房间",
    );
    await click('[data-part="change-later"]');
    // 增益偏低时，底噪卡加一句说明，顶部卡按警告、建议和按钮所需的高度排布。
    let tallReportNeedsScroll = false;
    for (const [query, lang] of [
        ["", "zh"],
        ["?lang=en", "en"],
        ["?lang=fr", "fr"],
    ]) {
        await load(query, "ready");
        const warn = '.fix [data-part="fix-warn"]';
        run.eq(await exists(warn), false, `${lang}：增益合适时顶部没有警告`);
        run.eq(await exists(".rp[data-fix-warn]"), false, `${lang}：无警告时报告没有警告布局标记`);
        run.eq(
            await page.eval(`${FD}.defaultView.getComputedStyle(${q(".rp__top")}).height`),
            "224px",
            `${lang}：无警告时顶部一行高 224px`,
        );
        // 底噪卡底部的可信度：增益偏低时写“存疑”（灰色），增益合适时仍写“可信”（绿色）
        const conf = '.rc[data-card="noise"] .rc__conf';
        const confOf = async () => [await text(conf), await page.eval(`${q(`${conf} .sc-dot`)}.dataset.tone`)];
        run.eq(
            await confOf(),
            [{ zh: "可信", en: "Reliable", fr: "Fiable" }[lang], "green"],
            `${lang}：增益合适时底噪卡底部写可信`,
        );
        await page.eval(
            `${M}.mutate((s) => { s.results.gain = { ...s.results.gain, band: "quiet", tone: "amber" }; })`,
        );
        await page.waitFor(`!!${q('.rc[data-card="noise"] .rc__note')}`, { label: `${lang}：底噪卡带增益偏低的说明` });
        run.eq(
            [
                await exists(`.fix__head + [data-part="fix-warn"] + .fix__row`),
                await page.eval(`${q(warn)}?.getAttribute("role")`),
                await page.eval(`${q(warn)}?.getAttribute("aria-label")`),
                await page.eval(`${q(warn)}?.dataset.tone`),
                await text(`${warn} .sc-banner__text`),
            ],
            [true, "note", FLOW_STRINGS[lang]["flow.qr.warning"], "red", STRINGS[lang]["report.fx.lowgain"]],
            `${lang}：增益偏低时，标题和建议之间有红色警告横幅`,
        );
        run.eq(await exists(`${warn}.sc-banner--red`), true, `${lang}：顶部警告带红色横幅类名`);
        run.eq(await exists(`${warn} svg.sc-banner__icon`), true, `${lang}：顶部警告带 SVG 图标`);
        run.eq(
            [
                await text('.rc[data-card="noise"] .rc__word'),
                await page.eval(`${q('.rc[data-card="noise"]')}.dataset.tone`),
            ],
            [{ zh: "存疑", en: "Uncertain", fr: "Incertain" }[lang], "gray"],
            `${lang}：底噪卡显示灰色存疑`,
        );
        run.eq(
            await confOf(),
            [{ zh: "存疑", en: "Uncertain", fr: "Incertain" }[lang], "gray"],
            `${lang}：增益偏低时底噪卡底部写存疑、灰色`,
        );
        await page.eval(`${FD}.fonts.ready.then(() => 1)`);
        run.eq(await fitReport(["main"]), [], `${lang}：增益偏低时卡片内容完整，末行可见`);
        run.eq(await nextProblems(lang), [], `${lang}：增益偏低时录音入口留在右下角`);

        for (const [key, roomOverride] of [
            ["report.fx.room1.h", ""],
            ["report.fx.room3.h", 's.fixes = ["room", "gain"]; s.advice.room = "move-closer-then-treat";'],
        ]) {
            await show("room1Dir", lang);
            await page.eval(
                `${M}.mutate((s) => { s.results.gain = { ...s.results.gain, band: "quiet", tone: "amber" }; ${roomOverride} })`,
            );
            const label = `${lang} ${key} 加增益警告和方向按钮`;
            await page.waitFor(
                `!!${q(warn)} && ${q(".fix__head")}.textContent === ${JSON.stringify(STRINGS[lang][key])}`,
                { label },
            );
            run.eq(
                [
                    await exists('.rc-slot[data-dirhint="card"] .rc[data-card="dir"] .rc-slot__go'),
                    await exists('.fix__acts [data-dirhint="act"]'),
                    await page.eval(`${qa(".fix__btns .sc-btn")}.length`),
                ],
                [true, false, 1],
                `${label}：方向小按钮在方向卡，顶部只留主按钮`,
            );
            await page.eval(`${FD}.fonts.ready.then(() => 1)`);
            run.eq(await fitReport(["main"]), [], `${label}：报告卡片内容完整，末行可见`);
            run.eq(await nextProblems(label), [], `${label}：录音入口留在右下角`);
        }

        for (const [scene, key, count] of [
            ["lowConfidence", "report.fx.low.h", 2],
            ["voicePoor", "report.fx.voice.low.h", 4],
            // 卡内容压缩后上面两个场景都放得下了；九张卡都写“再测一次”加最长的原因，仍比整页高，靠它盯住整页滚动
            ["retestedWhy", null, 0],
        ]) {
            await show(scene, lang);
            await page.eval(
                `${M}.mutate((s) => { s.results.gain = { ...s.results.gain, band: "quiet", tone: "amber" }; })`,
            );
            const label = `${lang} ${scene} 加增益警告`;
            await page.waitFor(`!!${q(warn)}`, { label });
            if (key) run.eq(await text(".fix__head"), STRINGS[lang][key].replace("{n}", count), `${label}：顶部卡标题`);
            if (scene === "lowConfidence") {
                const steps = ["gain", "quiet", "room"]
                    .map((id) => STRINGS[lang][`report.sn.${id}`])
                    .join(FLOW_STRINGS[lang]["flow.list.sep"]);
                run.eq(
                    await text(".fix__acts li:last-child span:last-child"),
                    STRINGS[lang]["report.fx.low.a3.low"].replace("{steps}", steps),
                    `${label}：重测建议列出增益、底噪和房混`,
                );
            }
            await page.eval(`${FD}.fonts.ready.then(() => 1)`);
            run.eq(
                await fitReport(["main"], (needsScroll) => {
                    tallReportNeedsScroll ||= needsScroll;
                }),
                [],
                `${label}：报告卡片内容完整，末行可见`,
            );
        }
    }
    run.check(tallReportNeedsScroll, "九个带增益警告的灰卡、人声较差和再测一次场景中，至少一个需要整页滚动");

    // ---- ④ 方向提示、耳机麦 ----
    await load("", "veryBoomy");
    run.eq(await exists(".rc-slot__go"), true, "card-button：方向卡上有小按钮");
    await click(".rc-slot__go");
    await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "direction"`, { label: "小按钮进方向准备页" });
    await load("", "conflicting");
    run.eq(await page.eval(`${q(".fix")}.dataset.tone`), "green", "说不准：距离不进最该改，顶部仍是绿的");
    run.eq(await page.eval(`${qa(".fix__btns .sc-btn")}.length`), 2, "主按钮下只有方向次按钮，录音入口不在这一列");
    run.check(await exists('.fix__next [data-part="report-phrase"]'), "conflicting 报告有下一步：录音入口");
    run.eq(
        await page.eval(`${q(".fix__row > :last-child")}.className`),
        "fix__next",
        "录音入口自己占右列的第二格（右下角），不在主按钮那一列里",
    );
    run.eq(await nextProblems("conflicting"), [], "录音入口在右下角，不压左边的字与按钮列");
    await click(".fix__btns .sc-btn:not(.sc-btn--cta)");
    await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "direction"`, { label: "次要按钮进方向准备页" });
    await load("", "veryBoomy");
    await page.eval(`${M}.mutate((s) => { s.micType = "headset"; })`);
    await page.waitFor(`${q(".rp__grid")}?.dataset.n === "8"`, { label: "耳机麦：八张卡" });
    run.eq(
        [await exists('.rp .rc[data-card="dir"]'), await exists(".rc-slot__go")],
        [false, false],
        "耳机麦没有方向卡与小按钮",
    );

    // ---- ⑤ 复制结果 ----
    await load("", "ready");
    run.eq(await page.eval(`${q(".fix")}.dataset.tone`), "green", "都好：绿色");
    await page.eval(`(() => {
        const w = ${FD}.defaultView;
        w.__copied = null;
        Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { w.__copied = t; } } });
    })()`);
    await click(".fix__btns .sc-btn--cta");
    await page.waitFor(`${FD}.defaultView.__copied !== null`, { label: "复制写进剪贴板" });
    run.check((await page.eval(`${FD}.defaultView.__copied`)).startsWith("Miciri"), "复制的是一句话结果");
    run.eq(await page.eval(`${q('[data-part="toast"]')}.dataset.state`), "report.copied", "复制成功给提示条");
    await page.eval(`(() => {
        const w = ${FD}.defaultView;
        Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } });
        ${FD}.execCommand = () => false;
    })()`);
    await click(".chg .sc-btn:last-of-type");
    await page.waitFor(`!${q('[data-part="copy-manual"]')}?.closest("[hidden]")`, {
        label: "复制不可用时弹出手动复制窗",
    });
    run.check(
        (await page.eval(`${q('[data-part="copy-manual"] textarea')}.value`)).startsWith("Miciri"),
        "手动复制窗里是同一句话",
    );

    // ---- 流程页的挂账 ----
    await load("", "veryBoomy");
    await page.eval(
        `${M}.mutate((s) => { s.steps.gain.durationSec = 0; s.steps.gain.status = "idle"; delete s.results.gain; })`,
    );
    await page.eval(`${q('.step[data-step="gain"]')}.click()`);
    await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "gain"`, { label: "增益准备页" });
    run.check(!(await text('[data-part="prep"]')).includes("约 0"), "计划时长为 0：准备页不写“约 0 秒”");
    await page.eval(
        `${M}.mutate((s) => { delete s.bands; s.steps.gain.status = "done"; s.results.gain = ${JSON.stringify(SCENES.ready().results.gain)}; })`,
    );
    await page.waitFor(`${q('[data-part="result"]')}?.dataset.step === "gain"`, { label: "缺 bands 时仍是结果页" });
    run.eq(await exists('[data-part="prep"]'), false, "缺 bands：结果页不退回准备页");
    // 连接页不自动开始；点“重新检测”立刻切到运行视图，取消回到连接页且不再自动重启
    await load("", "veryBoomy");
    const connectStarts = async () => (await calls()).filter((c) => c[0] === "startStep" && c[1] === "connect").length;
    const startsBefore = await connectStarts();
    await page.eval(`${q('.step[data-step="connect"]')}.click()`);
    await page.waitFor(`!!${q('[data-part="connect"]')}`, { label: "连接页" });
    await page.eval(`${M}.mutate((s) => { s.connect.signalState = "no-callback"; s.connect.callbackAgeSec = 3; })`);
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "nocb"`, { label: "没收到音频的诊断" });
    await page.eval(`new Promise((r) => setTimeout(r, 200))`);
    run.eq(await connectStarts(), startsBefore, "连接页出现时不自动开始连接步");
    await click(".pn__cta .sc-btn:not(.sc-btn--cta)");
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "1"`, { label: "点重新检测进入运行视图" });
    await page.waitFor(`${M}.sim.runningStep() === "connect"`, { label: "重新检测调用 startStep(connect)" });
    run.eq(await connectStarts(), startsBefore + 1, "只开了一轮");
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消回到连接页" });
    await page.eval(`new Promise((r) => setTimeout(r, 200))`);
    run.eq(await connectStarts(), startsBefore + 1, "取消后不再自动重启");

    // ---- ⑥ 滚轮、英文 ----
    await load("", "veryBoomy");
    await page.eval(`${q("#main")}.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true }))`);
    await page.eval(`new Promise((r) => setTimeout(r, 200))`);
    run.eq(await page.eval(`${q(".stk")}.dataset.step`), "report", "滚轮不会从报告翻回前一步");
    await load("?lang=en", "closer");
    const en = await page.eval(`${q(".rp")}.textContent`);
    run.check(!/[{}]|undefined|null/.test(en), "英文报告没有占位符残留");
    run.check(!/[一-鿿]/.test(en), "英文报告里没有汉字");
    await load("", "closer");
    const zh = await page.eval(`${q(".rp")}.textContent`);
    run.check(!/[{}]|undefined|null/.test(zh), "中文报告没有占位符残留");
    run.check(!/零延迟|绝对/.test(zh), "文案里没有禁用措辞");
    run.check(!/厘米|\bcm\b/.test(await plain(".rp")), "报告里除推荐距离外没有厘米数");

    // ---- ⑦ 详情面板 ----
    const open = (id) =>
        page.eval(`(() => { const b = ${q(`[data-part="card-open"][data-card="${id}"]`)}; b.focus(); b.click(); })()`);
    const shown = () => page.eval(`!${q('[data-part="detail"]')}.parentElement.hidden`);
    const inert = () => page.eval(`${q("#main")}.hasAttribute("inert")`);
    const esc = () =>
        page.eval(`${FD}.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await load("", "veryBoomy");
    run.eq(await page.eval(`${qa('[data-part="card-open"]')}.length`), 9, "每张卡都有“查看详情”按钮");
    const topmost = await page.eval(`(() => {
        const b = ${q('[data-part="dir-go"]')};
        const r = b.getBoundingClientRect();
        const hit = ${FD}.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return hit === b || b.contains(hit);
    })()`);
    run.eq(topmost, true, "方向卡的小按钮在“查看详情”按钮之上，真的点得到（不是只能 .click()）");
    await open("level");
    run.eq(await shown(), true, "点增益卡：详情面板打开");
    run.eq(await text("#dt-title"), "增益", "面板标题是卡名");
    run.check((await page.eval(`${qa(".dt__tbl tbody tr")}.length`)) >= 3, "表格有读数行");
    run.eq(await page.eval(`${qa('.dt__tbl tr[data-hl="1"]')}.length`), 1, "表格有一行高亮");
    // 详情面板是深色面，小字保持 400（shell-glass.css 的 .dk 把 --fw-ui 设回 400）。表格里的读数是等宽拉丁数字，
    // Miciri Mono 有了 500 的字面之后，写死 500 会让它们在深色面上第一次画成半粗。
    const tableWeights = await page.eval(
        `[...new Set([...${qa(".dt__tbl td b")}].map((e) => ${FD}.defaultView.getComputedStyle(e).fontWeight))]`,
    );
    run.eq(tableWeights, ["400"], "详情表格里的读数在深色面上保持 400，不因 Miciri Mono 有了 500 而变半粗");
    run.eq(await inert(), true, "打开后背景 inert");
    run.eq(await page.eval(`${FD}.activeElement.dataset.part`), "detail-close", "焦点在关闭按钮上");
    run.eq(await exists(".dt__stale"), false, "有效的卡不写“已过期”");
    await esc();
    run.eq(await shown(), false, "Esc 关闭");
    run.eq(await inert(), false, "关闭后背景恢复");
    run.eq(await page.eval(`${FD}.activeElement.dataset.card`), "level", "焦点回到打开它的卡");
    await open("noise");
    await page.eval(`${q('[data-part="detail"]')}.parentElement.click()`);
    run.eq(await shown(), false, "点遮罩关闭");
    await open("dir");
    run.check((await text('[data-part="detail"]')).includes("暂未测试"), "方向没测：写明暂未测试");
    await click(".dt__cta .sc-btn");
    run.eq(await shown(), false, "点“去测这一项”后面板关闭");
    run.eq(await page.eval(`${q(".stk")}.dataset.step`), "direction", "去的是方向的准备页");
    run.eq((await measured()).length, 0, "没有直接开始测量");

    await load("", "staleGain");
    await open("sib");
    run.eq(await page.eval(`${q('[data-part="detail"]')}.dataset.stale`), "1", "过期的齿音卡：面板标过期");
    run.check((await text(".dt__stale")).includes("调整之前"), "面板写“这是你调整之前的读数”");
    await click(".dt__cta .sc-btn");
    run.eq(await measured(), ["position"], "点“重测这一项”只开始它所属的位置步");

    const withDirection = SCENES.ready();
    Object.assign(withDirection.results, resultsFor("direction"));
    withDirection.steps.direction.status = "done";
    await load("", "ready");
    await page.eval(`${M}.mutate((s) => Object.assign(s, ${JSON.stringify(withDirection)}))`);
    await open("dir");
    run.eq(await page.eval(`${qa(".dt__tbl tbody tr")}.length`), 4, "方向详情：四个方向四行");
    run.eq(await exists(".dt__radar .radar svg"), true, "方向详情：有雷达");
    await page.eval(`${M}.mutate((s) => { s.micType = "headset"; })`);
    await page.waitFor(`${q('[data-part="detail"]')}.parentElement.hidden`, { label: "方向卡没了，面板跟着关" });
    run.eq(await shown(), false, "耳机麦：方向卡消失时，打开着的方向详情自动关闭");

    await load("?lang=en", "closer");
    await open("plosive");
    const dt = await text('[data-part="detail"]');
    run.check(!/[{}]|undefined|null|NaN/.test(dt), "英文详情没有占位符残留");
    run.check(!/[一-鿿]/.test(dt), "英文详情里没有汉字");

    // ---- ⑦b D/R 拍手太少：报告的卡、详情、距离步结果页都写出“不到几次”的数字 ----
    {
        const need = String(THRESHOLDS.direct_ratio.min_clean_claps.value);
        const bad = /undefined|NaN|\{\w+\}/;
        for (const lang of ["zh", "en", "fr"]) {
            const want = FLOW_STRINGS[lang]["flow.cf.why.fewclaps"].split("{need}").join(need);
            await load(lang === "zh" ? "" : `?lang=${lang}`, "drFewClaps");
            const card = await text('.rp .rc[data-card="dr"] .rc__conf');
            run.check(card.includes(want) && !bad.test(card), `${lang}：报告的 D/R 卡写“${want}”，没有 undefined`);
            await open("dr");
            await page.waitFor(`!!${q('[data-part="detail"] .dt__notes')}`, { label: `${lang}：D/R 详情` });
            const notes = await text('[data-part="detail"] .dt__notes');
            run.check(notes.includes(want) && !bad.test(notes), `${lang}：D/R 详情的原因写“${want}”，没有 undefined`);
            await esc();
            await page.eval(`${q('.step[data-step="position"]')}.click()`);
            await page.waitFor(`!!${q('[data-part="result"] .rc[data-card="dr"]')}`, {
                label: `${lang}：距离步结果页`,
            });
            const res = await text('[data-part="result"] .rc[data-card="dr"] .rc__conf');
            run.check(
                res.includes(want) && !bad.test(res),
                `${lang}：距离步结果页的 D/R 卡写“${want}”，没有 undefined`,
            );
        }
    }
    // ---- ⑧ 按钮措辞、首次测量、电流声主数值 ----
    await load("", "staleGain");
    await open("sib");
    run.eq(await text(".dt__cta .sc-btn"), "重测距离", "过期的齿音卡：按钮写重测的是哪一步（距离）");
    const staleDir = SCENES.ready();
    Object.assign(staleDir.results, resultsFor("direction"));
    staleDir.results.direction.stale = true;
    staleDir.steps.direction.status = "stale";
    await load("", "ready");
    await page.eval(`${M}.mutate((s) => Object.assign(s, ${JSON.stringify(staleDir)}))`);
    await open("dir");
    run.eq(await text(".dt__cta .sc-btn"), "重测话筒指向", "方向过期卡的按钮写“重测话筒指向”");
    await click(".dt__cta .sc-btn");
    run.eq(await page.eval(`${q(".stk")}.dataset.step`), "direction", "“重测方向”去的是方向准备页");
    run.eq((await measured()).length, 0, "“重测方向”不直接开始测量（要先摆好话筒）");

    await load("", "retestedQuiet");
    const firstOf = () => page.eval(`[...${qa('[data-part="first"]')}].map((e) => e.closest(".rc").dataset.card)`);
    run.eq(await firstOf(), ["noise", "hum"], "重测过底噪：底噪与电流声卡写首次测量，增益卡走“上次 → 现在”");
    run.eq(await text('[data-part="first"]'), "首次测量", "首次测量的文案");
    await load("?lang=en", "retestedQuiet");
    run.eq(await text('[data-part="first"]'), "First measurement", "首次测量的英文");
    await load("", "evidence");
    run.eq(await firstOf(), [], "每步只做过一次：不写首次测量");
    await load("", "veryBoomy"); // 这个场景检出了电流声
    run.check(
        (await text('.rc[data-card="hum"] .rc__note')).includes("高于背景噪声"),
        "电流声卡：数字是高于背景噪声的 dB，占比降为次要",
    );
    await open("hum");
    const humText = await text('[data-part="detail"]');
    run.check(
        humText.includes("高出背景噪声") && humText.includes("（参考）"),
        "电流声详情：写高出背景噪声，占噪声能量只作参考",
    );
    run.eq(await exists(".dt__ev"), false, "电流声详情没有证据画布（频谱不在载荷里）");

    // ---- ⑨ 证据画布 ----
    const EV = '[data-part="evidence-canvas"]';
    const wheel = (init) =>
        page.eval(`(() => {
            const c = ${q(EV)}; const r = c.getBoundingClientRect();
            c.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + 40, ...${JSON.stringify(init)} }));
        })()`);
    const key = (k) =>
        page.eval(
            `${q(EV)}.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`,
        );
    const axis = () => page.eval(`[...${qa(".dt__ax > span")}].map((s) => s.textContent).join("|")`);
    const zoom = () => text('[data-part="evidence-zoom"]');
    const vzoom = () => text('[data-part="evidence-vzoom"]');
    const keyWith = (k, mods) =>
        page.eval(
            `${q(EV)}.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true, ...${JSON.stringify(mods)} }))`,
        );
    const resetOff = () => page.eval(`${q('[data-part="evidence-reset"]')}.getAttribute("aria-disabled")`);
    const paint = () =>
        page.eval(`(() => {
            const c = ${q(EV)}; const k = c.width / c.clientWidth; const g = c.getContext("2d");
            const any = (y0, y1, min) => { const d = g.getImageData(0, Math.round(y0 * k), c.width, Math.max(1, Math.round((y1 - y0) * k))).data; for (let i = 3; i < d.length; i += 4) if (d[i] > min) return true; return false; };
            return { marks: any(0, 24, 150), body: any(40, 150, 60) };
        })()`);
    const evCalls = async () => (await calls()).filter((c) => c[0] === "getEvidence");
    const readyEv = () => page.waitFor(`!!${q(EV)}`, { label: "取到证据后画出画布" });
    await load("", "evidence");
    await open("plosive");
    await readyEv();
    run.eq(await evCalls(), [["getEvidence", "position"]], "打开喷麦卡：取一次位置步的证据");
    const cv = await page.eval(
        `(() => { const c = ${q(EV)}; return [c.getAttribute("role"), c.getAttribute("tabindex"), c.getAttribute("aria-label")]; })()`,
    );
    run.check(
        cv[0] === "img" && cv[1] === "0" && cv[2].length > 8 && !/[{}]/.test(cv[2]),
        "canvas 是 role=img、可聚焦、带标签",
    );
    run.eq(
        await page.eval(
            `[...${qa(".dt__leg [data-k]")}].map((e) => [e.dataset.k, e.dataset.cur || "0", !!e.querySelector("svg"), e.textContent])`,
        ),
        [
            ["plosive", "1", true, "喷麦"],
            ["sibilance", "0", true, "齿音"],
            ["mouth", "0", true, "口水音"],
        ],
        "图例：三种事件各一个形状加名字，当前类是喷麦",
    );
    run.eq([await zoom(), await resetOff()], ["缩放 1.00×", "true"], "缩放读数 1.00×，复位按钮此时不可用");
    const p0 = await paint();
    run.check(p0.marks && p0.body, "画布上画出了包络和事件标记");
    const a0 = await axis();
    run.eq(a0, "0 s|15 s|30 s|45 s|60 s", "整段 60 秒：五个时间刻度");
    await wheel({ ctrlKey: true, deltaY: -100 });
    run.eq([await zoom(), await resetOff()], ["缩放 1.25×", "false"], "Ctrl+滚轮向上一格放大一档，复位按钮可用");
    run.check((await axis()) !== a0, "放大后时间刻度跟着变");
    await wheel({ deltaY: 100 });
    const aPan = await axis();
    run.check(aPan.split("|")[0] !== "6 s", "普通滚轮平移：刻度跟着动");
    await wheel({ ctrlKey: true, deltaY: 100 });
    run.eq([await zoom(), await axis()], ["缩放 1.00×", a0], "Ctrl+滚轮向下缩回 1.00×，刻度回到整段");
    for (let i = 0; i < 9; i++) await wheel({ ctrlKey: true, deltaY: -10 });
    run.eq(await zoom(), "缩放 1.00×", "触摸板的小增量（九次共 90）不走档");
    await wheel({ ctrlKey: true, deltaY: -10 });
    run.eq(await zoom(), "缩放 1.25×", "攒够 100 走一档");
    for (let i = 0; i < 20; i++) await wheel({ ctrlKey: true, deltaY: -100 });
    run.eq(await zoom(), "缩放 16.00×", "最多放大到 16×");
    run.check(/\.\d/.test(await axis()), "放大后时间刻度出现小数位");
    run.check((await paint()).body, "放大后包络仍在画");
    await click('[data-part="evidence-reset"]');
    run.eq([await zoom(), await axis(), await resetOff()], ["缩放 1.00×", a0, "true"], "复位按钮回到整段");
    await key("+");
    run.eq(await zoom(), "缩放 1.25×", "键盘 + 放大");
    await key("ArrowRight");
    run.check((await axis()) !== a0, "键盘 → 平移");
    await key("0");
    run.eq([await zoom(), await axis()], ["缩放 1.00×", a0], "键盘 0 复位");
    // 纵向放大：Alt+滚轮、↑ ↓；Ctrl+滚轮与普通滚轮不受影响；读数、复位、拦截
    const taken = async (init) =>
        !(await page.eval(
            `${q(EV)}.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ...${JSON.stringify(init)} }))`,
        ));
    // 红线像素：包络区第一行起三行里偏红的点数。1× 时包络不超出画框，必须是 0；放大到超出才有
    const clipPx = () =>
        page.eval(`(() => {
            const c = ${q(EV)}; const k = c.width / c.clientWidth; const g = c.getContext("2d");
            const d = g.getImageData(0, Math.round(26 * k), c.width, Math.max(1, Math.round(3 * k))).data;
            let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 120 && d[i + 2] < 120 && d[i + 3] > 200) n++;
            return n;
        })()`);
    run.eq([await vzoom(), await resetOff()], ["纵向 1×", "true"], "纵向读数 1×，复位按钮此时不可用");
    run.eq(await clipPx(), 0, "1×：包络没有超出画框，边缘没有红线");
    run.eq(await taken({ altKey: true, deltaY: -100 }), true, "Alt+滚轮拦截：页面不跟着滚");
    run.eq(
        [await vzoom(), await zoom(), await resetOff()],
        ["纵向 2×", "缩放 1.00×", "false"],
        "Alt+滚轮向上一格：纵向 2×，横向不动，复位可用",
    );
    await wheel({ altKey: true, deltaY: -100 });
    await wheel({ altKey: true, deltaY: -100 });
    await wheel({ altKey: true, deltaY: -100 });
    run.eq(await vzoom(), "纵向 16×", "再放大三档到 16×");
    await wheel({ altKey: true, deltaY: -100 });
    run.eq(await vzoom(), "纵向 16×", "最多 16×");
    run.check((await paint()).body, "纵向放大后包络仍在画");
    run.check((await clipPx()) > 0, "放大到 16× 后画面重画了：超出画框的列在边缘画了红线（1× 时是 0）");
    await wheel({ altKey: true, deltaY: 100 });
    run.eq(await vzoom(), "纵向 8×", "Alt+滚轮向下一格：缩小一档");
    await wheel({ ctrlKey: true, deltaY: -100 });
    run.eq([await zoom(), await vzoom()], ["缩放 1.25×", "纵向 8×"], "Ctrl+滚轮只动横向，纵向保留");
    run.eq(await taken({ altKey: true, ctrlKey: true, deltaY: -100 }), true, "Ctrl 与 Alt 一起按：算横向缩放，仍拦截");
    run.eq(await vzoom(), "纵向 8×", "Ctrl 与 Alt 一起按：纵向不动");
    await key("0");
    run.eq(
        [await zoom(), await vzoom(), await resetOff()],
        ["缩放 1.00×", "纵向 1×", "true"],
        "键盘 0：横向纵向一起复位",
    );
    run.eq(await clipPx(), 0, "复位后画面重画：红线没了");
    await key("ArrowUp");
    await key("ArrowUp");
    run.eq([await vzoom(), await zoom()], ["纵向 4×", "缩放 1.00×"], "键盘 ↑ ↑：纵向 4×，不动横向");
    await key("ArrowDown");
    run.eq(await vzoom(), "纵向 2×", "键盘 ↓ 缩小一档");
    run.eq(
        await page.eval(
            `${q(EV)}.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }))`,
        ),
        false,
        "↑ 在画布上被拦下：焦点在画布时不让面板跟着滚",
    );
    run.eq(await vzoom(), "纵向 4×", "上一步那次 ↑ 也走了一档");
    await keyWith("ArrowUp", { altKey: true });
    run.eq(await vzoom(), "纵向 4×", "带 Alt 的 ↑ 不处理（交给宿主和浏览器）");
    await click('[data-part="evidence-reset"]');
    run.eq(
        [await vzoom(), await zoom(), await resetOff()],
        ["纵向 1×", "缩放 1.00×", "true"],
        "复位按钮：横向纵向一起回到整段",
    );
    await key("ArrowUp");
    await page.eval(`${M}.mutate((s) => { s.steps.gain.progressSec = 4; })`);
    await page.eval(`new Promise((r) => setTimeout(r, 100))`);
    run.eq(await vzoom(), "纵向 2×", "快照更新后纵向读数还在");
    await key("0");
    // 普通滚轮：能平移才拦截；没放大或已平移到头时不拦截，滚轮留给面板滚动
    const wheelTaken = async (deltaY) =>
        !(await page.eval(
            `${q(EV)}.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: ${deltaY} }))`,
        ));
    run.eq(await wheelTaken(100), false, "没放大：普通滚轮不拦截，留给面板滚动");
    await key("+");
    run.eq(await wheelTaken(100), true, "放大后还能向右平移：拦截并平移");
    for (let i = 0; i < 20; i++) await wheelTaken(100);
    run.eq(await wheelTaken(100), false, "平移到右端：不再拦截，面板可以继续滚");
    run.eq(await wheelTaken(-100), true, "到头以后向左仍能平移：拦截");
    await key("0");
    // 快照更新：缩放不丢，焦点还在画布上，不重复取证据；这一步的 evidenceRev 变了才再取一次，并回到整段
    await key("+");
    await page.eval(`${q(EV)}.focus()`);
    await page.eval(`${M}.mutate((s) => { s.steps.gain.progressSec = 3; })`);
    await page.eval(`new Promise((r) => setTimeout(r, 100))`);
    run.eq(await zoom(), "缩放 1.25×", "快照更新后缩放读数还在");
    run.eq(await page.eval(`${FD}.activeElement.dataset.part`), "evidence-canvas", "快照更新后焦点还在画布上");
    run.eq((await evCalls()).length, 1, "evidenceRev 没变：不重复取证据");
    await page.eval(`${M}.mutate((s) => { s.steps.position.evidenceRev = 2; })`);
    await page.waitFor(`${M}.calls.filter((c) => c.name === "getEvidence").length === 2`, {
        label: "evidenceRev 变了再取一次",
    });
    await page.waitFor(`${q('[data-part="evidence-zoom"]')}?.textContent === "缩放 1.00×"`, {
        label: "新证据到了，视图回到整段",
    });
    run.eq(
        await page.eval(`(() => { ${M}.mutate((s) => { s.steps.position.evidenceRev = 3; }); return !!${q(EV)}; })()`),
        false,
        "evidenceRev 又变了：新数据到之前不再画旧一版的波形",
    );
    await readyEv();
    run.check(
        await page.eval(
            `(() => { const a = ${q('[data-part="evidence"]')}.getBoundingClientRect(), b = ${q('[data-part="detail"]')}.getBoundingClientRect(); return a.left >= b.left && a.right <= b.right; })()`,
        ),
        "画布整块在面板之内",
    );
    await esc();
    await open("level");
    await readyEv();
    run.eq(await page.eval(`${qa(".dt__leg [data-k]")}.length`), 0, "增益详情：只有包络，没有事件图例");
    run.eq((await paint()).marks, false, "增益详情：画布顶部没有事件标记");
    run.check((await paint()).body, "增益详情：有包络");
    await esc();
    await open("noise");
    run.eq(await exists(".dt__ev"), false, "底噪详情没有证据画布");
    await esc();
    await load("", "ready");
    await open("plosive");
    await page.eval(`new Promise((r) => setTimeout(r, 100))`);
    run.eq([await exists(".dt__ev"), (await evCalls()).length], [false, 0], "这一步没有证据：整块不渲染，也不去取");
    await esc();
    await load("?lang=en", "evidence");
    await open("sib");
    await readyEv();
    run.eq(
        await page.eval(`[...${qa(".dt__leg [data-k]")}].map((e) => e.textContent + (e.dataset.cur ? "*" : ""))`),
        ["Plosives", "Sibilance*", "Mouth clicks"],
        "英文图例，当前类是齿音",
    );
    const evEn = await text('[data-part="evidence"]');
    run.check(
        !/[一-鿿]|[{}]|undefined|NaN/.test(evEn) && evEn.includes("Zoom 1.00×"),
        "英文画布区没有汉字与占位符残留",
    );
    // ---- ⑩ 取不到证据：详情窗照常，不画布、不留空框、不报错 ----
    const faults = [
        ["no-evidence", "回 no-evidence"],
        ["null", "回 null"],
        ["reject", "抛错"],
    ];
    for (const [mode, label] of faults) {
        await load("", "evidence");
        await page.eval(`${M}.setEvidenceFault(${JSON.stringify(mode)})`);
        const errorsBefore = page.errors.length;
        await open("plosive");
        await page.waitFor(`${M}.calls.some((c) => c.name === "getEvidence")`, {
            label: `getEvidence ${label}：先取一次`,
        });
        await page.eval(`new Promise((r) => setTimeout(r, 150))`);
        run.eq(await shown(), true, `getEvidence ${label}：详情窗照常打开`);
        run.check((await page.eval(`${qa(".dt__tbl tbody tr")}.length`)) >= 1, `getEvidence ${label}：表格照常有读数`);
        run.eq(
            [await exists(".dt__ev"), await exists(EV), await page.eval(`${qa(".dt__leg [data-k]")}.length`)],
            [false, false, 0],
            `getEvidence ${label}：整块不渲染，没有画布、图例与空框`,
        );
        run.eq(page.errors.slice(errorsBefore), [], `getEvidence ${label}：页面没有报错`);
        run.eq((await evCalls()).length, 1, `getEvidence ${label}：只取了一次，没有重试风暴`);
        // 故障恢复后，这一步有新的证据（evidenceRev 变了）就能画出来
        await page.eval(`${M}.setEvidenceFault(null)`);
        await page.eval(`${M}.mutate((s) => { s.steps.position.evidenceRev = 5; })`);
        await readyEv();
        run.eq(await exists(".dt__ev"), true, `getEvidence ${label}：恢复后下一版证据能画出来`);
        await esc();
    }
    // ---- ⑪ 三档、较差时的提示、推荐距离 ----
    const goPos = async (part) => {
        await page.eval(`${q('.step[data-step="position"]')}.click()`);
        await page.waitFor(`!!${q(`[data-part="${part}"]`)}`, { label: `位置步的${part}页` });
    };
    for (const lang of ["zh", "en"]) {
        const en = lang === "en";
        await load(en ? "?lang=en" : "", "voicePoor");
        const cardText = (id) => text(`.rp .rc[data-card="${id}"]`);
        run.eq(
            [
                await text('.rp .rc[data-card="sib"] .rc__band'),
                await page.eval(`${qa('.rp .rc[data-card="sib"] .rc__num')}.length`),
                await text('.rp .rc[data-card="mouth"] .rc__note'),
                await text('.rp .rc[data-card="plosive"] .rc__note'),
            ],
            en
                ? ["6–12 kHz vs vowel level", 1, "Based on 40 s of recording", "Most prominent sample"]
                : ["6–12 kHz 相比元音电平", 1, "基于 40 秒录音", "取最显著的样本"],
            `${lang}：齿音卡只有一个数，标着“6–12 kHz 相比元音电平”；口水音卡写按多少秒录音算的；喷麦卡写“取最显著的样本”`,
        );
        const VOICE = ["dr", "plosive", "sib", "mouth"];
        run.eq(
            await page.eval(
                `${JSON.stringify(VOICE)}.map((id) => { const c = ${FD}.querySelector('.rp .rc[data-card="' + id + '"]'); return [c.dataset.tone, c.querySelector(".rc__word").textContent]; })`,
            ),
            VOICE.map(() => ["red", en ? "Poor" : "较差"]),
            `${lang}：位置四张卡都是红色的“较差”`,
        );
        const TIP_WORDS = en
            ? /pop filter|de-ess|step back|water|move a little closer/i
            : /防喷罩|齿音消除|退后一点|喝点水|靠近话筒/;
        const cardsText = await page.eval(`[...${qa(".rp .rc")}].map((c) => c.textContent).join(" ")`);
        run.check(
            !TIP_WORDS.test(cardsText) && !(en ? /rule of thumb|Grade lines/ : /经验值|三档的线/).test(cardsText),
            `${lang}：报告页的卡很窄，卡上只有词和数，三档的线与提示的话在详情窗里`,
        );
        run.eq(
            await page.eval(`${qa(".rp .rc__ref, .rp .rc__over")}.length`),
            0,
            `${lang}：卡上不再有参考行与“超过参考”标签`,
        );
        // 线、超过线的字数与完整提示在详情窗里：喷麦（防喷罩、推荐距离）与齿音（偏轴、齿音消除）
        await page.eval(`${q('[data-part="card-open"][data-card="plosive"]')}.click()`);
        await page.waitFor(`!!${q('[data-part="detail"] .dt__notes')}`, { label: "喷麦详情" });
        const pn = await text('[data-part="detail"] .dt__notes');
        run.check(
            pn.includes(en ? "pop filter" : "防喷罩") &&
                pn.includes("15 cm") &&
                pn.split(en ? "rules of thumb" : "经验值").length === 2 &&
                pn.includes(en ? "poor needs at least 2 words over +15 dB" : "较差要至少 2 下超过 +15 dB") &&
                pn.includes(en ? "3 of 18 words went over +15 dB" : "18 个字里 3 下超过 +15 dB"),
            `${lang}：喷麦详情写三档的线（经验值只说一次）、超过线的字数、完整提示与推荐距离`,
        );
        run.check(
            (await text('[data-part="detail"]')).includes(en ? "most prominent sample" : "取最显著的样本"),
            `${lang}：喷麦详情的解释句写明取最显著的样本`,
        );
        await page.eval(
            `${FD}.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
        );
        await page.eval(`${q('[data-part="card-open"][data-card="sib"]')}.click()`);
        await page.waitFor(`!!${q('[data-part="detail"] .dt__notes')}`, { label: "齿音详情" });
        await checkFontRoles(run, page, FD, lang + " 齿音详情");
        const sn = await text('[data-part="detail"] .dt__notes');
        run.check(
            sn.includes("15–30°") &&
                sn.includes(en ? "off-axis" : "偏得越多") &&
                !sn.includes(en ? "step back" : "退后"),
            `${lang}：齿音详情写偏轴 15–30° 与偏得越多越闷，不说退后`,
        );
        await page.eval(
            `${FD}.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
        );
        run.check(
            (await cardText("plosive")).includes("+21.4") && (await cardText("mouth")).includes("96"),
            `${lang}：卡上的数照原生给的读数写`,
        );
        run.eq(await fitReport(), [], `${lang}：四张较差的卡也不溢出（卡内不滚动）`);
        const fixText = await text(".fix");
        run.check(
            (await page.eval(`${q(".fix")}.dataset.tone`)) === "amber" &&
                fixText.includes(en ? "Where things stand" : "现在的结论") &&
                !fixText.includes(en ? "ready to record" : "可以开始录音了") &&
                fixText.includes(en ? "4 of the distance readings are poor" : "距离有 4 项较差"),
            `${lang}：距离有较差：顶部是琥珀的“现在的结论”，不写“可以开始录音了”`,
        );
        const fixActs = await page.eval(`[...${qa(".fix__acts li")}].map((li) => li.textContent)`);
        const fixCta = await text('.fix [data-part="cta"]');
        run.check(
            fixActs.length === 3 &&
                !fixActs.some((a) => a.includes(en ? "irection" : "方向")) &&
                fixCta.includes(en ? "Re-test distance" : "重测距离") &&
                !!q('[data-part="dir-go"]'),
            `${lang}：顶部只列较差的卡的动作、主按钮是重测距离；方向提示在方向卡的小按钮上`,
        );
        run.check(
            (await cardText("plosive")).includes(
                en ? "3/18 words over the minimum standard line" : "3/18 个字超过最低标准线",
            ),
            `${lang}：喷麦卡上写超过最低标准线的字数`,
        );
        const body = await plain(".rp");
        run.check(!/[{}]|undefined|null|NaN/.test(body), `${lang}：报告没有占位符残留`);
        run.check(
            en ? !/[一-鿿]/.test(body) : !/厘米|\bcm\b|零延迟|绝对/.test(body),
            `${lang}：文案里没有${en ? "汉字" : "厘米数和禁用措辞"}`,
        );
        // 位置结果页：推荐距离是静态建议，只有这一处写厘米
        await goPos("result");
        const rec = await text('[data-part="rec-dist"]');
        run.check(
            rec.includes("15 cm") && (en ? rec.includes("10–30 cm") : rec.includes("10 cm") && rec.includes("30 cm")),
            `${lang}：位置结果页写推荐距离（15 cm，10 到 30 cm），数值取自快照`,
        );
        run.check(
            !/\bcm\b|厘米/.test(
                await page.eval(
                    `(() => { const r = ${q(".res")}.cloneNode(true); r.querySelector('[data-part="rec-dist"]').remove(); return r.textContent; })()`,
                ),
            ),
            `${lang}：位置结果页除推荐距离外不写厘米`,
        );
        run.check(
            !TIP_WORDS.test(await page.eval(`[...${qa(".res .rc")}].map((c) => c.textContent).join(" ")`)),
            `${lang}：卡片很窄，位置结果页的卡上只有词和数，提示的话只在右侧动作里`,
        );
        // 右栏最多列两条：四项较差时按卡的顺序只列 D/R、喷麦，齿音、口水音只写“另有 2 条”，指到报告里标红的卡
        // （原来这里要求四条都列出来）
        const acts = await page.eval(`[...${qa(".res__acts li")}].map((li) => li.textContent)`);
        run.check(
            acts.length === 2 &&
                acts[0].includes(en ? "closer" : "靠近") &&
                acts[1].includes(en ? "pop filter" : "防喷罩"),
            `${lang}：位置结果页右侧按卡的顺序只列前两条较差时的短提示（D/R、喷麦）`,
        );
        const more = await text('[data-part="acts-more"]');
        run.check(
            more.includes(en ? "2 more suggestions" : "另有 2 条建议") && more.includes(en ? "red cards" : "标红的卡"),
            `${lang}：省掉的齿音、口水音写成一行“另有 2 条”，指到报告里标红的卡`,
        );
        run.eq(
            await page.eval(`(() => {
                const res = ${q(".res")}.getBoundingClientRect();
                const bad = [];
                if (${qa(".res .rc")}.length !== 4) bad.push("卡不是四张");
                for (const n of ${qa(".res .rc, .res__acts, .res__more, .recd, .pn__cta .sc-btn")}) {
                    const r = n.getBoundingClientRect();
                    if (r.bottom > res.bottom - 1 || r.right > res.right - 1) bad.push(n.className + " 超出结果面板");
                    if (n.scrollHeight > n.clientHeight + 1) bad.push(n.className + " 内容溢出");
                }
                const cta = ${q(".res .pn__cta")}.getBoundingClientRect();
                for (const c of ${qa(".res .rc")}) if (c.getBoundingClientRect().bottom > cta.top + 1) bad.push("卡压到了按钮");
                return bad;
            })()`),
            [],
            `${lang}：位置结果页的卡、动作、推荐距离与按钮都在面板内，不互相压住`,
        );
        // 准备页（重测）：同一条推荐距离
        await page.eval(`${M}.mutate((s) => { s.steps.position.status = "idle"; })`);
        await page.waitFor(`!!${q('[data-part="prep"]')}`, { label: "位置步变回准备页" });
        run.check(
            (await text('[data-part="prep"] [data-part="rec-dist"]')).includes("15 cm"),
            `${lang}：位置步的准备页写推荐距离`,
        );
        run.eq(
            await page.eval(`(() => {
                const p = ${q('[data-part="prep"]')}.getBoundingClientRect();
                return [...${qa('[data-part="prep"] .pn__cta .sc-btn, [data-part="prep"] .recd')}]
                    .filter((n) => n.getBoundingClientRect().bottom > p.bottom - 1)
                    .map((n) => n.className);
            })()`),
            [],
            `${lang}：位置步的准备页加了推荐距离后，按钮与推荐距离仍在面板内`,
        );
    }
    // 各种情形下报告里的卡都不溢出（第二行加了参考行，第一行只剩更少的位置）
    for (const lang of ["zh", "en"]) {
        for (const scene of [
            "ready",
            "veryBoomy",
            "closer",
            "conflicting",
            "lowConfidence",
            "staleGain",
            "stalePosition",
            "staleRoom",
            "maybeTooFar",
            "farther",
            "noChange",
            "retestedQuiet",
            "evidence",
            "restored",
            "restoredStale",
            "voiceMixed",
            "voicePoor",
            "voiceFair",
            "voiceMixedHeadset",
            "sibNarrow",
            "plosiveOnce",
        ]) {
            await load(lang === "en" ? "?lang=en" : "", scene);
            run.eq(await fitReport(), [], `${lang} 场景 ${scene}：报告里的卡片不溢出`);
            run.eq(await nextProblems(`${lang} ${scene}`), [], `${lang} 场景 ${scene}：录音入口在右下角、不压字`);
            await checkLegibility(run, page, FD, `${lang} 场景 ${scene}`);
        }
        // 喷麦只有一下超过较差线：一般（琥珀），卡上写 1/19 个字超过较差线，顶部仍是绿的
        await load(lang === "en" ? "?lang=en" : "", "plosiveOnce");
        const once = await text('.rp .rc[data-card="plosive"]');
        run.check(
            once.includes(lang === "en" ? "Fair" : "一般") &&
                once.includes(
                    lang === "en" ? "1/19 words over the minimum standard line" : "1/19 个字超过最低标准线",
                ) &&
                (await page.eval(`${q(".fix")}.dataset.tone`)) === "green",
            `${lang}：喷麦只有一下超过较差线时卡是一般并写字数，顶部仍可以开始录音`,
        );
    }
    // 动圈：约一段，没有范围句；耳机麦：不显示，卡片提示不涉及距离
    await load("", "voicePoor");
    await page.eval(
        `${M}.mutate((s) => { s.micType = "dynamic"; s.recommendedDistance = { aroundLowCm: 5, aroundHighCm: 10, minCm: 5, maxCm: 10 }; })`,
    );
    await goPos("result");
    run.eq((await text('[data-part="rec-dist"] b')).replace(/\s/g, ""), "推荐距离约5–10cm", "动圈：推荐约 5–10 cm");
    await load("", "voiceMixedHeadset");
    await goPos("result");
    const headActs = await page.eval(`[...${qa(".res__acts li")}].map((li) => li.textContent)`);
    run.check(
        headActs.length === 2 && headActs[0].includes("防喷罩") && !headActs[0].includes("退后"),
        "耳机麦：喷麦提示只说防喷罩，不说退后",
    );
    run.check(headActs[1].includes("喝点水") && !headActs[1].includes("退后"), "耳机麦：口水音提示不说退后");
    run.eq(await exists('[data-part="rec-dist"]'), false, "耳机麦：位置结果页不显示推荐距离");
    await load("", "voicePoor");
    await page.eval(
        `${M}.mutate((s) => { s.steps.position.status = "idle"; s.micType = "headset"; s.recommendedDistance = null; })`,
    );
    await goPos("prep");
    run.eq(await exists('[data-part="rec-dist"]'), false, "耳机麦：位置步的准备页不显示推荐距离");

    // ---- ⑫ 距离卡：第一次的弱提示与重测后的前后对比 ----
    const dist = (sel) => `${q('[data-part="distance"]')}.querySelector(${JSON.stringify(sel)})`;
    const mid = (sel) =>
        page.eval(
            `(() => { const r = ${dist(sel)}?.getBoundingClientRect(); return r ? r.left + r.width / 2 : null; })()`,
        );
    for (const lang of ["zh", "en"]) {
        const en = lang === "en";
        const qs = en ? "?lang=en" : "";
        const T = STRINGS[lang];
        await load(qs, "maybeTooFar");
        run.eq(
            [
                await exists('[data-part="distance"] [data-part="hint"]'),
                await exists('[data-part="compare"]'),
                await exists(".ev"),
            ],
            [true, true, true],
            `${lang}：弱提示和空的对比标尺、读数同时显示`,
        );
        run.check(
            (await text('[data-part="distance"] [data-part="hint"]')).includes(en ? "Maybe too far" : "可能太远"),
            `${lang}：弱提示的小标签是短的`,
        );
        // 屏幕上是短的一行，完整原句在悬停说明与读屏文字里。
        // 悬停说明以前写在 title 里（系统画的白框）；现在由界面自己的提示框画，文字写在 data-tip 里，所以读 dataset.tip
        run.eq(
            await page.eval(`(() => {
                const h = ${dist(".dist__hint")};
                return [h.querySelector("[aria-hidden]").textContent, h.dataset.tip, h.querySelector(".sr-only").textContent,
                    ${dist('[data-part="hint"]')}.dataset.tip];
            })()`),
            [
                T["report.dist.hint-line"],
                T["report.dist.hint-read"],
                T["report.dist.hint-read"],
                T["report.dist.hint-read"],
            ],
            `${lang}：提示行写短句，原句进悬停说明与读屏`,
        );
        run.eq(
            [await text(".dist__w"), await text('.dist [data-part="compare-hint"]')],
            [T["report.dist.v.pending"], T["report.dist.s.pending"]],
            `${lang}：提示态的结论是“未比较”，右边“调整位置后请重测”`,
        );
        run.check(
            (await text('[data-part="distance"] [data-part="rec-dist"]')).includes("15 cm"),
            `${lang}：距离卡上写推荐距离`,
        );
        // 卡底的推荐距离是短的“推荐 15 cm”加范围，整句与“参考经验值”在悬停说明与读屏文字里；流程页的写法不变
        const F = FLOW_STRINGS[lang];
        const recFull = T["report.dist.rec.full"]
            .replace("{s}", F["flow.rd.r"].replace("{a}", "15").replace("{min}", "10").replace("{max}", "30"))
            .replace("{note}", F["flow.rd.note"]);
        run.eq(
            await page.eval(`(() => {
                const r = ${dist('[data-part="rec-dist"]')};
                return [r.querySelector(".dist__rec-vis").textContent, r.dataset.tip, r.querySelector(".sr-only").textContent];
            })()`),
            [
                T["report.dist.rec"] +
                    T["report.dist.cm"].replace("{a}", "15") +
                    T["report.dist.range"].replace("{min}", "10").replace("{max}", "30"),
                recFull,
                recFull,
            ],
            `${lang}：推荐距离压成一枚胶囊，整句进悬停说明`,
        );
        run.eq(await page.eval(`${q(".fix")}.dataset.tone`), "red", `${lang}：底噪偏大的顶部卡是红的`);
        await click(".fix__btns .sc-btn--cta");
        await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "direction"`, {
            label: "可能离远了且方向没测：主按钮去方向准备页",
        });
        for (const scene of ["closer", "farther", "noChange", "conflicting"]) {
            await load(qs, scene);
            const items = await page.eval(`[...${qa(".dist .ev")}].map((e) => e.dataset.k + ":" + e.dataset.sign)`);
            run.eq(items.length, 3, `${lang} ${scene}：三项读数各一格（D/R、喷麦、齿音）`);
            run.eq(
                await exists('[data-part="distance"] [data-part="hint"]'),
                false,
                `${lang} ${scene}：重测后不再有弱提示`,
            );
            const dt = await text('[data-part="distance"]');
            run.check(!/[{}]|undefined|null|NaN/.test(dt), `${lang} ${scene}：距离卡没有占位符`);
            run.check(en ? !/[一-鿿]/.test(dt) : true, `${lang} ${scene}：英文距离卡里没有汉字`);
        }
        await load(qs, "closer");
        const ghost = await mid(".dist__ghost");
        run.check((await mid(".dist__mk")) < ghost, `${lang}：更近：现在的标记在上次的虚影左边`);
        run.eq(
            [
                await text(".dist__w"),
                await text(".dist__sub"),
                await page.eval(`${dist('[data-part="read"]')}.dataset.dir`),
                await page.eval(`${dist('[data-part="read"] .sr-only')}.textContent`),
            ],
            [
                T["report.dist.v.closer"],
                T["report.dist.s.closer"].replace("{n}", "2").replace("{agreementTotal}", "3"),
                "near",
                FLOW_STRINGS[lang]["flow.pr.e.closer"]
                    .replace("{n}", "2")
                    .replace("{threeReadings}", lang === "zh" ? "三" : lang === "fr" ? "3" : "three"),
            ],
            `${lang}：结论先行：结论词、几项指向它；读屏读原来那一句`,
        );
        run.eq(
            [await text(".dist__lb"), await text(".dist__mk .dist__lb")],
            [T["report.dist.last"], T["report.dist.now"]],
            `${lang}：“上次”“现在”写在点上，不再有图例`,
        );
        // 调过增益的齿音：胶囊写“无法比较”、虚线框，原因与全名进悬停说明，不假装比过
        const sib = await page.eval(`(() => {
            const c = ${dist('.ev[data-k="sib"]')};
            return [c.dataset.dir, c.querySelector(".ev__sign").textContent, c.querySelector(".ev__k").textContent, c.dataset.tip,
                c.querySelector(".sr-only").textContent];
        })()`);
        const sibFull = T["report.ev.say"]
            .replace("{k}", T["report.ev.sib"].replace("{highBand}", "6–12"))
            .replace("{s}", T["report.sign.gain-changed"]);
        run.eq(
            sib,
            ["na", T["report.sign.not-compared"], T["report.ev.s.sib"], sibFull, sibFull],
            `${lang}：调过增益的齿音写“无法比较”，原因进悬停说明`,
        );
        const dr = await page.eval(`(() => {
            const c = ${dist('.ev[data-k="dr"]')};
            return [c.dataset.dir, c.querySelector(".ev__d").textContent, !!c.querySelector(".ev__vis svg"), c.dataset.tip];
        })()`);
        run.eq(
            [dr[0], dr[1].replace(/\s/g, " "), dr[2], dr[3].includes("+4.1")],
            ["near", "+4.1 dB", true, true],
            `${lang}：比得出来的写箭头与差值，悬停说明里是全名与变化`,
        );
        await load(qs, "farther");
        run.check((await mid(".dist__mk")) > (await mid(".dist__ghost")), `${lang}：更远：标记在虚影右边`);
        await load(qs, "noChange");
        run.check(
            Math.abs((await mid(".dist__mk")) - (await mid(".dist__ghost"))) < 2,
            `${lang}：没有明显变化：标记和虚影重合`,
        );
        await load(qs, "conflicting");
        run.eq(
            [await exists(".dist__ghost"), await exists(".dist__mk")],
            [true, false],
            `${lang}：几项指向不同方向：只有虚影，不画现在的标记`,
        );
        await load(qs, "stalePosition");
        run.eq(
            await page.eval(`${q('[data-part="distance"]')}.dataset.st`),
            "stale",
            `${lang}：位置过期：距离卡标过期`,
        );
        run.eq(await exists(".dist__mk"), false, `${lang}：过期的距离卡不画标记`);
        await load(qs, "voiceMixedHeadset");
        run.eq(await exists('.dist [data-part="rec-dist"]'), false, `${lang}：耳机麦：距离卡不写推荐距离`);
    }

    // 第五项：没对比时读数里写出的原因（其余写占位“—”），有原因时不再提示“调整位置后重测”；第六项：结论的方向（图标与颜色）
    const distanceCases = [
        ["noDistance", "none", "unknown", false, null, "none"],
        ["ready", "fresh", "unknown", false, null, "none"],
        ["maybeTooFar", "fresh", "maybe-too-far", false, null, "none"],
        ["stalePosition", "stale", "unknown", false, null, "none"],
        ["lowDistance", "low", "closer", false, null, "none"],
        ["closer", "fresh", "closer", true, null, "near"],
        ["farther", "fresh", "farther", true, null, "far"],
        ["noChange", "fresh", "no-change", true, null, "same"],
        ["conflicting", "fresh", "conflicting", true, null, "mixed"],
        ["distanceGainChanged", "fresh", "unknown", false, ["—", "—", "gain-changed"], "na"],
        ["distanceRoomChanged", "fresh", "unknown", false, ["room-changed", "room-changed", "room-changed"], "na"],
    ];
    for (const scale of [1, 0.8]) {
        const win = { width: 1120 * scale, height: 700 * scale };
        let height;
        for (const lang of ["zh", "en", "fr"]) {
            await load(`?lang=${lang}&scale=${scale}`, "ready");
            let positions;
            run.eq(
                await page.eval(`[${FD}.defaultView.innerWidth, ${FD}.defaultView.innerHeight]`),
                [win.width, win.height],
                `${lang} ${scale}：预览窗口大小`,
            );
            for (const [scene, state, kind, compared, why, dir] of distanceCases) {
                await show(scene, lang);
                await page.eval(`${FD}.fonts.ready.then(() => 1)`);
                const label = `${lang} ${scale} ${scene}`;
                const card = q(".dist");
                const T = STRINGS[lang];
                run.eq(await page.eval(`[${card}.dataset.st, ${card}.dataset.kind]`), [state, kind], label);
                // 结论先行：方向、结论词；未测试用流程页的档位词，比不了写原因，其余没比过的写“未比较”
                const word =
                    state === "none"
                        ? FLOW_STRINGS[lang]["flow.w.untested"]
                        : compared
                          ? T[`report.dist.v.${kind}`]
                          : T[why ? "report.dist.v.na" : "report.dist.v.pending"];
                run.eq(
                    [await page.eval(`${q('.dist [data-part="read"]')}.dataset.dir`), await text(".dist__w")],
                    [dir, word],
                    `${label}：结论`,
                );
                run.eq(await exists(".dist__cmp .dist__track"), true, `${label}：轨道常驻`);
                run.eq(
                    await page.eval(`${q(".dist__cmp")}.getAttribute("aria-hidden")`),
                    "true",
                    `${label}：标尺是装饰，读屏不读`,
                );
                run.eq(
                    await page.eval(`[...${qa(".dist__list .ev")}].map((e) => e.dataset.k)`),
                    ["dr", "plosive", "sib"],
                    `${label}：三项读数常驻`,
                );
                run.eq(await exists(".dist__ghost"), compared, `${label}：有对比才画上次的位置`);
                run.eq(await exists(".dist__mk"), compared && kind !== "conflicting", `${label}：现在的位置`);
                run.eq(
                    await exists('[data-part="compare-hint"]'),
                    !compared && !why && state !== "none",
                    `${label}：未比较时提示调整位置后重测（没测过的不提示）`,
                );
                // 每项读数：屏幕上的字藏起来，读屏读带全名的隐藏文字，和悬停说明同一句（悬停说明在 data-tip 里，不再是 title）
                run.eq(
                    await page.eval(
                        `[...${qa(".dist__list .ev")}].filter((e) => e.querySelector(".ev__vis").getAttribute("aria-hidden") !== "true" || e.querySelector(".sr-only").textContent !== e.dataset.tip).length`,
                    ),
                    0,
                    `${label}：读数的读屏文字是全名加变化`,
                );
                if (!compared) {
                    run.eq(
                        await page.eval(`[...${qa(".dist__list .ev__sign")}].map((e) => e.textContent)`),
                        (why || ["—", "—", "—"]).map((k) => (k === "—" ? k : T["report.sign.not-compared"])),
                        why ? `${label}：比不了的写“无法比较”` : `${label}：空状态三项都是占位`,
                    );
                    run.eq(
                        await page.eval(`[...${qa(".dist__list .ev")}].map((e) => e.dataset.tip)`),
                        (why || ["—", "—", "—"]).map((k, i) =>
                            T["report.ev.say"]
                                .replace(
                                    "{k}",
                                    T[["report.ev.dr", "report.ev.plosive", "report.ev.sib"][i]].replace(
                                        "{highBand}",
                                        "6–12",
                                    ),
                                )
                                .replace("{s}", T[`report.sign.${k === "—" ? "pending" : k}`]),
                        ),
                        `${label}：原因与全名在悬停说明里`,
                    );
                }
                const h = await page.eval(`${card}.offsetHeight`);
                height ??= h;
                run.eq(h, height, `${label}：卡高一致`);
                const offsets = await page.eval(`[...${card}.querySelectorAll(".dist__cmp, .dist__list")].map(
                    (el) => Math.round(el.getBoundingClientRect().top - ${card}.getBoundingClientRect().top)
                )`);
                positions ??= offsets;
                run.eq(offsets, positions, `${label}：标尺和读数的位置一致`);
                run.eq(await fitReport(), [], `${label}：报告卡片都在主区内、内容不溢出`);
                run.eq(await pageLayoutProblems(page, FD, win), [], `${label}：不裁字、不压住别的字`);
            }
        }
    }

    // 带宽提示占用主区高度。逐张量卡片本身，避免只检查窗口时漏掉卡底的内容。
    for (const lang of ["zh", "en", "fr"]) {
        for (const scene of Object.keys(SCENES).filter((name) => name.startsWith("bandwidth"))) {
            await load(`?lang=${lang}&scale=1`, scene);
            await page.eval(`${FD}.fonts.ready.then(() => 1)`);
            run.eq(await fitReport(["icon"]), [], `${lang} ${scene}：报告卡片和整段带宽提示都可见`);
        }
    }

    // 英法读数里数字与单位之间的空格：等宽字里的空格和数字一样宽，看着像两个空格。核对推荐距离胶囊（.sc-num）、
    // 范围和句中的 .num：空格是原来的那个字符、单独用正文字体画，数字与单位仍是等宽，整段读数在同一行，文字不变。
    for (const lang of ["en", "fr"]) {
        await load(`?lang=${lang}`, "maybeTooFar");
        await page.eval(`${FD}.fonts.ready.then(() => 1)`);
        const T = STRINGS[lang];
        const space = lang === "fr" ? "\u00a0" : " ";
        const got = await page.eval(`(() => {
            const d = ${FD}, w = d.defaultView, range = d.createRange();
            const fam = (n) => w.getComputedStyle(n).fontFamily.split(",")[0].replace(/["']/g, "").trim();
            const read = (r) => {
                if (!r) return null;
                const gaps = [...r.querySelectorAll(".num__gap")];
                const walker = d.createTreeWalker(r, NodeFilter.SHOW_TEXT);
                const others = [], mids = [];
                for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                    if (!n.parentElement.closest(".num__gap")) others.push(fam(n.parentElement));
                    range.selectNodeContents(n);
                    for (const b of range.getClientRects()) if (b.width > 0) mids.push((b.top + b.bottom) / 2);
                }
                const size = parseFloat(w.getComputedStyle(r).fontSize);
                return {
                    text: r.textContent,
                    gaps: gaps.map((g) => [g.textContent, fam(g)]),
                    mono: others.every((f) => f === "Miciri Mono"),
                    oneLine: mids.length > 0 && Math.max(...mids) - Math.min(...mids) < size / 2,
                };
            };
            // 句中带小数的读数由下面的 bandwidthPath 场景核对，这里只取空格
            const inSentence = [...d.querySelectorAll('[data-part="report-page"] .num')].find((n) => n.querySelector(".num__gap") && !/\\d[.,]\\d/.test(n.textContent));
            return {
                cm: read(d.querySelector('[data-part="rec-dist"] b.sc-num')),
                range: read(d.querySelector('[data-part="rec-dist"] .dist__rng')),
                sentence: read(inSentence),
                sentenceSpace: inSentence ? inSentence.querySelector(".num__gap").textContent : null,
            };
        })()`);
        const want = (text, gap) => ({ text, gaps: [[gap, "Miciri Sans"]], mono: true, oneLine: true });
        run.eq(
            got.cm,
            want(T["report.dist.cm"].replace("{a}", "15"), space),
            `${lang}：推荐距离 15 cm 的空格用正文字体`,
        );
        run.eq(
            got.range,
            want(T["report.dist.range"].replace("{min}", "10").replace("{max}", "30"), space),
            `${lang}：推荐范围 10–30 cm 的空格用正文字体`,
        );
        run.check(got.sentence !== null, `${lang}：报告页句中有带单位的 .num 读数`);
        if (got.sentence) {
            run.check([" ", "\u00a0", "\u202f"].includes(got.sentenceSpace), `${lang}：句中读数的空格是原来的空格字符`);
            run.eq(
                got.sentence,
                want(got.sentence.text, got.sentenceSpace),
                `${lang}：句中读数 ${got.sentence.text} 的空格用正文字体`,
            );
        }

        // 小数点和小数逗号同理：等宽字里 “7,5 kHz” 看着像 “7 , 5 kHz”。用带宽提示里的一句核对。
        await load(`?lang=${lang}`, "bandwidthPath");
        await page.eval(`${FD}.fonts.ready.then(() => 1)`);
        const mark = lang === "fr" ? "," : ".";
        const marks = await page.eval(`(() => {
            const d = ${FD}, w = d.defaultView;
            const n = [...d.querySelectorAll(".num")].find((x) => /\\d[.,]\\d/.test(x.textContent) && x.getClientRects().length);
            return n && [n.textContent, ...[...n.querySelectorAll(".num__gap")].map((g) =>
                [g.textContent, w.getComputedStyle(g).fontFamily.split(",")[0].replace(/["']/g, "").trim()])];
        })()`);
        run.check(!!marks && marks[0].includes(mark), `${lang}：带宽提示里有带小数的句中读数`);
        if (marks) run.eq(marks[1], [mark, "Miciri Sans"], `${lang}：句中读数 ${marks[0]} 的小数点用正文字体`);
    }

    // ---- ⑬ 单项重测：卡角的重测图标与详情里的重测按钮 ----
    // 名字的第三项是悬停说明：从 title 换成了界面自己画的提示框，文字在 data-tip 里
    const icons = () =>
        page.eval(
            `[...${qa('[data-part="card-retest"]')}].map((b) => [b.dataset.card, b.getAttribute("aria-label"), b.dataset.tip])`,
        );
    // 成功屏出现过几次、各写了什么（远距离面板每次出现都是新节点）
    const watchSuccess = () =>
        page.eval(`(() => {
            const d = ${FD}; const w = d.defaultView;
            w.__succ = []; w.__last = null;
            const look = () => {
                const r = d.querySelector('.rm[data-struct="success"]');
                if (r && r !== w.__last) w.__succ.push(r.querySelector('[data-part="sub"]')?.textContent ?? "");
                w.__last = r;
            };
            new w.MutationObserver(look).observe(d.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
            return true;
        })()`);
    const successes = () => page.eval(`${FD}.defaultView.__succ`);
    // 把正在跑的这一步走完：停住的点完成、待开始的点开始，其余按时长推到底
    const finishRun = () =>
        page.eval(`(() => {
            const m = ${M};
            for (let i = 0; i < 80 && m.sim.runningStep(); i++) {
                if (m.sim.finishPhase() === "ok") continue;
                m.sim.startPhase();
                m.sim.advance(100);
            }
            return m.sim.runningStep();
        })()`);
    const testing = (step) => page.waitFor(`${q(".rm")}?.dataset.step === "${step}"`, { label: `${step} 进入测试中` });
    const settled = () =>
        page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { timeout: 8000, label: "离开测试中" });
    const viewNow = () => page.eval(`${q(".stk")}.dataset.step`);
    const backOnReport = (label) =>
        page.waitFor(
            `${FD}.getElementById("shell").dataset.remote === "0" && ${q(".stk")}?.dataset.step === "report"`,
            { timeout: 8000, label },
        );
    // 从报告发起的重测做完一步：停在这一步自己的结果页，上面的继续按钮写下一项或回到报告，点了才往下走
    const heldAt = (step, label) =>
        page.waitFor(
            `${FD}.getElementById("shell").dataset.remote === "0" && ${q('[data-part="result"]')}?.dataset.step === "${step}" && !!${q('[data-retest="continue"]')}`,
            { timeout: 8000, label },
        );
    const continueText = () => text('[data-retest="continue"]');
    const wait = (ms) => page.eval(`new Promise((r) => setTimeout(r, ${ms}))`);
    // 方向也做过（九张卡都有结果）；开窗的语言不变
    const withDirMutate = `${M}.mutate((s) => Object.assign(s, ${JSON.stringify(withDirection)}, { lang: s.lang }))`;
    // 卡的顺序：指向排在连接后面，报告里它的卡也是第一张
    const ICON_ZH = [
        ["dir", "重测话筒指向（指向）"],
        ["level", "重测增益（增益）"],
        ["noise", "重新测试底噪（底噪）"],
        ["hum", "重新测试底噪（电流声）"],
        ["room", "重测房混（房混 T20）"],
        ["dr", "重测距离（干声房混比 D/R）"],
        ["plosive", "重测距离（喷麦）"],
        ["sib", "重测距离（齿音）"],
        ["mouth", "重测距离（口水音）"],
    ];
    await load("", "ready");
    await page.eval(withDirMutate);
    await page.waitFor(`${qa('[data-part="card-retest"]')}.length === 9`, { label: "方向有结果：九张卡都有重测图标" });
    run.eq(
        await icons(),
        ICON_ZH.map(([id, l]) => [id, l, l]),
        "卡角重测图标的名字（aria-label 与悬停说明 data-tip）：重测哪一步，为哪张卡；距离四张卡都是“重测距离”",
    );
    run.eq(await exists('[data-part="dir-go"]'), false, "方向有结果：方向卡上不再有文字的“重测”按钮，只有卡角的图标");
    run.eq(
        await page.eval(`[...${qa('[data-part="card-retest"]')}].every((b) => {
            const r = b.getBoundingClientRect();
            const hit = ${FD}.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return hit === b || b.contains(hit);
        })`),
        true,
        "重测图标叠在“查看详情”按钮之上，真的点得到",
    );
    run.eq(await fitReport(), [], "九个重测图标都在卡内，不压住卡名和词");
    await load("", "ready");
    run.eq(
        [(await icons()).length, (await icons()).some(([id]) => id === "dir"), await exists('[data-part="dir-go"]')],
        [8, false, true],
        "方向没测：方向卡没有重测图标，仍是“测一下方向”",
    );
    await page.eval(`${M}.mutate((s) => { delete s.results.reverb; s.steps.room.status = "idle"; })`);
    await page.waitFor(`!${q('[data-part="card-retest"][data-card="room"]')}`, { label: "房间没测：没有重测图标" });
    run.eq((await icons()).length, 7, "没测过的卡没有重测图标");

    // 点图标：开始产出这一项的整步，做完停在这一步的结果页，点“回到报告”才回；成功屏写“下一步：查看这一项的结果”
    await load("", "ready");
    await page.eval(withDirMutate);
    await watchSuccess();
    await click('[data-part="card-retest"][data-card="level"]');
    await testing("gain");
    run.eq(await measured(), ["gain"], "点增益卡的重测图标：直接开始增益步");
    run.eq(await finishRun(), null, "增益步走完");
    await heldAt("gain", "做完停在增益的结果页");
    run.eq(
        await successes(),
        ["下一步：查看这一项的结果"],
        "成功屏写“下一步：查看这一项的结果”（不是步骤条上的下一步“底噪”，也不是直接回报告）",
    );
    run.eq(
        [
            await continueText(),
            await exists('[data-retest="continue"].sc-btn--cta'),
            await exists('[data-part="report-page"]'),
        ],
        ["回到报告", true, false],
        "停在结果页：主按钮写“回到报告”，还没回报告",
    );
    await click('[data-retest="continue"]');
    await backOnReport("点“回到报告”回到报告");
    run.eq(await exists('[data-part="report-page"]'), true, "回到的是报告页");
    await click('[data-part="card-retest"][data-card="plosive"]');
    await testing("position");
    run.eq(await measured(), ["gain", "position"], "点喷麦卡的重测图标：开始的是整个位置步");

    // 底噪：增益过期时先测增益，做完停在增益的结果页（继续按钮写“继续重测：底噪”），点了落在安静的准备页，安静做完停在
    // 安静的结果页（“回到报告”），点了回报告
    await load("", "staleGain");
    run.eq(
        (await icons()).filter(([id]) => ["level", "noise", "hum"].includes(id)),
        [
            ["level", "重测增益（增益）", "重测增益（增益）"],
            ["noise", "重测增益和底噪（底噪）", "重测增益和底噪（底噪）"],
            ["hum", "重测增益和底噪（电流声）", "重测增益和底噪（电流声）"],
        ],
        "增益过期：底噪与电流声的重测图标写“重测增益和底噪”（先开始的是要出声的增益步）",
    );
    await watchSuccess();
    await click('[data-part="card-retest"][data-card="noise"]');
    await testing("gain");
    run.eq(await measured(), ["gain"], "增益过期：底噪的重测先开始增益步");
    await finishRun();
    await heldAt("gain", "增益做完停在增益的结果页");
    run.eq(
        [await successes(), await continueText(), await measured()],
        [["下一步：查看这一项的结果"], "继续重测：底噪", ["gain"]],
        "增益做完：成功屏写去查看这一项的结果，结果页的继续按钮写队列的下一项（底噪）",
    );
    await click('[data-retest="continue"]');
    await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "quiet"`, {
        timeout: 8000,
        label: "点继续后落在安静的准备页",
    });
    run.eq(await measured(), ["gain"], "安静由用户自己点开始");
    await click('[data-part="prep"] [data-part="cta"]');
    await testing("quiet");
    await finishRun();
    await heldAt("quiet", "安静做完停在安静的结果页");
    run.eq(
        [await continueText(), await exists('[data-part="report-page"]')],
        ["回到报告", false],
        "安静做完（队列空了）：结果页的继续按钮写“回到报告”",
    );
    await click('[data-retest="continue"]');
    await backOnReport("点“回到报告”回到报告");
    run.eq(
        [await successes(), await measured()],
        [
            ["下一步：查看这一项的结果", "下一步：查看这一项的结果"],
            ["gain", "quiet"],
        ],
        "每一步做完的成功屏都写去查看这一项的结果，两步都做了，最后回到报告",
    );

    // 取消：报告发起的重测取消后不显示成功屏，队列到此为止，回报告
    await load("", "staleGain");
    await watchSuccess();
    await click('[data-part="card-retest"][data-card="hum"]');
    await testing("gain");
    await page.eval(`${M}.sim.advance(1)`);
    await click('[data-part="cancel"]');
    await settled();
    await wait(1900);
    run.eq(
        [await successes(), await viewNow(), await exists('[data-part="prep"]'), await measured()],
        [[], "report", false, ["gain"]],
        "队列 [增益, 安静] 里取消增益：没有成功屏，不进安静的准备页，回到报告",
    );
    run.eq(
        await page.eval(`${q('.rp .rc[data-card="level"]')}.dataset.st`),
        "stale",
        "预览的模拟和插件一样：取消后这一步回到开始前的状态（增益卡仍是过期）",
    );
    await load("", "ready");
    await watchSuccess();
    await click('[data-part="card-retest"][data-card="plosive"]');
    await testing("position");
    await click('[data-part="cancel"]');
    await settled();
    await wait(1900);
    run.eq(
        [await successes(), await viewNow(), await page.eval(`${q('.step[data-step="position"]')}.dataset.st`)],
        [[], "report", "done"],
        "重测一个做过的步骤时取消：原生恢复成 done，界面不显示假的成功屏，回到报告",
    );
    // 取消的桥调用抛错：这一步其实还在跑，之后正常做完仍要算完成（成功屏、回报告），不能被当成取消
    await load("", "ready");
    await watchSuccess();
    await click('[data-part="card-retest"][data-card="level"]');
    await testing("gain");
    await page.eval(`(() => {
        const m = ${M};
        m.__cancelStep = m.cancelStep;
        m.cancelStep = () => { m.cancelStep = m.__cancelStep; throw new Error("bridge down"); };
    })()`);
    await click('[data-part="cancel"]');
    await wait(300);
    run.eq(await page.eval(`${M}.sim.runningStep()`), "gain", "取消的桥调用抛错：增益步仍在跑");
    run.eq(await finishRun(), null, "增益步走完");
    await heldAt("gain", "取消抛错之后正常做完：停在增益的结果页");
    run.eq(
        await successes(),
        ["下一步：查看这一项的结果"],
        "取消的桥调用抛错之后正常做完：仍显示成功屏（不被当成取消）",
    );
    await click('[data-retest="continue"]');
    await backOnReport("取消抛错之后点“回到报告”回到报告");

    // 从步骤页的准备页重测、再取消：同样没有成功屏，落在这一步的页面
    await load("", "ready");
    await watchSuccess();
    await page.eval(`${q('.step[data-step="quiet"]')}.click()`);
    await page.waitFor(`${q('[data-part="result"]')}?.dataset.step === "quiet"`, { label: "安静结果页" });
    await page.eval(
        `[...${qa('[data-part="result"] .pn__cta .sc-btn')}].find((b) => b.textContent.includes("重新测试")).click()`,
    );
    await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "quiet"`, { label: "安静准备页" });
    await click('[data-part="prep"] [data-part="cta"]');
    await testing("quiet");
    await click('[data-part="cancel"]');
    await settled();
    await wait(1900);
    run.eq(
        [await successes(), await viewNow(), await exists('[data-part="result"]')],
        [[], "quiet", true],
        "从准备页重测做过的步骤再取消：没有成功屏，落在这一步的结果页",
    );

    // 详情：有结果的卡都有重测按钮（有效的也有），写重测哪一步；底噪在增益过期时同样先测增益
    await load("", "ready");
    await open("level");
    run.eq(await text(".dt__cta .sc-btn"), "重测增益", "有效的增益卡：详情里有“重测增益”");
    await esc();
    await open("mouth");
    run.eq(await text(".dt__cta .sc-btn"), "重测距离", "有效的口水音卡：详情里有“重测距离”");
    await click(".dt__cta .sc-btn");
    await testing("position");
    run.eq(await measured(), ["position"], "详情的“重测距离”开始整个位置步");
    await load("", "staleGain");
    await open("noise");
    run.eq(await text(".dt__cta .sc-btn"), "重测增益和底噪", "增益过期时的底噪详情：按钮写“重测增益和底噪”");
    await click(".dt__cta .sc-btn");
    await testing("gain");
    run.eq(await measured(), ["gain"], "增益过期：底噪详情的重测先开始增益步（不然信噪比必然是“再测”）");

    // 方向：卡角图标与详情按钮都先开准备页，从那里开始的一轮做完也回报告
    for (const via of ["icon", "detail"]) {
        await load("", "ready");
        await page.eval(withDirMutate);
        await page.waitFor(`!!${q('[data-part="card-retest"][data-card="dir"]')}`, { label: "方向卡有重测图标" });
        await watchSuccess();
        if (via === "icon") await click('[data-part="card-retest"][data-card="dir"]');
        else {
            await open("dir");
            run.eq(await text(".dt__cta .sc-btn"), "重测话筒指向", "方向详情：按钮写“重测话筒指向”");
            await click(".dt__cta .sc-btn");
        }
        await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "direction"`, { label: `${via}：方向准备页` });
        run.eq(await measured(), [], `${via}：方向先开准备页，不直接开始（要先摆好话筒）`);
        await click('[data-part="prep"] [data-part="cta"]');
        await testing("direction");
        run.eq(await finishRun(), null, `${via}：方向步走完`);
        await heldAt("direction", `${via}：方向做完停在方向的结果页`);
        run.eq(
            [await successes(), await continueText()],
            [["下一步：查看这一项的结果"], "回到报告"],
            `${via}：从报告重测方向，成功屏写去查看这一项的结果，结果页的继续按钮写“回到报告”`,
        );
        await click('[data-retest="continue"]');
        await backOnReport(`${via}：点“回到报告”回到报告`);
    }
    // 从方向的准备页翻走：不算重测了，之后从步骤页开始的方向做完留在方向页
    await load("", "ready");
    await page.eval(withDirMutate);
    await page.waitFor(`!!${q('[data-part="card-retest"][data-card="dir"]')}`, { label: "方向卡有重测图标" });
    await click('[data-part="card-retest"][data-card="dir"]');
    await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "direction"`, { label: "方向准备页" });
    await page.eval(`${q('.step[data-step="gain"]')}.click()`);
    await page.waitFor(`${q(".stk")}?.dataset.step === "gain"`, { label: "翻到增益" });
    await page.eval(`${q('.step[data-step="direction"]')}.click()`);
    await page.waitFor(`${q('[data-part="result"]')}?.dataset.step === "direction"`, { label: "再翻回方向（结果页）" });
    await page.eval(
        `[...${qa('[data-part="result"] .pn__cta .sc-btn')}].find((b) => b.textContent.includes("重新测试")).click()`,
    );
    await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "direction"`, {
        label: "方向准备页（步骤页的重测）",
    });
    await click('[data-part="prep"] [data-part="cta"]');
    await testing("direction");
    await finishRun();
    await settled();
    await wait(1900);
    run.eq(await viewNow(), "direction", "从准备页翻走过：之后在步骤页开始的方向做完留在方向页，不回报告");

    // 不能测（没收到音频）：和“重测这几项”一样去接通页，不开始
    await load("", "ready");
    await page.eval(`${M}.mutate((s) => { s.connect.signalState = "no-callback"; s.connect.callbackAgeSec = 3; })`);
    await page.waitFor(`!!${q('[data-part="card-retest"][data-card="level"]')}`, { label: "报告页" });
    await click('[data-part="card-retest"][data-card="level"]');
    await page.waitFor(`${q(".stk")}?.dataset.step === "connect"`, { label: "不能测：去接通页" });
    run.eq(await measured(), [], "不能测：不开始测量");

    // 英文：名字、成功屏
    await load("?lang=en", "ready");
    await page.eval(withDirMutate);
    await page.waitFor(`${qa('[data-part="card-retest"]')}.length === 9`, { label: "英文：九个重测图标" });
    const enIcons = await icons();
    run.eq(
        enIcons.filter(([id]) => ["plosive", "dr", "noise", "dir"].includes(id)).map(([id, l]) => [id, l]),
        [
            ["dir", "Re-test mic direction (Mic direction)"],
            ["noise", "Re-test noise floor (Noise floor)"],
            ["dr", "Re-test distance (D/R ratio)"],
            ["plosive", "Re-test distance (Plosives)"],
        ],
        "英文的重测图标名字",
    );
    run.check(
        enIcons.every(([, l, ti]) => l === ti && !/[一-鿿\u3000-\u303f\uff00-\uffef]|[{}]|undefined/.test(l)),
        "英文的重测图标名字没有汉字、全角标点与占位符残留",
    );
    run.eq(await fitReport(), [], "英文：重测图标不压住卡名（D/R 卡名最长）");
    await watchSuccess();
    await click('[data-part="card-retest"][data-card="room"]');
    await testing("room");
    await finishRun();
    await heldAt("room", "英文：做完停在房混的结果页");
    run.eq(
        [await successes(), await continueText()],
        [["Next: the result of this step"], "Back to the report"],
        "英文成功屏写 Next: the result of this step，继续按钮写 Back to the report",
    );
    await click('[data-retest="continue"]');
    await backOnReport("英文：点 Back to the report 回到报告");

    // ---- ⑮ 工程里存的上次结果 ----
    const line = () => text('[data-part="restored"]');
    const lineHeight = () => page.eval(`Math.round(${q('[data-part="restored"]')}.getBoundingClientRect().height)`);
    await load("", "ready");
    run.eq(await exists('[data-part="restored"]'), false, "不是读回来的结果：没有那一行");
    await load("", "restored");
    run.eq(
        await line(),
        "这些是工程里存的上次结果，测于 11月30日 14:05。如果调整过增益、位置或房间，点击下面对应的按钮重测。",
        "读回来的结果：页顶一行写测于何时，之后动过什么点下面的按钮",
    );
    run.eq(
        await page.eval(`${q(".rp")}.firstElementChild.dataset.part`),
        "restored",
        "那一行在报告的最上面，在“最该改”之前",
    );
    run.check((await lineHeight()) <= 17, "中文只占一行");
    await load("?lang=en", "restored");
    run.eq(
        await line(),
        "Last results saved in this project, measured Nov 30, 14:05. Gain, position or room changed? Retest with the matching button below.",
        "英文的那一行",
    );
    run.check((await lineHeight()) <= 17, "英文只占一行");
    // 不是今年的：带年份，英文仍只占一行
    const lastYear = restoredFrom(SCENES.ready(), new Date(new Date().getFullYear() - 1, 11, 31, 23, 59).getTime());
    await page.eval(`${M}.mutate((s) => Object.assign(s, ${JSON.stringify(lastYear)}, { lang: "en" }))`);
    await page.waitFor(
        `${q('[data-part="restored"]')}?.textContent.includes("Dec 31, ${new Date().getFullYear() - 1}, 23:59")`,
        {
            label: "去年的结果带年份",
        },
    );
    run.check((await lineHeight()) <= 17, "英文带年份也只占一行");
    run.eq(await fitReport(), [], "英文带年份：报告不溢出");
    // 各步不在同一天：写日期范围；最长的是两头都带年份的英文，仍只占一行
    const spread = restoredFrom(SCENES.ready(), new Date(new Date().getFullYear(), 10, 30, 14, 5).getTime());
    spread.steps.gain.doneAtMs = new Date(new Date().getFullYear() - 1, 11, 30, 8, 0).getTime();
    await page.eval(`${M}.mutate((s) => Object.assign(s, ${JSON.stringify(spread)}, { lang: "en" }))`);
    const range = `measured Dec 30, ${new Date().getFullYear() - 1} – Nov 30, ${new Date().getFullYear()}.`;
    await page.waitFor(`${q('[data-part="restored"]')}?.textContent.includes(${JSON.stringify(range)})`, {
        label: "跨年的日期范围",
    });
    run.check((await lineHeight()) <= 17, "英文跨年的日期范围也只占一行");
    run.eq(await fitReport(), [], "英文跨年的日期范围：报告不溢出");
    await page.eval(`${M}.mutate((s) => Object.assign(s, ${JSON.stringify(spread)}, { lang: "zh" }))`);
    await page.waitFor(
        `${q('[data-part="restored"]')}?.textContent.includes("至 ${new Date().getFullYear()}年11月30日")`,
        {
            label: "中文日期范围",
        },
    );
    run.check((await lineHeight()) <= 17, "中文跨年的日期范围也只占一行");
    // 那一行不折行时要多宽（量一份不折行的副本，不动页面上的那一行），与它能用的宽度（容器右边界减去文字左边）
    const lineWidths = () =>
        page.eval(`(() => {
        const p = ${q('[data-part="restored"]')};
        const s = p.querySelector("span");
        const c = s.cloneNode(true);
        c.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap";
        p.appendChild(c);
        const w = c.getBoundingClientRect().width;
        c.remove();
        return { w, avail: p.getBoundingClientRect().right - s.getBoundingClientRect().left };
    })()`);
    // 法语：句子最长，日期也最长（月份全名，范围两头各带年份，“1er”比别的日子长，九月最长）；仍只占一行，卡片不溢出
    await load("?lang=fr", "restored");
    run.eq(
        await line(),
        "Derniers résultats du projet, mesurés le 30\u00a0novembre à 14:05. Gain, position ou pièce modifiés\u202f? Relancez le bon test ci-dessous.",
        "法语的那一行",
    );
    run.check((await lineHeight()) <= 17, "法语只占一行");
    run.eq(await fitReport(["top", "icon"]), [], "法语：页顶那一行没有把卡片挤出主区");
    const frYear = new Date().getFullYear();
    const frLast = restoredFrom(SCENES.ready(), new Date(frYear - 1, 11, 31, 23, 59).getTime());
    await page.eval(`${M}.mutate((s) => Object.assign(s, ${JSON.stringify(frLast)}, { lang: "fr" }))`);
    await page.waitFor(
        `${q('[data-part="restored"]')}?.textContent.includes("31\u00a0décembre\u00a0${frYear - 1} à 23:59")`,
        { label: "法语：去年的结果带年份" },
    );
    run.check((await lineHeight()) <= 17, "法语带年份也只占一行");
    // 起止两头的月份由 m1、m2 给（从 0 数，起在去年、止在今年）；日取每月一日，“1er”比别的日子写得长
    const frRange = async (m1, m2) => {
        const snap = restoredFrom(SCENES.ready(), new Date(frYear, m2, 1, 14, 5).getTime());
        snap.steps.gain.doneAtMs = new Date(frYear - 1, m1, 1, 8, 0).getTime();
        await page.eval(`${M}.mutate((s) => Object.assign(s, ${JSON.stringify(snap)}, { lang: "fr" }))`);
        const name = (m) => new Date(2000, m, 1).toLocaleDateString("fr-FR", { month: "long" });
        await page.waitFor(
            `${q('[data-part="restored"]')}?.textContent.includes("mesurés du 1er\u00a0${name(m1)}\u00a0${frYear - 1} au 1er\u00a0${name(m2)}\u00a0${frYear}.")`,
            { label: `法语：${name(m1)} ${frYear - 1} 到 ${name(m2)} ${frYear}` },
        );
        return (await lineWidths()).w;
    };
    // 九月到九月、每月一日：折成两行会把下面的卡片顶出去，所以不只要一行，还要留余量（别的 WebView 的排版可能略宽）
    const sepSep = await frRange(8, 8);
    const { avail } = await lineWidths();
    run.check((await lineHeight()) <= 17, "法语跨年的日期范围（九月、每月一日）也只占一行");
    run.eq(await fitReport(["top", "icon"]), [], "法语跨年的日期范围：页顶那一行没有把卡片挤出主区");
    run.check(
        sepSep <= avail * 0.98,
        `法语九月到九月的那一行宽 ${sepSep.toFixed(1)} px，不超过可用宽度 ${avail.toFixed(1)} px 的 98%`,
    );
    // 九月真的是最宽的：两头的月份宽度相加，各扫一头（另一头固定九月）就能推出最宽的组合
    const fromScan = [];
    const toScan = [];
    for (let m = 0; m < 12; m++) fromScan.push(await frRange(m, 8));
    for (let m = 0; m < 12; m++) toScan.push(await frRange(8, m));
    const widest = Math.max(...fromScan) + Math.max(...toScan) - sepSep;
    run.check(
        widest <= avail * 0.98,
        `法语最宽的日期组合宽 ${widest.toFixed(1)} px（起 ${fromScan.indexOf(Math.max(...fromScan)) + 1} 月、止 ${toScan.indexOf(Math.max(...toScan)) + 1} 月），不超过可用宽度的 98%`,
    );
    run.check(widest <= sepSep + 0.5, "九月到九月就是最宽的组合");
    // 页顶多了一行：最挤的几个场景加上它，卡片仍不溢出
    for (const lang of ["zh", "en", "fr"]) {
        for (const scene of ["veryBoomy", "room1Dir", "lowConfidence", "voicePoor", "closer", "sibNarrow"]) {
            await load(lang === "zh" ? "" : `?lang=${lang}`, scene);
            const at = new Date(new Date().getFullYear(), 10, 30, 14, 5).getTime();
            // 法语用最长的写法：增益是去年九月一日测的、其余是今年九月一日，页顶是两头带年份的日期范围
            const gainAt = lang === "fr" ? new Date(new Date().getFullYear() - 1, 8, 1, 8, 0).getTime() : at;
            const restAt = lang === "fr" ? new Date(new Date().getFullYear(), 8, 1, 14, 5).getTime() : at;
            await page.eval(
                `${M}.mutate((s) => { s.restored = true; for (const k of Object.keys(s.steps)) s.steps[k].doneAtMs = ${restAt}; s.steps.gain.doneAtMs = ${gainAt}; })`,
            );
            await page.waitFor(`!!${q('[data-part="restored"]')}`, { label: `${lang} ${scene} 加上那一行` });
            run.eq(
                await fitReport(lang === "fr" ? ["top", "icon"] : []),
                [],
                `${lang} 场景 ${scene} 加上那一行：报告不溢出`,
            );
            run.eq(
                await nextProblems(`${lang} ${scene}`),
                [],
                `${lang} 场景 ${scene} 加上那一行：录音入口在右下角、不压字`,
            );
        }
    }
    // “我动过了”只标过期，那一行还在；做完新的一步，那一行就没了
    await load("", "restored");
    await click(".chg .sc-btn:nth-of-type(1)");
    await page.waitFor(`${q(".fix")}?.dataset.tone === "gray"`, { label: "调了增益后顶部变成灰色" });
    run.eq(await exists('[data-part="restored"]'), true, "“我调了增益”之后那一行还在");
    // 确认窗打开时报告是 inert 的，用户得先关窗才能点卡角的重测按钮
    await page.waitFor(`!!${q('[data-part="change-later"]')}`, { label: "调了增益后弹出确认框" });
    await click('[data-part="change-later"]');
    await click('[data-part="card-retest"][data-card="room"]');
    await testing("room");
    run.eq(await exists('[data-part="restored"]'), true, "这一步还在测：报告里那一行还在");
    await finishRun();
    await heldAt("room", "房间做完停在房混的结果页");
    await click('[data-retest="continue"]');
    await backOnReport("点“回到报告”回到报告");
    run.eq(await exists('[data-part="restored"]'), false, "回到报告：那一行仍没有");
    void settle;

    // ---- ⑭ 重开窗口回到上次的页面；从报告发起的重测进行中关窗再开，仍回报告 ----
    // 像插件那样：编辑器析构（假后端关窗）后重新装载页面，快照与导航状态留在“处理器”（假后端）里
    const reopen = async (label) => {
        await page.eval(`(${FD}.documentElement.dataset.closed = "1", true)`);
        await page.eval(`${M}.closeEditor()`);
        await page.eval(`(document.getElementById("frame").contentWindow.location.reload(), true)`);
        await page.waitFor(
            `(() => { const d = ${FD}?.documentElement; return !!d && d.dataset.closed !== "1" && d.dataset.ready === "1"; })()`,
            { label },
        );
    };
    const nav = () => page.eval(`${M}.currentNav()`);
    const onPrep = (step, label) =>
        page.waitFor(
            `${q('[data-part="prep"]')}?.dataset.step === "${step}" && ${FD}.getElementById("shell").dataset.remote === "0"`,
            { timeout: 8000, label },
        );
    for (const lang of ["zh", "en"]) {
        const en = lang === "en";
        const result = en ? "Next: the result of this step" : "下一步：查看这一项的结果";
        const toReport = en ? "Back to the report" : "回到报告";
        const query = en ? "?lang=en" : "";

        // 停在报告 -> 重开 -> 首屏是报告（不是接通页）
        await load(query, "ready");
        run.eq(await viewNow(), "report", `${lang}：停在报告`);
        run.eq((await nav()).page, "report", `${lang}：页面把“停在报告”报给了处理器`);
        await reopen(`${lang}：停在报告时关窗再开`);
        await settle();
        run.eq(await viewNow(), "report", `${lang}：重开后首屏是报告`);
        run.eq(await exists('[data-part="report-page"]'), true, `${lang}：重开后画的是报告页`);

        // 从报告点卡角重测增益 -> 进行中关窗重开 -> 这一步继续显示进行中，测完回报告
        await load(query, "ready");
        await page.eval(withDirMutate);
        await click('[data-part="card-retest"][data-card="level"]');
        await testing("gain");
        run.eq(
            await nav(),
            { page: "gain", retest: true, queue: [], armed: false },
            `${lang}：重测进行中，处理器记着“从报告发起、做完回报告”`,
        );
        await reopen(`${lang}：增益进行中关窗再开`);
        await testing("gain");
        run.eq(await measured(), ["gain"], `${lang}：重开后没有再开始一次增益`);
        await watchSuccess();
        run.eq(await finishRun(), null, `${lang}：增益步走完`);
        await heldAt("gain", `${lang}：重开后做完停在增益的结果页`);
        run.eq(await successes(), [result], `${lang}：重开后成功屏写“${result}”`);
        run.eq(await measured(), ["gain"], `${lang}：重开后做完，没有多开一步`);
        run.eq(
            await nav(),
            { page: "gain", retest: true, queue: [], armed: false },
            `${lang}：停在结果页等继续：处理器仍记着“从报告发起”，页面就是这一步`,
        );
        // 停在结果页时关窗再开：还在这一步的结果页，继续按钮还在
        await reopen(`${lang}：停在增益的结果页时关窗再开`);
        await heldAt("gain", `${lang}：重开后仍在增益的结果页`);
        run.eq(
            [await continueText(), await exists('[data-part="report-page"]'), await measured()],
            [toReport, false, ["gain"]],
            `${lang}：重开后仍是结果页，继续按钮写“${toReport}”，没有直接回报告，也没有多开一步`,
        );
        await click('[data-retest="continue"]');
        await backOnReport(`${lang}：重开后点“${toReport}”回到报告`);
        run.eq(
            await nav(),
            { page: "report", retest: false, queue: [], armed: false },
            `${lang}：回到报告后重测的去处清掉`,
        );
        // 停在结果页时去了别的页：整个重测作废，之后再开窗不再带继续按钮
        await load(query, "ready");
        await click('[data-part="card-retest"][data-card="level"]');
        await testing("gain");
        await finishRun();
        await heldAt("gain", `${lang}：做完停在增益的结果页（准备翻走）`);
        await page.eval(`${q('.step[data-step="quiet"]')}.click()`);
        await page.waitFor(`${q(".stk")}?.dataset.step === "quiet"`, { label: `${lang}：翻到底噪` });
        await page.eval(`${q('.step[data-step="gain"]')}.click()`);
        await page.waitFor(`${q('[data-part="result"]')}?.dataset.step === "gain"`, { label: `${lang}：再翻回增益` });
        run.eq(await exists('[data-retest="continue"]'), false, `${lang}：翻走再翻回：重测作废，没有继续按钮`);
        run.eq(
            await nav(),
            { page: "gain", retest: false, queue: [], armed: false },
            `${lang}：翻走之后处理器不再记着重测`,
        );

        // 重开后取消：仍判得对，回报告、没有成功屏
        await load(query, "ready");
        await click('[data-part="card-retest"][data-card="level"]');
        await testing("gain");
        await reopen(`${lang}：增益进行中关窗再开（取消）`);
        await testing("gain");
        await watchSuccess();
        await click('[data-part="cancel"]');
        await settled();
        await wait(1900);
        run.eq([await successes(), await viewNow()], [[], "report"], `${lang}：重开后取消：没有成功屏，回到报告`);
    }

    // 排队的几步：增益过期，点底噪的重测图标是“重测增益和安静”，增益做完停在增益的结果页，点继续落在安静的准备页，
    // 安静做完停在安静的结果页，点“回到报告”回报告。每个交界处关窗再开都照样按队列走完
    await load("", "staleGain");
    await watchSuccess();
    await click('[data-part="card-retest"][data-card="noise"]');
    await testing("gain");
    run.eq(
        await nav(),
        { page: "gain", retest: true, queue: ["quiet"], armed: false },
        "重测增益和安静：处理器记着增益在跑、之后还有安静",
    );
    await reopen("增益进行中关窗再开（队列里还有安静）");
    await testing("gain");
    await finishRun();
    await heldAt("gain", "重开后增益做完停在增益的结果页");
    run.eq(
        [await continueText(), await nav()],
        ["继续重测：底噪", { page: "gain", retest: true, queue: ["quiet"], armed: false }],
        "增益做完停在结果页：继续按钮写底噪，处理器记着这一页还在重测里、后面还有安静",
    );
    await reopen("增益的结果页上关窗再开（队列里还有安静）");
    await heldAt("gain", "重开后仍在增益的结果页");
    run.eq(await continueText(), "继续重测：底噪", "停在结果页关窗再开：继续按钮还在，仍去安静");
    run.eq(await measured(), ["gain"], "重开后没有替用户开下一步");
    await click('[data-retest="continue"]');
    await onPrep("quiet", "点继续后落在安静的准备页");
    run.eq(
        await nav(),
        { page: "quiet", retest: true, queue: [], armed: true },
        "点继续落在安静的准备页：处理器记着这一页在等用户点开始",
    );
    await reopen("安静的准备页等开始时关窗再开");
    await onPrep("quiet", "重开后仍是安静的准备页");
    run.eq(await measured(), ["gain"], "重开后安静仍等用户自己点开始");
    await click('[data-part="prep"] [data-part="cta"]');
    await testing("quiet");
    await reopen("安静进行中关窗再开");
    await testing("quiet");
    await watchSuccess();
    await finishRun();
    await heldAt("quiet", "重开后安静做完停在安静的结果页");
    run.eq(
        [await successes(), await continueText()],
        [["下一步：查看这一项的结果"], "回到报告"],
        "队列走完：成功屏写去查看这一项的结果，安静的结果页上继续按钮写“回到报告”",
    );
    await click('[data-retest="continue"]');
    await backOnReport("点“回到报告”回到报告");
    run.eq(await measured(), ["gain", "quiet"], "队列走完：测过的是增益和安静各一次");

    // 窗口关着的时候这一步在后台做完了：重开后落在这一步的结果页，继续按钮还在（队列有下一步写下一项，没有了写回到报告）
    await load("", "staleGain");
    await click('[data-part="card-retest"][data-card="noise"]');
    await testing("gain");
    await page.eval(`${M}.closeEditor()`);
    await finishRun();
    await page.eval(`(document.getElementById("frame").contentWindow.location.reload(), true)`);
    await heldAt("gain", "窗口关着时增益做完：重开后落在增益的结果页");
    run.eq(
        [await continueText(), await measured()],
        ["继续重测：底噪", ["gain"]],
        "窗口关着时增益做完：继续按钮写底噪，安静仍等用户自己点",
    );
    await click('[data-retest="continue"]');
    await onPrep("quiet", "点继续后落在安静的准备页");
    await click('[data-part="prep"] [data-part="cta"]');
    await testing("quiet");
    await page.eval(`${M}.closeEditor()`);
    await finishRun();
    await page.eval(`(document.getElementById("frame").contentWindow.location.reload(), true)`);
    await heldAt("quiet", "窗口关着时最后一步做完：重开后落在安静的结果页");
    run.eq(await continueText(), "回到报告", "窗口关着时最后一步做完：不直接落在报告，继续按钮写“回到报告”");
    await click('[data-retest="continue"]');
    await backOnReport("点“回到报告”回到报告");
    run.eq(await nav(), { page: "report", retest: false, queue: [], armed: false }, "落在报告后重测的去处清掉");

    // 方向：从报告点重测先开准备页（等用户摆好话筒），关窗再开仍在那一页，开始、做完停在方向的结果页，点“回到报告”回报告
    await load("", "ready");
    await page.eval(withDirMutate);
    await page.waitFor(`!!${q('[data-part="card-retest"][data-card="dir"]')}`, { label: "方向卡有重测图标" });
    await click('[data-part="card-retest"][data-card="dir"]');
    await onPrep("direction", "方向准备页");
    await reopen("方向准备页等开始时关窗再开");
    await onPrep("direction", "重开后仍是方向准备页");
    await watchSuccess();
    await click('[data-part="prep"] [data-part="cta"]');
    await testing("direction");
    await finishRun();
    await heldAt("direction", "重开后方向做完停在方向的结果页");
    run.eq(
        [await successes(), await continueText()],
        [["下一步：查看这一项的结果"], "回到报告"],
        "重开后从方向准备页开始的一轮做完：停在方向的结果页，继续按钮写“回到报告”",
    );
    await click('[data-retest="continue"]');
    await backOnReport("重开后点“回到报告”回到报告");

    // 不是从报告发起的：停在位置的结果页重开仍是位置页；从步骤页开始的一轮在跑时重开，做完留在这一步，不回报告
    await load("", "ready");
    await page.eval(`${q('.step[data-step="position"]')}.click()`);
    await page.waitFor(`${q('[data-part="result"]')}?.dataset.step === "position"`, { label: "位置结果页" });
    await reopen("位置结果页关窗再开");
    run.eq(await viewNow(), "position", "停在位置结果页再开窗：首屏是位置");
    await page.eval(
        `[...${qa('[data-part="result"] .pn__cta .sc-btn')}].find((b) => b.textContent.includes("重新测试")).click()`,
    );
    await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "position"`, { label: "位置准备页" });
    await click('[data-part="prep"] [data-part="cta"]');
    await testing("position");
    run.eq(
        await nav(),
        { page: "position", retest: false, queue: [], armed: false },
        "从步骤页开始的重测：处理器没有记“回报告”",
    );
    await reopen("步骤页开始的位置步进行中关窗再开");
    await testing("position");
    await finishRun();
    await settled();
    await wait(1900);
    run.eq(await viewNow(), "position", "步骤页开始的一轮重开后做完：留在这一步，不回报告");

    // 处理器给了坏值：回到接通页，并把页面此刻的位置报回去
    await load("", "ready");
    await page.eval(`${M}.setNavRaw({ page: "nowhere", retest: true })`);
    await reopen("处理器给了未知页面");
    run.eq(await viewNow(), "connect", "未知的页面 id：回到接通页");
    run.eq((await nav()).page, "connect", "坏值被页面此刻的位置覆盖");
    await page.eval(`${M}.setNavRaw("report")`);
    await reopen("处理器给了不是对象的值");
    run.eq(await viewNow(), "connect", "nav 不是对象：回到接通页");
    await page.eval(`${M}.setNavRaw({ page: "gain", retest: true, queue: [3, "x", null], armed: true })`);
    await reopen("处理器给了写坏的队列");
    run.eq(await viewNow(), "gain", "队列写坏：页面仍是 nav 记的那一页");
    run.eq(await nav(), { page: "gain", retest: false, queue: [], armed: false }, "队列写坏：当没有重测，且被页面纠正");

    // ---- ⑭b 边界：页面被强制换页、点重测到第一份“在跑”快照之间关窗、成功屏期间关窗、连续重开、重开后取消 ----
    // 取回的重测落在方向的准备页，话筒类型此刻改成耳机麦（方向步没了）：页面被换到别的页，重测的去处跟着作废，
    // 重开后停在页面落脚的那一页，不会被当成“窗口关着时做完了”而走到报告
    await load("", "ready");
    await page.eval(withDirMutate);
    await page.waitFor(`!!${q('[data-part="card-retest"][data-card="dir"]')}`, { label: "方向卡有重测图标" });
    await click('[data-part="card-retest"][data-card="dir"]');
    await onPrep("direction", "方向准备页");
    run.eq(
        await nav(),
        { page: "direction", retest: true, queue: [], armed: true },
        "方向准备页等开始：处理器记着从报告发起、等开始",
    );
    await page.eval(`${M}.mutate((s) => { s.micType = "headset"; })`);
    await page.waitFor(`${q(".stk")}?.dataset.step !== "direction"`, { label: "方向步没了：页面被换到别的页" });
    const landed = await viewNow();
    run.check(landed !== "report", `页面被换到 ${landed}，不是报告`);
    run.eq(
        await nav(),
        { page: landed, retest: false, queue: [], armed: false },
        "页面被强制换页：重测的去处作废，处理器记着页面落脚的那一页",
    );
    await reopen("话筒改成耳机麦、页面被换页之后关窗再开");
    run.eq(await viewNow(), landed, "重开后仍停在页面落脚的那一页，没有走到报告");

    // 点了重测、第一步的“在跑”快照还没到时关窗：去处在点的那一刻就报给处理器，重开后这一步照样回报告。
    // 中间来了别的快照（页面还在报告上）也不能把它改回“报告”
    for (const [label, between] of [
        ["紧接着关窗", ""],
        ["中间又来了一份快照", `${M}.mutate(() => {}), `],
    ]) {
        await load("", "ready");
        await watchSuccess();
        // 同一拍里点完就关窗：页面再也收不到第一份“在跑”快照
        await page.eval(
            `(${q('[data-part="card-retest"][data-card="level"]')}.click(), ${between}${M}.closeEditor(), true)`,
        );
        await page.eval(`new Promise((r) => setTimeout(r, 60))`);
        run.eq(
            await nav(),
            { page: "gain", retest: true, queue: [], armed: false },
            `点重测（${label}）：第一份“在跑”快照之前，处理器已记着增益加回报告的去处`,
        );
        await reopen(`点重测后${label}、关窗再开`);
        await testing("gain");
        await watchSuccess();
        await finishRun();
        await heldAt("gain", `点重测后${label}、重开：做完停在增益的结果页`);
        run.eq(
            [await successes(), await continueText()],
            [["下一步：查看这一项的结果"], "回到报告"],
            `点重测后${label}、重开：成功屏写去查看这一项的结果，继续按钮写“回到报告”`,
        );
        await click('[data-retest="continue"]');
        await backOnReport(`点重测后${label}、重开：点“回到报告”回到报告`);
    }
    // 开始被拒（回 disabled）：去处撤回，处理器记着页面还在报告上
    await load("", "ready");
    await page.eval(`${M}.setStartRefused(true)`);
    await click('[data-part="card-retest"][data-card="level"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { timeout: 8000, label: "开始被拒" });
    await wait(100);
    run.eq((await nav()).retest, false, "开始被拒：没有留下“从报告发起”的去处");
    await page.eval(`${M}.setStartRefused(false)`);

    // 采样率改了以后，刚测完的增益也会过期，原生会清掉底噪所需的说话电平，不能接着测底噪
    await load("", "staleGain");
    await click('[data-part="card-retest"][data-card="noise"]');
    await testing("gain");
    await finishRun();
    await heldAt("gain", "宿主改采样率之前：停在增益的结果页，等继续重测");
    await page.eval(`${M}.mutate((s) => {
        s.device.sampleRate = 44100;
        s.steps.gain.status = "stale";
        s.results.gain.stale = true;
    })`);
    await page.waitFor(`!!${q('[data-part="result"][data-step="gain"] .rc[data-st="stale"]')}`, {
        label: "宿主改采样率后增益结果过期",
    });
    run.eq(
        [await viewNow(), await continueText(), await measured()],
        ["gain", null, ["gain"]],
        "增益过期后仍在增益页，继续按钮消失",
    );
    run.eq(await nav(), { page: "gain", retest: false, queue: [], armed: false }, "增益过期后处理器记下这轮重测已作废");

    // 成功屏停留期间关窗（队列里还有安静）：重开后落在增益的结果页，继续按钮写安静；没有下一步时写“回到报告”
    await load("", "staleGain");
    await click('[data-part="card-retest"][data-card="noise"]');
    await testing("gain");
    await finishRun();
    await page.waitFor(`!!${q('.rm[data-struct="success"]')}`, { timeout: 8000, label: "增益的成功屏" });
    await reopen("增益的成功屏上关窗再开（队列里还有安静）");
    await heldAt("gain", "成功屏期间关窗：重开后落在增益的结果页");
    run.eq(
        [await continueText(), await measured()],
        ["继续重测：底噪", ["gain"]],
        "成功屏期间关窗：继续按钮写安静，安静仍等用户自己点开始",
    );
    run.eq(
        await nav(),
        { page: "gain", retest: true, queue: ["quiet"], armed: false },
        "成功屏期间关窗：处理器记着增益的结果页还在重测里、后面有安静",
    );
    await load("", "ready");
    await click('[data-part="card-retest"][data-card="level"]');
    await testing("gain");
    await finishRun();
    await page.waitFor(`!!${q('.rm[data-struct="success"]')}`, { timeout: 8000, label: "增益的成功屏（单项）" });
    await reopen("增益的成功屏上关窗再开（没有下一步）");
    await heldAt("gain", "成功屏期间关窗、没有下一步：重开后落在增益的结果页");
    run.eq(await continueText(), "回到报告", "成功屏期间关窗、没有下一步：继续按钮写“回到报告”");
    await click('[data-retest="continue"]');
    await backOnReport("点“回到报告”回到报告");

    // 连续关窗重开两次：重测的去处不丢
    await load("", "staleGain");
    await click('[data-part="card-retest"][data-card="noise"]');
    await testing("gain");
    await reopen("增益进行中第一次关窗再开");
    await testing("gain");
    await reopen("增益进行中第二次关窗再开");
    await testing("gain");
    run.eq(
        await nav(),
        { page: "gain", retest: true, queue: ["quiet"], armed: false },
        "连续重开两次：处理器仍记着增益加队列里的安静",
    );
    await finishRun();
    await heldAt("gain", "连续重开两次后增益做完：停在增益的结果页");
    await click('[data-retest="continue"]');
    await onPrep("quiet", "点继续后落在安静的准备页");
    await reopen("安静准备页第一次关窗再开");
    await reopen("安静准备页第二次关窗再开");
    await onPrep("quiet", "安静准备页连续重开两次：仍在那一页");

    // 开始被拒时仍有旧的底噪结果；再推一份快照，确认重画也留在准备页，用户能直接再点开始
    await page.eval(`${M}.setStartRefused(true)`);
    await click('[data-part="prep"] [data-part="cta"]');
    await page.waitFor(`!!${q('[data-part="toast"][data-state="shell.err.generic"]:not([hidden])')}`, {
        label: "底噪开始被拒，显示错误提示",
    });
    await page.eval(`${M}.mutate(() => {})`);
    await onPrep("quiet", "底噪开始被拒后仍在准备页");
    run.eq(
        await nav(),
        { page: "quiet", retest: true, queue: [], armed: true },
        "底噪开始被拒后，处理器仍记着停在准备页等开始",
    );
    await page.eval(`${M}.setStartRefused(false)`);

    // 在同一准备页再点开始，再取消：回报告，没有成功屏，不再算重测
    await watchSuccess();
    await click('[data-part="prep"] [data-part="cta"]');
    await testing("quiet");
    await click('[data-part="cancel"]');
    await settled();
    await wait(1900);
    run.eq([await successes(), await viewNow()], [[], "report"], "重试开始后再取消：没有成功屏，回到报告");
    run.eq(await nav(), { page: "report", retest: false, queue: [], armed: false }, "取消回报告后重测的去处清掉");

    // ---- ⑮b 重开工程：“处理器”读回了结果（restored）和存的页面（工程只存页面，读回来不是重测）----
    // 窗口关着的时候把“处理器”换成读完工程的样子，再装载页面：首屏由快照的 nav 决定，测试不点任何步骤
    const reopenProject = async (query, navPage, label) => {
        await load(query, "ready");
        await page.eval(`(${FD}.documentElement.dataset.closed = "1", true)`);
        await page.eval(`${M}.closeEditor()`);
        const lang = query.includes("lang=en") ? "en" : "zh";
        await page.eval(
            `${M}.mutate((s) => Object.assign(s, ${JSON.stringify(SCENES.restored())}, { lang: ${JSON.stringify(lang)} }))`,
        );
        await page.eval(`${M}.setNavRaw(${JSON.stringify({ page: navPage, retest: false, queue: [], armed: false })})`);
        await page.eval(`(document.getElementById("frame").contentWindow.location.reload(), true)`);
        await page.waitFor(
            `(() => { const d = ${FD}?.documentElement; return !!d && d.dataset.closed !== "1" && d.dataset.ready === "1"; })()`,
            { label },
        );
    };
    for (const query of ["", "?lang=en"]) {
        const lang = query ? "en" : "zh";
        await reopenProject(query, "report", `${lang}：重开工程，存的是报告`);
        await settle();
        run.eq(await viewNow(), "report", `${lang}：重开工程，首屏是存的报告页`);
        run.eq(await exists('[data-part="restored"]'), true, `${lang}：重开工程落在报告上，页顶那一行在`);
        run.eq(
            await page.eval(`${q(".rp")}.firstElementChild.dataset.part`),
            "restored",
            `${lang}：那一行在报告的最上面`,
        );
        run.eq(
            await nav(),
            { page: "report", retest: false, queue: [], armed: false },
            `${lang}：页面报回去的仍是报告`,
        );
    }
    await reopenProject("", "position", "重开工程，存的是位置页");
    await page.waitFor(`${q(".stk")}?.dataset.step === "position"`, { label: "重开工程落在位置页" });
    run.eq(await viewNow(), "position", "存的是位置页：首屏是位置页，不是报告");
    run.eq(await exists('[data-part="restored"]'), false, "不在报告上：没有那一行");
    await reopenProject("", "connect", "重开工程，没存页面（回接通页）");
    await wait(300);
    run.eq(await viewNow(), "connect", "没存页面：首屏是接通页，结果读回来了也不挑报告");

    // ---- ⑯ 结果卡的内容不越过卡的内缘：三种语言、七档缩放、最长的写法、页顶的提示行 ----
    // 卡是固定高的（整页减去顶上一行，两行卡按 0.93 : 1.07 分）。法语的说明、计数、“上次 → 现在”各占两三行，重测过一次的卡
    // 就比卡高，底下的“可信”被切掉一半；页顶多一行提示时卡更矮。内容放不下时不裁，卡按内容撑高、整页滚动。
    // 每张卡里所有元素的下沿、右沿都不能越过卡的内缘（边框里面）。场景见 report-fixtures.js：九张卡都带“上次 → 现在”，
    // retestedAll 是常见读数，retestedWide 是最宽的读数加最长的说明，retestedWhy 是九张卡都写“再测一次”加最长的原因，
    // retestedDir 是方向卡的词最长、读数是两位整数，retestedDirTie 是方向两次都一样响（方向说明最长），
    // retestedSibNarrow 是齿音退回单频段电平的最长说明。页顶：none 没有提示行，bandwidth 是缺高频的带宽提示，
    // restored 是重开工程时那一行“上次结果”，both 两行都有。
    // 缩放按档位开窗（设计盒不变，只是 CSS zoom），字在不同倍率下折行的位置不一样，所以每档都量：
    // 没有提示行时常见与最宽的读数、最长的原因在默认档量全套，其余六档量最挤的四个场景；有提示行时两行都有的在七档量最挤的，
    // 只有一行的在默认档量。
    const SPILL_ALL = [
        "retestedAll",
        "retestedWide",
        "retestedWhy",
        "retestedDir",
        "retestedDirTie",
        "retestedSibNarrow",
    ];
    const SPILL_TIGHT = ["retestedWide", "retestedDir", "retestedDirTie", "retestedSibNarrow"];
    const SPILL_SCALES = [0.5, 0.65, 0.8, 1, 1.25, 1.5, 2];
    const TOPS = {
        none: (snap) => snap,
        bandwidth: withBandwidthNotice,
        restored: (snap) => restoredFrom(snap),
        both: (snap) => restoredFrom(withBandwidthNotice(snap)),
    };
    const SPILL_MATRIX = [
        ...SPILL_ALL.map((scene) => ["none", 1, scene]),
        ...SPILL_SCALES.filter((f) => f !== 1).flatMap((f) => SPILL_TIGHT.map((scene) => ["none", f, scene])),
        ...SPILL_SCALES.flatMap((f) => SPILL_TIGHT.map((scene) => ["both", f, scene])),
        ...["bandwidth", "restored"].flatMap((top) => SPILL_TIGHT.map((scene) => [top, 1, scene])),
    ];
    const SPILL_TOLERANCE_PX = 1;
    // 每张卡越过内缘多少设计像素；返回 "卡 下 多少 右 多少" 的列表（只列越过的那一边），没有越过的卡不列
    const cardSpill = () =>
        page.eval(`(() => {
            const out = [];
            for (const c of ${qa(".rp .rc")}) {
                const r = c.getBoundingClientRect();
                const z = r.height / c.offsetHeight || 1; // 外壳的 CSS zoom：矩形是放大后的，边框与差值要换回设计像素
                const cs = ${FD}.defaultView.getComputedStyle(c);
                const bottom = r.bottom - parseFloat(cs.borderBottomWidth) * z;
                const right = r.right - parseFloat(cs.borderRightWidth) * z;
                let dy = -Infinity;
                let dx = -Infinity;
                for (const n of c.querySelectorAll("*")) {
                    const b = n.getBoundingClientRect();
                    if (!b.width && !b.height) continue;
                    dy = Math.max(dy, (b.bottom - bottom) / z);
                    dx = Math.max(dx, (b.right - right) / z);
                }
                const over = [];
                if (dy > ${SPILL_TOLERANCE_PX}) over.push("下 " + dy.toFixed(1));
                if (dx > ${SPILL_TOLERANCE_PX}) over.push("右 " + dx.toFixed(1));
                if (over.length) out.push(c.dataset.card + " " + over.join(" "));
            }
            return out;
        })()`);
    // 中文的折行：“上次 … → 现在 …”里“现在”两个字在同一行；状态词（圆点后面的字）整个在一行里。
    // 逐字取矩形：同一行的字，上沿相同
    const zhWraps = (wordOneLine) =>
        page.eval(`(() => {
            const out = [];
            const lines = (node) => {
                const tops = [];
                const w = ${FD}.createTreeWalker(node, NodeFilter.SHOW_TEXT);
                for (let t = w.nextNode(); t; t = w.nextNode()) {
                    for (let i = 0; i < t.data.length; i++) {
                        if (!t.data[i].trim()) continue;
                        const g = ${FD}.createRange();
                        g.setStart(t, i);
                        g.setEnd(t, i + 1);
                        const b = g.getBoundingClientRect();
                        tops.push({ ch: t.data[i], top: Math.round(b.top) });
                    }
                }
                return tops;
            };
            for (const c of ${qa(".rp .rc")}) {
                const prev = c.querySelector(".rc__prev");
                if (prev && !prev.dataset.part) {
                    const t = lines(prev);
                    const i = t.findIndex((x, k) => x.ch === "现" && t[k + 1]?.ch === "在");
                    if (i >= 0 && t[i].top !== t[i + 1].top) out.push(c.dataset.card + " 现在拆成两行");
                }
                const word = c.querySelector(".rc__word > span");
                if (${wordOneLine} && word && new Set(lines(word).map((x) => x.top)).size > 1) out.push(c.dataset.card + " 状态词折成两行");
            }
            return out;
        })()`);
    const spills = [];
    const wraps = [];
    const scrolls = [];
    let spillLoads = 0;
    for (const lang of ["zh", "en", "fr"]) {
        for (const [top, f, scene] of SPILL_MATRIX) {
            await load(`?lang=${lang}&scale=${f}`, () => TOPS[top](SCENES[scene]()));
            await page.eval(`${FD}.fonts.ready.then(() => 1)`);
            spillLoads++;
            if (f === 1 || top !== "none") {
                // 场景要真带着那几行：九张卡各一行“上次 → 现在”（再测一次的卡没有），再测一次的卡可信度行是琥珀的；
                // 页顶的提示行数也要对（带宽提示 1 行、工程里存的上次结果 1 行）
                const prev = await page.eval(`${qa(".rp .rc .rc__prev")}.length`);
                const amber = await page.eval(`${qa('.rp .rc .rc__conf[data-ok="0"]')}.length`);
                const lines = await page.eval(`${qa(".rp__restored, .rp__bandwidth")}.length`);
                run.eq(
                    [prev, amber, lines],
                    [scene === "retestedWhy" ? 0 : 9, scene === "retestedWhy" ? 9 : 0, { none: 0, both: 2 }[top] ?? 1],
                    `${lang} ${top} ${scene}：九张卡都带${scene === "retestedWhy" ? "再测一次" : "上次与现在"}，页顶提示 ${{ none: 0, both: 2 }[top] ?? 1} 行`,
                );
            }
            for (const s of await cardSpill()) spills.push(`${lang} ${top} ×${f} ${scene}：${s}`);
            // 0.5 档放得很小，连原来的排法也把中文的词折成两行，所以词整行的核对从 0.65 档起
            if (lang === "zh") for (const s of await zhWraps(f >= 0.65)) wraps.push(`${top} ×${f} ${scene}：${s}`);
            // 页顶没有提示行的场景，默认档放得下，不靠整页滚动（有提示行或别的档位时，放不下就滚，不裁）
            if (top === "none" && f === 1) {
                const over = await page.eval(
                    `(() => { const r = ${q(".rp")}; return r.scrollHeight - r.clientHeight; })()`,
                );
                if (over > 1) scrolls.push(`${lang} ${scene}：整页要滚 ${over}px`);
            }
        }
    }
    run.eq(
        spills,
        [],
        `结果卡的内容都在卡的内缘里（${spillLoads} 次装载，每张卡的下沿与右沿，容差 ${SPILL_TOLERANCE_PX}px）`,
    );
    run.eq(wraps, [], "中文“上次 → 现在”里“现在”不拆开，状态词整个在一行");
    run.eq(scrolls, [], "页顶没有提示行、默认缩放：结果卡放得下，不需要整页滚动");
} finally {
    await browser.close();
    server.close();
}
run.finish();

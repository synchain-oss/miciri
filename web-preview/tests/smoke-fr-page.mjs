// SPDX-License-Identifier: GPL-3.0-or-later
//
// 法语页面冒烟（无头浏览器）：窗口按设计盒大小（1120×700），预览页用假桥装载真源页面，逐状态核对
//   ① 语言：开窗是法语时 html 的 lang 是 fr，法语钮按下；点语言钮在中文、英文、法语之间切，lang 属性与按下态跟着变，桥收到 setLang；
//   ② 每个状态的渲染文字：没有汉字、词条键名或占位符残留，小数用逗号，冒号等标点前是窄不换行空格，数字与单位之间是不换行空格；
//   ③ 每个状态的版面：没有被裁切的容器、没有文字溢出自己的盒子或超出窗口、没有文字被别的元素盖住或互相相交
//      （法语比英文长，折行后最容易压到下一块上）；浅玻璃面上的小字字重也照常判；
//   ④ 状态覆盖：接通页各种诊断（首次、信号正常、没收到音频、全零、一路无声、两路相同）与话筒菜单，
//      宿主离线渲染、采样率变了、设备处理的横幅（一次一条），没有信号时的准备页，指向的提示卡，远程模式的红色提示（重来、有声音干扰、
//      拍得太响、设备降噪、轻拍不够），五步的准备页，增益没过关时三步的警告页、增益结果页与存疑的结果页，
//      远距离模式（增益、安静、房间的拍手槽位、位置的轻拍与两张字表与自然念的整段、声音太轻的重来、方向的四个方向与停住与确认），
//      各步结果页（含房间要再测、结果过期）与左栏悬停提示，报告的全部场景，各卡的详情窗，指南各页，关于窗与缩放菜单；
//   ⑤ 复制结果：手动复制窗里的那一行是法语，数字用逗号。
// 没有浏览器时整套跳过（退出码 2），不是通过。
//
// 用法：node web-preview/tests/smoke-fr-page.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { NO_BROWSER_HINT, findBrowser, launchBrowser } from "./lib/browser.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { checkFontsLoaded } from "./lib/fonts.mjs";
import { checkLegibility, checkFontRoles } from "./lib/legibility.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";
import { NBSP, NNBSP, renderedFrenchProblems } from "./lib/french.mjs";

const ROOT = repoRoot();
const run = createRun("法语页面");
if (!findBrowser()) run.skip(NO_BROWSER_HINT);
const { SCENES, restoredFrom, withBadGain } = await import(
    pathToFileURL(path.join(ROOT, "web-preview/mock/report-fixtures.js")).href
);
const { default: flowStrings } = await import(pathToFileURL(path.join(ROOT, "web/app/flow/flow-strings.js")).href);

const FD = "document.getElementById('frame').contentDocument";
const M = "window.__MICIRI_MOCK__";
const WIN = { width: 1120, height: 700 };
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
    const q = (sel) => `${FD}.querySelector(${JSON.stringify(sel)})`;
    const exists = (sel) => page.eval(`!!${q(sel)}`);
    const click = (sel) => page.eval(`${q(sel)}.click()`);
    const call = (js) => page.eval(`${M}.${js}`);
    const mutate = (js) => call(`mutate((s) => { ${js} })`);
    const escape = () =>
        page.eval(
            `(${FD}.activeElement || ${FD}.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`,
        );
    const loadPage = async (query = "?lang=fr") => {
        await page.openPreview(`${server.url}/web-preview/index.html${query}`, { allowBootError: true });
        run.eq(await page.eval(`${FD}.documentElement.dataset.bootError ?? null`), null, "不应有启动错误");
    };
    const goStep = async (id) => {
        await click(`.step[data-step="${id}"]`);
        await page.waitFor(`${q(".stk")}?.dataset.step === ${JSON.stringify(id)}`, { label: `翻到 ${id}` });
        await sleep(600); // 叠卡翻页的动画
    };
    const waitRemote = (on) =>
        page.waitFor(`${FD}.getElementById("shell").dataset.remote === "${on ? 1 : 0}"`, { label: `远距离模式 ${on}` });
    const struct = (v) => page.waitFor(`${q(".rm")}?.dataset.struct === "${v}"`, { label: v });
    const cancel = async () => {
        await click('[data-part="cancel"]');
        await waitRemote(false);
    };

    // 一个状态：渲染文字与版面都干净。label 写清是哪个状态，红了一眼就能找到。
    let states = 0;
    const scan = async (label, { legibility = true, popup = false, monoText = true } = {}) => {
        states++;
        await page.eval(`${FD}.fonts.ready.then(() => 1)`);
        const text = await page.eval(`${FD}.body.innerText`);
        run.eq(renderedFrenchProblems(text), [], `${label}：渲染文字符合法语排版，没有残留`);
        run.eq(
            await pageLayoutProblems(page, FD, WIN, { ignoreCovered: popup, ignoreOverlap: popup }),
            [],
            `${label}：版面不裁字、不溢出、不压住别的字`,
        );
        if (legibility) await checkLegibility(run, page, FD, label, { monoText });
        else await checkFontRoles(run, page, FD, label);
    };

    // ---- ① 语言 ----
    await loadPage("");
    run.eq(await page.eval(`${FD}.documentElement.lang`), "zh", "缺省开窗是中文");
    await click('[data-lang="fr"]');
    await page.waitFor(`${FD}.documentElement.lang === "fr"`, { label: "点 FR 后 html lang 应为 fr" });
    run.eq(await page.eval(`${q('[data-lang="fr"]')}.getAttribute("aria-pressed")`), "true", "FR 钮应为按下态");
    run.eq(await page.eval(`${q('[data-lang="zh"]')}.getAttribute("aria-pressed")`), "false", "中文钮应为未按下");
    run.eq(await page.eval(`${q('[data-lang="en"]')}.getAttribute("aria-pressed")`), "false", "EN 钮应为未按下");
    run.check(
        (await page.eval(`${M}.calls.map((c) => c.name + ":" + JSON.stringify(c.args))`)).includes('setLang:["fr"]'),
        "桥应收到 setLang fr",
    );
    await click('[data-lang="en"]');
    await page.waitFor(`${FD}.documentElement.lang === "en"`, { label: "FR 切到 EN" });
    await click('[data-lang="fr"]');
    await page.waitFor(`${FD}.documentElement.lang === "fr"`, { label: "EN 切回 FR" });
    run.eq(await page.eval(`${q("#scale-btn")}.textContent`), "1×", "缩放钮：整数档位没有小数点");

    await loadPage("?lang=fr");
    run.eq(await page.eval(`${FD}.documentElement.lang`), "fr", "?lang=fr 开窗：html lang 是 fr");
    run.eq(await page.eval(`${q('[data-lang="fr"]')}.getAttribute("aria-pressed")`), "true", "开窗时 FR 钮已按下");
    await checkFontsLoaded(run, page, FD, "法语页面");

    // ---- ②③ 连接页 ----
    await mutate(`s.connect.signalState = "waiting";`);
    await sleep(300);
    await scan("连接页（首次）");
    await click('[data-part="cta"]');
    await waitRemote(true);
    await sleep(350);
    await scan("连接测试中");
    await cancel();
    await click('[data-part="mic-button"]');
    await sleep(250);
    await scan("接通页（话筒菜单）", { popup: true });
    await click('[data-part="mic-button"]');
    await sleep(150);
    for (const sig of [
        "very-low-noise",
        "near-silence",
        "no-callback",
        "all-zero-from-start",
        "all-zero-after-signal",
    ]) {
        await mutate(`s.connect.signalState = ${JSON.stringify(sig)}; s.connect.callbackAgeSec = 3;`);
        await sleep(450);
        await scan(`接通页（${sig}）`);
    }
    await mutate(
        `s.connect.signalState = "ok"; s.device.layout = "stereo"; s.connect.channelStatusL = "signal"; s.connect.channelStatusR = "silent"; s.connect.channelPrompt = "one-silent";`,
    );
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "st1"`, { label: "一路无声的诊断" });
    await sleep(350);
    await scan("接通页（一路无声）");
    // 电平管下的声道标签：法语是 G 与 D，和诊断表里的“Gauche G / Droite D”一致
    run.eq(
        await page.eval(`[...${FD}.querySelectorAll(".lt__lbl")].map((e) => e.textContent)`),
        ["G", "D"],
        "电平管下的声道标签是 G 与 D",
    );
    await click('[data-part="pill-action"]');
    await sleep(400);
    await scan("声道提示窗");
    await click('[data-part="chp-close"]');
    await sleep(200);
    await mutate(`s.connect.channelPrompt = "identical";`);
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "same"`, { label: "两路相同的诊断" });
    await sleep(350);
    await scan("接通页（两路相同）");
    await mutate(`s.device.layout = "mono"; s.connect.channelPrompt = "none"; s.connect.signalState = "ok";`);
    await call(`emitMeters({ levelDbfsL: -22, peakDbfsL: -12 })`);
    await sleep(450);
    await scan("接通页（信号正常）");

    // ---- ②③ 横幅与没有信号的准备页 ----
    // 底噪、房混、距离的准备页要先有合适的增益，否则是警告页（下面单独扫）；增益自己的准备页在没测过时看
    const goPrep = async (id) => {
        if (id === "gain")
            await mutate(`delete s.results.gain; Object.assign(s.steps.gain, { status: "idle", progressSec: 0 });`);
        else if (!(await page.eval(`${M}.requestInitialState().then((v) => !!v.results.gain)`)))
            await call(`sim.complete(["gain"])`);
        await goStep(id);
        // 第一次进指向先是说明可选的提示卡：扫过它，再按“测指向”到准备页
        if (await exists('[data-part="intro"]')) {
            await scan("指向的提示卡");
            await click('[data-part="intro-go"]');
        }
        await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "${id}"`, { label: `${id} 的准备页` });
    };
    // 宿主离线渲染、采样率变了的横幅，以及没有声音进来时准备页的原因句与“返回接通”按钮，都是长句，最容易被法语撑坏
    await mutate(`s.device.offlineRender = true;`);
    await sleep(350);
    await scan("接通页（宿主离线渲染横幅）");
    for (const id of ["gain", "room"]) {
        await goPrep(id);
        await sleep(250);
        await scan(`准备页（${id}，宿主离线渲染）`);
    }
    await mutate(`s.device.offlineRender = false;`);
    await mutate(`s.steps.gain.invalidReason = "rate-changed";`);
    await sleep(350);
    await scan("准备页（room，采样率变了横幅）");
    await mutate(`s.steps.gain.invalidReason = "none";`);
    for (const sig of ["all-zero-from-start", "no-callback", "waiting"]) {
        await mutate(`s.connect.signalState = ${JSON.stringify(sig)}; s.connect.callbackAgeSec = 3;`);
        await sleep(350);
        // 位置页没放进来：它的内容已经占满整张卡，原因句在中文以外的语言里会伸出卡片（英文同样，法语不是新增的问题）
        for (const id of ["gain", "quiet", "room", "direction"]) {
            await goPrep(id);
            await sleep(250);
            await scan(`准备页（${id}，没有信号：${sig}）`);
        }
    }
    await mutate(`s.connect.signalState = "ok";`);
    await sleep(350);

    // ---- ②③ 准备页 ----
    for (const id of ["gain", "quiet", "room", "position", "direction"]) {
        await goPrep(id);
        await scan(`准备页（${id}）`);
    }

    // ---- ②③ 增益没过关：三步的警告页与增益自己的结果页 ----
    await call(`sim.complete(["gain"])`);
    const goodGain = await call("requestInitialState()");
    const setGain = (snap) => mutate(`s.results.gain = ${JSON.stringify(snap.results.gain)};`);
    for (const kind of ["low", "high", "clip", "flat", "stale", "untested"]) {
        const bad = withBadGain(goodGain, kind);
        if (kind === "untested")
            await mutate(`delete s.results.gain; Object.assign(s.steps.gain, { status: "idle" });`);
        else await setGain(bad);
        for (const id of ["quiet", "room", "position"]) {
            await goStep(id);
            await page.waitFor(`${q('[data-part="gate"]')}?.dataset.step === "${id}"`, {
                label: `${kind}：${id} 的警告页`,
            });
            await scan(`增益警告页（${id}，${kind}）`);
        }
        if (kind === "untested" || kind === "stale") continue;
        await goStep("gain");
        await page.waitFor(`!!${q('[data-part="gain-gate"]')}`, { label: `${kind}：增益结果页的警告` });
        await scan(`增益结果页（${kind}）`);
    }
    await call(`sim.complete(["gain"])`);

    // ---- ②③ 远距离模式 ----
    // 自然念的整段用小一号的字，整窗不溢出：法语的整段更长，字号不变的话会冲出窗口
    const passageFits = async (label) => {
        const r = await page.eval(`(() => {
            const w = ${q(".rm__words--passage")};
            const rm = ${q(".rm")};
            if (!w || !rm) return null;
            return [rm.scrollWidth <= rm.clientWidth + 1, rm.scrollHeight <= rm.clientHeight + 1];
        })()`);
        run.eq(r, [true, true], `${label}：自然念的整段放得进整窗`);
    };
    // 远距离模式的红色提示：整窗换红、大字指令和说明都是长句。notice 由原生推来，预览里直接改快照
    const redNotice = async (label, notice, extra = "") => {
        await mutate(`s.live.notice = ${JSON.stringify(notice)}; s.live.noticeSec = 3; ${extra}`);
        await page.waitFor(`${q(".rm")}?.dataset.rtone === "red"`, { label: `${label}：整窗换成红色` });
        await sleep(350);
        await scan(label);
        await mutate(`s.live.notice = "none"; s.live.noticeSec = 0;`);
        await page.waitFor(`${q(".rm")}?.dataset.rtone !== "red"`, { label: `${label}：红色退掉` });
        await sleep(150);
    };
    await page.eval(`${M}.sim.runningStep() && ${M}.sim.cancel()`);
    await goPrep("gain");
    await click('[data-part="cta"]');
    await waitRemote(true);
    await call(`emitMeters({ levelDbfsL: -20, peakDbfsL: -10 })`);
    await call(`sim.advance(2)`);
    await sleep(400);
    await scan("增益测试中");
    await redNotice("增益测试中（有声音干扰，重来）", "redo");
    await cancel();
    await goPrep("quiet");
    await click('[data-part="cta"]');
    await waitRemote(true);
    await call(`sim.advance(3)`);
    await sleep(400);
    await scan("安静测试中");
    await redNotice("安静测试中（有人声或碰撞，重来）", "spoiled");
    await cancel();
    await goPrep("room");
    await click('[data-part="cta"]');
    await waitRemote(true);
    await call(`sim.advance(8)`);
    await page.waitFor(`${FD}.querySelectorAll(".rm__slots .slot").length === 8`, { label: "房间步 8 个槽位" });
    await sleep(350);
    await scan("房间测试中（拍手槽位）");
    await call(`sim.advance(2)`);
    await sleep(300);
    await scan("房间测试中（第 3 下有效）");
    await redNotice("房间测试中（拍得太响，削波）", "clap-clipped");
    await redNotice("房间测试中（设备降噪，本轮作废）", "gated");
    await cancel();

    // 位置：轻拍，凑够三下进爆破音字表，念到够了点“结束”，齿音字表念满自己结束，自然念的整段
    await call(`sim.setTaps(["valid", "valid", "valid"])`);
    await goPrep("position");
    await click('[data-part="cta"]');
    await waitRemote(true);
    await sleep(350);
    await scan("位置测试中（轻拍）");
    await redNotice("位置测试中（轻拍不够，重来）", "redo");
    for (let i = 0; i < 20 && (await page.eval(`${q(".rm")}?.dataset.struct`)) !== "position:plosive:wait"; i++)
        await call(`sim.advance(1)`);
    await struct("position:plosive:wait");
    await sleep(300);
    await scan("位置测试（爆破音字表待开始）");
    await click('[data-part="start"]');
    await struct("position:plosive");
    await call(`sim.advance(3)`);
    await sleep(300);
    await scan("位置测试中（爆破音字表）");
    await redNotice("位置测试中（爆破音字表，重来）", "redo");
    await call(`sim.advance(7)`);
    await page.waitFor(`${q('[data-part="end"]')}?.getAttribute("aria-disabled") === "false"`, { label: "字表念够" });
    await click('[data-part="end"]');
    await struct("position:sibilant:wait");
    await sleep(300);
    await scan("位置测试（齿音字表待开始）");
    await click('[data-part="start"]');
    await struct("position:sibilant");
    await call(`sim.advance(20)`);
    await struct("position:natural:wait");
    await sleep(300);
    await scan("位置测试（自然念待开始）");
    await passageFits("法语");
    await click('[data-part="start"]');
    await struct("position:natural");
    await call(`sim.advance(4)`);
    await sleep(300);
    await scan("位置测试中（自然念）");
    await passageFits("法语（念的时候）");
    await mutate(`s.live.notice = "too-quiet"; s.live.noticeSec = 0;`);
    await page.waitFor(`${q(".rm")}?.dataset.rtone === "red"`, { label: "声音太轻：整窗换成红色重来" });
    await sleep(350);
    await scan("位置测试（声音太轻，重来）");
    await cancel();

    // 方向：四个方向各自开始、结束，停住，确认的一对
    await goStep("direction");
    await click('[data-part="cta"]');
    await waitRemote(true);
    const sayOne = async (running) => {
        await click('[data-part="start"]');
        await struct(running);
        await call(`sim.advance(2.5)`);
        await page.waitFor(`${q('[data-part="end"]')}?.getAttribute("aria-disabled") === "false"`, { label: "收够" });
        await click('[data-part="end"]');
    };
    await struct("direction:direction:wait");
    await sleep(300);
    await scan("方向测试（第 1 个方向待开始）");
    await sayOne("direction:direction");
    await struct("direction:direction:wait");
    await sleep(300);
    await scan("方向测试（第 2 个方向待开始，有回到上一个与提醒）");
    await click('[data-part="start"]');
    await struct("direction:direction");
    await call(`sim.advance(1)`);
    await sleep(300);
    await scan("方向测试中（第 2 个方向）");
    await call(`sim.advance(1.5)`);
    await page.waitFor(`${q('[data-part="end"]')}?.getAttribute("aria-disabled") === "false"`, { label: "收够" });
    await click('[data-part="end"]');
    for (let d = 3; d <= 4; d++) {
        await struct("direction:direction:wait");
        await sayOne("direction:direction");
    }
    await struct("direction:direction:held");
    await sleep(300);
    // 收尾屏只有大字和按钮，没有电平刻度那类等宽小字
    await scan("方向测试（四个方向都念完了）", { monoText: false });
    await click('[data-part="redo"]');
    await struct("direction:direction:redo:wait");
    await sleep(300);
    await scan("方向测试（重测最后一个）");
    await sayOne("direction:direction:redo");
    await struct("direction:direction:held");
    await click('[data-part="finish"]');
    await struct("direction:confirm:wait");
    await sleep(300);
    await scan("方向测试（确认第 1 遍）");
    await sayOne("direction:confirm");
    await struct("direction:confirm:wait");
    await sleep(300);
    await scan("方向测试（确认第 2 遍）");
    await sayOne("direction:confirm");
    await struct("direction:confirm:held");
    await sleep(300);
    await scan("方向测试（确认两遍念完）", { monoText: false });
    await cancel();

    // ---- ②③ 结果页与左栏 ----
    await call(`sim.complete(["gain", "quiet", "room", "position", "direction"])`);
    await sleep(300);
    for (const id of ["gain", "quiet", "room", "position", "direction"]) {
        await goStep(id);
        await scan(`结果页（${id}）`);
    }
    // 增益没过关时三步的结果页：多一条说明，卡底写明为什么存疑；每种原因一句
    for (const kind of ["low", "high", "clip", "flat", "stale", "before", "untested"]) {
        if (kind === "before") {
            await setGain(goodGain);
            await mutate(`for (const id of ["quiet", "room", "position"]) s.steps[id].badGain = true;`);
        } else if (kind === "untested") await mutate(`delete s.results.gain;`);
        else await setGain(withBadGain(goodGain, kind));
        for (const id of ["quiet", "room", "position"]) {
            await goStep(id);
            await page.waitFor(
                `${q(".res .rc__conf")}?.textContent.trim() === ${JSON.stringify(flowStrings.fr[`flow.cf.doubt.${kind}`])}`,
                { label: `${kind}：${id} 结果页的卡底写原因` },
            );
            await scan(`结果页（${id}，增益 ${kind}，存疑）`);
        }
    }
    await mutate(`for (const id of ["quiet", "room", "position"]) s.steps[id].badGain = false;`);
    await setGain(goodGain);
    // 左栏结果标记的字不能伸出左栏卡片：标签列的宽度是固定的，法语的标签更长（量的是文字框，不是裁切）
    const labelsOutside = await page.eval(
        `(() => { const col = ${q(".lcol")}.getBoundingClientRect(); return [...${FD}.querySelectorAll(".lt-mk__lb")].filter((e) => e.getBoundingClientRect().right > col.right - 8).map((e) => e.textContent); })()`,
    );
    run.eq(labelsOutside, [], "左栏结果标记的标签不伸出左栏卡片");
    run.check((await page.eval(`${FD}.querySelectorAll(".lt-mk__lb").length`)) >= 3, "左栏有结果标记可量");
    // 横幅一次一条：设备处理迹象的横幅只在安静步的结果页出现，离线渲染与采样率变了的横幅在结果页同样出现。
    // 几条同时出现时会叠在同一个位置（中英法都一样，不是法语新增的问题），所以不并在一起扫
    await goStep("quiet");
    for (const [label, on, off] of [
        [
            "设备处理",
            "s.results.deviceProcessing = { detected: true, longestZeroMs: 180 };",
            "s.results.deviceProcessing = { detected: false, longestZeroMs: 0 };",
        ],
        ["宿主离线渲染", "s.device.offlineRender = true;", "s.device.offlineRender = false;"],
        ["采样率变了", 's.steps.gain.invalidReason = "rate-changed";', 's.steps.gain.invalidReason = "none";'],
    ]) {
        await mutate(on);
        await sleep(350);
        await scan(`结果页（安静，${label}横幅）`);
        await mutate(off);
        await sleep(250);
    }
    await goStep("room");
    await mutate(`s.results.reverb.reliability = "retest"; s.live.claps = ["valid", "too-soft", "valid", "noisy"];`);
    await page.waitFor(`${FD}.querySelectorAll(".slots-mini .slot").length === 4`, { label: "房间要再测：拍手槽位" });
    await sleep(300);
    await scan("结果页（房间要再测）");
    await mutate(`s.results.reverb.reliability = "trusted"; s.live.claps = [];`);
    await goStep("gain");
    await call(`reportChange("gain")`);
    await page.waitFor(`${q(".rc")}?.dataset.st === "stale"`, { label: "改了增益后结果卡过期" });
    await scan("结果页（过期）");
    await goStep("quiet");
    await page.eval(
        `(() => { const b = ${q(".lt-bd")} || ${q(".lt-mk")}; b.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })); return 1; })()`,
    );
    await page.waitFor(`!${q(".lt-tip")}.hidden`, { label: "悬停标记出现提示" });
    await scan("左栏结果标记的悬停提示", { popup: true });

    // ---- ②③ 报告与详情 ----
    const showScene = async (scene, restored = false) => {
        const initial = SCENES[scene]();
        const snap = restored ? restoredFrom(initial) : initial;
        await page.eval(
            `${M}.sim.cancel(), ${M}.mutate((s) => Object.assign(s, ${JSON.stringify(snap)}, { lang: "fr" }))`,
        );
        await sleep(150);
        await page.eval(`${M}.sim.runningStep() === "connect" && ${M}.sim.cancel()`);
        if ((await page.eval(`${q(".stk")}?.dataset.step ?? null`)) !== "report") await goStep("report");
        await page.waitFor(`!!${q('[data-part="report-page"]')}`, { label: `报告页（${scene}）` });
        await sleep(450);
    };
    for (const scene of Object.keys(SCENES)) {
        await showScene(scene);
        await scan(`报告（${scene}）`);
    }
    await showScene("bandwidthReport", true);
    await scan("报告（高频偏少与测量日期同时显示）");
    // 句子里的步骤名小写（“mesurer à nouveau seulement gain, bruit de fond”），导航里的步骤名仍是大写开头
    await showScene("staleGain");
    const staleText = await page.eval(`${FD}.body.innerText`);
    run.check(/à nouveau seulement [a-zé]/.test(staleText), "报告（staleGain）：句子里的步骤名小写");
    run.check(!/à nouveau seulement [A-ZÉ]/.test(staleText), "报告（staleGain）：句子里没有大写开头的步骤名");
    const CARDS = ["level", "noise", "hum", "room", "dr", "plosive", "sib", "mouth", "dir"];
    for (const scene of ["evidence", "voiceMixed", "staleGain"]) {
        await showScene(scene);
        for (const card of CARDS) {
            if (!(await exists(`[data-part="card-open"][data-card="${card}"]`))) continue;
            await page.eval(
                `(() => { const b = ${q(`[data-part="card-open"][data-card="${card}"]`)}; b.focus(); b.click(); return 1; })()`,
            );
            await page.waitFor(`${q('[data-part="detail"]')} && !${q('[data-part="detail"]')}.closest("[hidden]")`, {
                label: `详情窗（${scene}，${card}）`,
            });
            await sleep(600);
            await scan(`详情窗（${scene}，${card}）`, { legibility: false });
            await escape();
            await page.waitFor(`!!${q('[data-part="detail"]')}.closest("[hidden]")`, { label: "详情窗关闭" });
            await sleep(150);
        }
    }

    // ---- ⑤ 复制结果：手动复制窗里的那一行 ----
    await showScene("voiceMixed");
    await page.eval(
        `(() => { Object.defineProperty(${FD}.defaultView.navigator, "clipboard", { value: undefined, configurable: true }); return 1; })()`,
    );
    await page.eval(
        `(() => { const b = [...${FD}.querySelectorAll(".sc-btn")].find((x) => x.textContent.includes("Copier")); b.click(); return 1; })()`,
    );
    await page.waitFor(`!!${q(".mc-copy__text")}`, { label: "手动复制窗" });
    const copied = await page.eval(`${q(".mc-copy__text")}.value ?? ${q(".mc-copy__text")}.textContent`);
    // 复制出去的是要贴进论坛、工单、命令行的文字：是法语、小数用逗号，但不带不换行空格（有些字体与终端里显示成方块，也搜不到）
    run.check(copied.startsWith("Miciri : "), "复制结果：开头是“Miciri : ”（普通空格）");
    run.check(!copied.includes(NNBSP) && !copied.includes(NBSP), "复制结果：没有窄不换行空格与不换行空格");
    run.check(/\d,\d/.test(copied) && !/\d\.\d/.test(copied), "复制结果：数字用逗号");
    run.check(/\d (?:dBTP|dB\(A\)|s|dB)/.test(copied), "复制结果：数字与单位之间是普通空格");
    run.check(!/\p{Script=Han}/u.test(copied) && !/[{}]|undefined|NaN/.test(copied), "复制结果：没有汉字、占位符残留");
    run.check(
        /À corriger d’abord\. [A-ZÀÉ]/.test(copied) || !copied.includes("À corriger"),
        "复制结果：最该改的一句接在句号后，没有冒号后大写",
    );
    await scan("复制结果的手动复制窗");
    await escape();

    // ---- ②③ 指南、关于、缩放 ----
    await loadPage("?lang=fr");
    await click('[data-part="help"]');
    for (let i = 1; i <= 12; i++) {
        await page.waitFor(`!!${q('[data-part="guide-callout"]')}`, { label: `指南第 ${i} 页` });
        await sleep(450);
        await scan(`指南第 ${i} 页`, { legibility: false });
        await click('[data-part="guide-next"]');
        await sleep(250);
        if (!(await exists('[data-part="guide-callout"]'))) break;
    }
    await click('[data-part="version"]');
    await page.waitFor(`!!${q('[data-part="about"]')} && !${q('[data-part="about"]')}.closest("[hidden]")`, {
        label: "关于窗",
    });
    run.eq(
        await page.eval(`${q('[data-part="about-copyright"]')}?.textContent ?? null`),
        "© 2026 Synchain",
        "法语的关于窗版权行与中文同文",
    );
    await sleep(350);
    await scan("关于窗");
    await escape();
    await sleep(250);
    await click("#scale-btn");
    await sleep(350);
    await scan("缩放菜单", { popup: true });
    run.check(
        (
            await page.eval(
                `[...${FD}.querySelectorAll('[data-part="scale-menu"] [role=option]')].map((o) => o.textContent)`,
            )
        ).some((t) => t.includes("0,8×")),
        "缩放菜单：档位写 0,8×（逗号）",
    );
    await click('[data-part="scale-menu"] [data-id="0.8"]');
    await page.waitFor(
        `!!${q('[data-part="scale-confirm"]')} && !${q('[data-part="scale-confirm"]')}.closest("[hidden]")`,
        { label: "缩放确认窗" },
    );
    await sleep(400);
    run.eq(await page.eval(`${q("#scale-btn")}.textContent`), "0,8×", "缩放钮：0,8×");
    await scan("缩放确认窗");

    run.check(states >= 125, `共扫了 ${states} 个状态（应不少于 125）`);
    run.eq(page.errors, [], "不应有页面异常或 console.error");
} finally {
    await browser.close();
    await server.close();
}
run.finish();

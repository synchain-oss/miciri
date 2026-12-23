// SPDX-License-Identifier: GPL-3.0-or-later
//
// 增益警告页冒烟（无头浏览器）：增益没过关（没测过、过期、过低、过高、削波）时，底噪、房混、距离三步的“开始”先过一页警告。
//   ① 警告页：三步都换成它，标题按原因分三种，正文相同；没有开始按钮，不调 startStep；连接、指向、增益不受影响；偏低、偏高不锁；
//      两个按钮一样大、颜色不同；没测过、过期是琥珀，其余是红，两种都醒目、对比度够；步骤条上三步各有小锁，读屏名称也说；
//      中英法文都放得下；中文正文不把步骤名拆成两行；
//   ② “去调增益”：过低、过高、削波去增益的结果页，没测过、过期去增益的准备页；
//   ③ “仍要继续”：停在这一步的准备页、不直接开始，三步一起解锁，小锁消失；重测增益、报告“我调了增益”之后重新锁上；
//   ④ 关窗重开还记得；换一个插件实例不记得；旧的原生端不带 gainAck 时在本窗口内照样记得；
//   ⑤ 增益结果页：没过关时显示同样的警告和两个按钮，“要调多少”照旧在，最后一条建议不贴着按钮，“仍要继续”记下之后去下一步；
//   ⑥ 测过的结果照常能看：结论词和读数不变，卡变灰，卡底写“存疑：”加原因，说明条按原因分红和琥珀；别的卡不标；
//      结果页上点“重新测试”先到警告页；没有声音时照旧不能开始；
//   ⑦ 报告：卡上只写“存疑”，顶部只有一条红色说明、写明哪些结果存疑；复制的文字也写；从报告发起的重测先到警告页，
//      “去调增益”把增益排到前面，队列一步不丢，增益做完仍不合格就再显示警告；增益调好之后，之前测的结果仍写存疑，重测完才去掉。
// 没有浏览器时整套跳过（退出码 2），不是通过。
//
// 用法：node web-preview/tests/smoke-gain-gate-page.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { NO_BROWSER_HINT, findBrowser, launchBrowser } from "./lib/browser.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { checkFontRoles, checkLegibility } from "./lib/legibility.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";
import { DESIGN } from "../../web/shared/design-box.js";

const ROOT = repoRoot();
const run = createRun("增益警告页（页面）");
if (!findBrowser()) run.skip(NO_BROWSER_HINT);
const { default: S } = await import(pathToFileURL(path.join(ROOT, "web/app/flow/flow-strings.js")).href);

const FD = "document.getElementById('frame').contentDocument";
const M = "window.__MICIRI_MOCK__";
const LOCKED = ["quiet", "room", "position"];
const FIX = '[data-part="gate-fix"]';
const GO = '[data-part="gate-go"]';
const START = '[data-part="prep"] [data-part="cta"]';
const TITLE = {
    untested: "flow.gate.t.untested",
    stale: "flow.gate.t.stale",
    low: "flow.gate.t",
    high: "flow.gate.t",
    clip: "flow.gate.t",
};
// 警告的颜色：没测过、过期是琥珀，测出来不合格是红
const TONE = { untested: "amber", stale: "amber", low: "red", high: "red", clip: "red" };
const win = { width: DESIGN.shell.w, height: DESIGN.shell.h };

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
    // 不放翻页动画：量版面时卡片已经停在原位
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const q = (sel) => `${FD}.querySelector(${JSON.stringify(sel)})`;
    const exists = (sel) => page.eval(`!!${q(sel)}`);
    const text = (sel) => page.eval(`${q(sel)}?.textContent ?? null`);
    const click = (sel) => page.eval(`${q(sel)}.click()`);
    const call = (js) => page.eval(`${M}.${js}`);
    const nav = () => call("currentNav()");
    const started = () => page.eval(`${M}.calls.filter((c) => c.name === "startStep").map((c) => c.args[0])`);
    // 主区现在是哪一步的哪种页
    const at = () =>
        page.eval(
            `(() => { const p = ${q('.panel[data-part], [data-part="report-page"]')}; return p ? [p.dataset.part, p.dataset.step ?? null] : null; })()`,
        );
    const waitAt = (part, step, label) =>
        page.waitFor(
            `(() => { const p = ${q('.panel[data-part], [data-part="report-page"]')}; return p?.dataset.part === "${part}" && (p.dataset.step ?? null) === ${JSON.stringify(step)}; })()`,
            { label },
        );
    const goStep = async (id) => {
        await click(`.step[data-step="${id}"]`);
        await page.waitFor(`${q(".stk")}?.dataset.step === ${JSON.stringify(id)}`, { label: `翻到 ${id}` });
    };
    const open = (scene, extra = "") => page.openPreview(`${server.url}/web-preview/index.html?scene=${scene}${extra}`);
    const reopen = async (label) => {
        await page.eval(`(${FD}.documentElement.dataset.closed = "1", true)`);
        await call(`closeEditor()`);
        await page.eval(`(document.getElementById("frame").contentWindow.location.reload(), true)`);
        await page.waitFor(
            `(() => { const d = ${FD}?.documentElement; return !!d && d.dataset.closed !== "1" && d.dataset.ready === "1"; })()`,
            { label },
        );
    };
    const locks = () => page.eval(`[...${FD}.querySelectorAll('.step[data-locked="1"]')].map((b) => b.dataset.step)`);
    // 测试跑到做完，停在这一步的结果页
    const runStep = async (id, label) => {
        await page.waitFor(`${M}.sim.runningStep() === "${id}"`, { label: `${label}：${id} 在跑` });
        for (let i = 0; i < 60 && (await call("sim.runningStep()")); i++) {
            if (await exists('.rm [data-part="start"]')) await click('.rm [data-part="start"]');
            await call("sim.advance(4)");
        }
        await waitAt("result", id, `${label}：${id} 做完停在结果页`);
    };
    // 文字和它身后画面的对比度。底是几层半透明叠出来的，从计算样式算不出，所以截图取这块里最多的颜色当底色
    const contrast = async (sel) => {
        const at = await page.eval(`(() => {
            const f = document.getElementById("frame").getBoundingClientRect();
            const e = ${q(sel)};
            const r = e.getBoundingClientRect();
            return { x: f.x + r.x + 4, y: f.y + r.y + 4, width: r.width - 8, height: r.height - 8, color: getComputedStyle(e).color };
        })()`);
        const { color, ...clip } = at;
        const shot = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
        return page.eval(`(async () => {
            const img = new Image();
            img.src = "data:image/png;base64,${shot.data}";
            await img.decode();
            const c = document.createElement("canvas");
            c.width = img.width; c.height = img.height;
            const g = c.getContext("2d");
            g.drawImage(img, 0, 0);
            const px = g.getImageData(0, 0, c.width, c.height).data;
            const count = new Map();
            for (let i = 0; i < px.length; i += 4) {
                const k = [px[i] >> 2, px[i + 1] >> 2, px[i + 2] >> 2].join();
                count.set(k, (count.get(k) || 0) + 1);
            }
            const bg = [...count].sort((a, b) => b[1] - a[1])[0][0].split(",").map((v) => v * 4 + 2);
            g.clearRect(0, 0, 1, 1); g.fillStyle = ${JSON.stringify(color)}; g.fillRect(0, 0, 1, 1);
            const fg = [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
            const lum = (v) => v.map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
                .reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
            const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
            return (a + 0.05) / (b + 0.05);
        })()`);
    };
    // 一块的左边框和它外面 6 px 处的画面：两处颜色的对比度，看得出框就大于 1
    const edgeContrast = async (sel) => {
        const clip = await page.eval(`(() => {
            const f = document.getElementById("frame").getBoundingClientRect();
            const r = ${q(sel)}.getBoundingClientRect();
            return { x: Math.round(f.x + r.x) - 6, y: Math.round(f.y + r.y + r.height / 2), width: 12, height: 1 };
        })()`);
        const shot = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
        return page.eval(`(async () => {
            const img = new Image();
            img.src = "data:image/png;base64,${shot.data}";
            await img.decode();
            const c = document.createElement("canvas");
            c.width = img.width; c.height = img.height;
            const g = c.getContext("2d");
            g.drawImage(img, 0, 0);
            const lum = (x) => [...g.getImageData(x, 0, 1, 1).data].slice(0, 3).map((v) => v / 255)
                .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
                .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
            const [a, b] = [lum(7), lum(0)].sort((x, y) => y - x);
            return (a + 0.05) / (b + 0.05);
        })()`);
    };
    // 一段文字里被拆成两行的步骤名（底噪、房混、距离）：逐字量位置，词里前后两个字不在同一行就记下来
    const splitNames = (sel) =>
        page.eval(`(() => {
            const d = ${FD};
            const walk = d.createTreeWalker(${q(sel)}, NodeFilter.SHOW_TEXT);
            const chars = [];
            for (let n = walk.nextNode(); n; n = walk.nextNode())
                for (let i = 0; i < n.data.length; i++) {
                    const r = d.createRange();
                    r.setStart(n, i);
                    r.setEnd(n, i + 1);
                    chars.push([n.data[i], r.getBoundingClientRect().top]);
                }
            const names = ${JSON.stringify(["quiet", "room", "pos"].map((k) => S.zh[`flow.step.${k}`]))};
            const full = chars.map((c) => c[0]).join("");
            const seen = names.filter((w) => full.includes(w));
            const split = names.filter((w) => {
                for (let i = full.indexOf(w); i >= 0; i = full.indexOf(w, i + 1))
                    if (Math.abs(chars[i][1] - chars[i + w.length - 1][1]) > 2) return true;
                return false;
            });
            return { seen, split };
        })()`);
    const doubtWords = () =>
        page.eval(
            `["noise", "room", "dr"].map((k) => ${FD}.querySelector('.rp .rc[data-card="' + k + '"] .rc__word')?.textContent.trim())`,
        );

    // ---- ① 警告页 ----
    for (const lang of ["zh", "en", "fr"]) {
        const s = S[lang];
        for (const [scene, reason] of [
            ["gateUntested", "untested"],
            ["gateStale", "stale"],
            ["gateLow", "low"],
            ["gateHigh", "high"],
            ["gateClip", "clip"],
            ["gateFlat", "clip"],
        ]) {
            await open(scene, `&lang=${lang}`);
            for (const id of LOCKED) {
                await goStep(id);
                const label = `${lang} ${scene} ${id}`;
                run.eq(await at(), ["gate", id], `${label}：准备页换成警告页`);
                run.eq(
                    [
                        await page.eval(`${q('[data-part="gate"]')}.dataset.reason`),
                        await text(".gate__box .pn__title"),
                        await text(".gate__box .pn__lead"),
                    ],
                    [reason, s[TITLE[reason]], s["flow.gate.body"]],
                    `${label}：标题按原因，正文相同`,
                );
                run.eq(await page.eval(`${q(".gate__box")}.dataset.tone`), TONE[reason], `${label}：警告的颜色按原因`);
                run.eq(
                    [await text(FIX), await text(GO), await exists('[data-part="cta"]')],
                    [s["flow.gate.fix"], s["flow.gate.go"], false],
                    `${label}：两个按钮，没有开始`,
                );
                run.eq(await pageLayoutProblems(page, FD, win), [], `${label}：不溢出、不重叠`);
                if (lang === "zh")
                    run.eq(
                        await splitNames(".gate__box .pn__lead"),
                        { seen: ["底噪", "房混", "距离"], split: [] },
                        `${label}：正文里的步骤名不拆成两行`,
                    );
            }
            run.eq(await locks(), LOCKED, `${lang} ${scene}：步骤条上三步有小锁`);
            run.eq(
                await page.eval(
                    `[...${FD}.querySelectorAll('.step[data-locked="1"]')].every((b) => b.textContent.includes(${JSON.stringify(s["flow.st.locked"])}) && !!b.querySelector(".step__lock svg") && !b.disabled)`,
                ),
                true,
                `${lang} ${scene}：小锁有读屏文字，仍可点`,
            );
            await checkLegibility(run, page, FD, `${lang} ${scene} 警告页`);
        }
        await checkFontRoles(run, page, FD, `${lang} 警告页`);
        run.eq(await started(), [], `${lang}：只是翻页，没有开始任何测量`);
    }
    // 右栏：削波的电平常常落在“良好”里，除了图还要写明削波；快照没有档位边界时不画图，写的是增益卡的结论词，不是“未测试”。
    // 颜色也和增益卡一样：疑似削波是琥珀，没测过、过期是灰
    for (const lang of ["zh", "en", "fr"])
        for (const [scene, bands, word, tone] of [
            ["gateFlat", true, "flow.w.clip.maybe", "amber"],
            ["gateClip", true, "flow.w.clipped", "red"],
            ["gateLow", true, null, null],
            ["gateFlat", false, "flow.w.clip.maybe", "amber"],
            ["gateLow", false, "flow.w.toolow", "red"],
            ["gateHigh", false, "flow.w.over", "red"],
            ["gateStale", false, "flow.cf.stale", "gray"],
            ["gateUntested", false, "flow.w.untested", "gray"],
        ]) {
            await open(scene, `&lang=${lang}`);
            if (!bands) await call(`mutate((s) => { s.bands = null; })`);
            await page.waitFor(`!!${q('[data-part="gate"] .bands')} === ${bands}`, { label: `${scene} 右栏` });
            const pillSel = '[data-part="gate"] .pn__row .sc-pill';
            run.eq(
                [(await text(pillSel)) ?? null, await page.eval(`${q(pillSel)}?.dataset.tone ?? null`)],
                [word && S[lang][word], tone],
                `${lang} ${scene}${bands ? "" : "（没有档位边界）"}：右栏的结论词和颜色`,
            );
            run.eq(await pageLayoutProblems(page, FD, win), [], `${lang} ${scene} 右栏：不溢出、不重叠`);
            if (lang !== "zh" || !word || tone === "gray") continue;
            await goStep("gain");
            run.eq(
                await page.eval(
                    `(() => { const c = ${q('.rc[data-card="level"]')}; return [c.querySelector(".rc__word").textContent, c.dataset.tone]; })()`,
                ),
                [S[lang][word], tone],
                `${scene}：增益卡写同样的词、同样的颜色`,
            );
        }
    // 警告的字和两个按钮：对比度都过 4.5:1
    const readable = async (sels, label) => {
        for (const sel of sels) {
            const ratio = await contrast(sel);
            run.check(ratio >= 4.5, `${label}：${sel} 的对比度 ${ratio.toFixed(2)} ≥ 4.5`);
        }
    };
    // 两个按钮一样大，颜色不同；标题比别的页面的正文大得多。
    // 红、琥珀两种都要够醒目：大小一样，图标（对它的圆底）过 3:1，边框和卡片外面分得开
    const looks = {};
    for (const [scene, tone] of [
        ["gateUntested", "amber"],
        ["gateLow", "red"],
    ]) {
        await open(scene);
        const look = await page.eval(`(() => {
            const [a, b] = [${q(FIX)}, ${q(GO)}].map((e) => [e.getBoundingClientRect(), getComputedStyle(e)]);
            const e = ${q(".gate__box")};
            const box = getComputedStyle(e);
            const { width, height } = e.getBoundingClientRect();
            return {
                same: Math.abs(a[0].width - b[0].width) < 1 && Math.abs(a[0].height - b[0].height) < 1,
                bg: a[1].backgroundImage !== b[1].backgroundImage,
                size: [width, height].map(Math.round),
                title: parseFloat(getComputedStyle(${q(".gate__box .pn__title")}).fontSize),
                border: parseFloat(box.borderTopWidth),
                icon: ${q(".gate__ic svg")}.getBoundingClientRect().width,
                colors: [box.borderTopColor, box.backgroundImage, getComputedStyle(${q(".gate__ic")}).color,
                    getComputedStyle(${q(".gate__box .pn__title")}).color],
            };
        })()`);
        looks[tone] = look;
        run.eq([look.same, look.bg], [true, true], `${tone} 警告页：两个按钮一样大，主按钮颜色不同`);
        run.check(
            look.title >= 24 && look.icon >= 32 && look.border >= 2,
            `${tone} 警告够醒目：${JSON.stringify(look)}`,
        );
        const [icon, edge] = [await contrast(".gate__ic"), await edgeContrast(".gate__box")];
        run.check(icon >= 3, `${tone} 警告的图标：对比度 ${icon.toFixed(2)} ≥ 3`);
        run.check(edge >= 1.4, `${tone} 警告的边框和卡片外面：对比度 ${edge.toFixed(2)} ≥ 1.4`);
        await readable([".gate__box .pn__title", ".gate__box .pn__lead", FIX, GO], `${tone} 警告页`);
    }
    run.eq(looks.amber.size, looks.red.size, "两种颜色的警告一样大");
    run.check(
        looks.amber.colors.every((c, i) => c !== looks.red.colors[i]),
        `边框、底色、图标、标题的颜色都不同：${JSON.stringify([looks.amber.colors, looks.red.colors])}`,
    );
    for (const id of ["connect", "direction", "gain"]) {
        await goStep(id);
        run.check((await at())?.[0] !== "gate", `过低：${id} 不锁`);
    }
    // 偏低、偏高不锁；没过关的条件去掉就露出准备页
    await goStep("room");
    for (const [band, gated] of [
        ["quiet", false],
        ["too-loud", true],
        ["loud", false],
        ["too-quiet", true],
        ["good", false],
    ]) {
        await call(`mutate((s) => { s.results.gain.band = "${band}"; })`);
        await waitAt(gated ? "gate" : "prep", "room", `增益 ${band}：${gated ? "警告页" : "准备页"}`);
        run.eq(await locks(), gated ? LOCKED : [], `增益 ${band}：小锁${gated ? "在" : "不在"}`);
    }

    // ---- ② “去调增益” ----
    for (const [scene, part] of [
        ["gateLow", "result"],
        ["gateHigh", "result"],
        ["gateClip", "result"],
        ["gateFlat", "result"],
        ["gateUntested", "prep"],
        ["gateStale", "prep"],
    ]) {
        await open(scene);
        await goStep("room");
        await click(FIX);
        await waitAt(part, "gain", `${scene}：“去调增益”去增益的${part === "prep" ? "准备页" : "结果页"}`);
        run.eq(await started(), [], `${scene}：去调增益不直接开始测`);
    }

    // ---- ③ “仍要继续” ----
    await open("gateHigh");
    await goStep("room");
    await click(GO);
    await waitAt("prep", "room", "“仍要继续”停在房混的准备页");
    run.eq([await started(), await locks()], [[], []], "“仍要继续”不直接开始，三步的小锁都没了");
    run.eq(
        await page.eval(
            `${FD}.activeElement?.matches(".stk__cur") && !!${FD}.activeElement.querySelector('[data-part="prep"]')`,
        ),
        true,
        "换成准备页后焦点留在这一页里（键盘能接着操作）",
    );
    for (const id of ["quiet", "position"]) {
        await goStep(id);
        run.eq(await at(), ["prep", id], `${id} 一起解锁`);
    }
    await page.waitFor(`${M}.currentNav().gainAck === 2`, { label: "已知悉报给处理器：是这一次增益结果" });
    await click(START);
    await runStep("position", "知悉后开始");
    run.eq(await started(), ["position"], "知悉后点开始才开始测");
    run.eq(
        [await text('.rc[data-card="dr"] .rc__word'), await text('.rc[data-card="dr"] .rc__conf')],
        [S.zh["flow.w.v.good"], S.zh["flow.cf.doubt.high"]],
        "增益没调好时测的距离：照常写结论，卡底写存疑和原因",
    );
    // 重测增益，仍然过高：按新结果重新判断
    await call(`sim.setGain({ band: "too-loud", tone: "red" })`);
    await goStep("gain");
    await click(".pn__cta--gate .sc-btn--cta");
    await waitAt("prep", "gain", "增益结果页的“重新测试”到准备页");
    await click(START);
    await runStep("gain", "重测增益");
    run.eq(await locks(), ["quiet", "room"], "重测后仍过高：还没测的两步重新锁上（测过的距离不画锁）");
    await goStep("quiet");
    run.eq(await at(), ["gate", "quiet"], "重测后仍过高：再显示警告");
    run.eq((await nav()).gainAck, null, "之前的已知悉不再算数");
    // 重测合格：不锁
    await call(`sim.setGain(null)`);
    await click(FIX);
    await waitAt("result", "gain", "过高：去增益结果页");
    await click(".pn__cta--gate .sc-btn--cta");
    await click(START);
    await runStep("gain", "再测增益");
    run.eq([await locks(), await exists('[data-part="gain-gate"]')], [[], false], "增益合格：没有锁，也没有警告");
    // 报告里说调了增益：重新锁上，之前按过也没用
    await goStep("quiet");
    run.eq(await at(), ["prep", "quiet"], "增益合格：底噪是准备页");
    // 换页的一瞬间点到的是旧准备页上的“开始”：同样不能绕过警告页
    const before = await started();
    await page.eval(`(window.__oldStart = ${q(START)}, true)`);
    await call(`mutate((s) => { s.results.gain.stale = true; })`);
    await waitAt("gate", "quiet", "增益过期：警告页");
    await page.eval(`(async () => { window.__oldStart.click(); await new Promise((r) => setTimeout(r, 100)); })()`);
    run.eq([await started(), await at()], [before, ["gate", "quiet"]], "旧准备页上的“开始”不起作用，仍是警告页");
    await click(GO);
    await waitAt("prep", "quiet", "过期也能仍要继续");
    await goStep("report");
    await click(".chg .sc-btn:nth-of-type(1)");
    await page.waitFor(`!!${FD}.querySelector('[aria-modal="true"]')`, { label: "调了增益的确认框" });
    await page.eval(`${FD}.querySelector('[aria-modal="true"] .sc-btn:not(.sc-btn--cta)').click()`);
    await goStep("quiet");
    run.eq(await at(), ["gate", "quiet"], "点过“我调了增益”：重新锁上");
    // 没测过增益时也一样：没有结果可以过期，照样要重新锁上
    await open("gateUntested");
    await click(GO);
    await waitAt("prep", "quiet", "没测过增益：仍要继续");
    await page.waitFor(`${M}.currentNav().gainAck === 0`, { label: "没测过时记 0" });
    await goStep("report");
    await click(".chg .sc-btn:nth-of-type(1)");
    await page.waitFor(`${M}.currentNav().gainAck === null`, { label: "没测过增益、点了“我调了增益”：重新锁上" });

    // ---- ④ 关窗重开 ----
    await open("gateLow");
    await click(GO);
    await waitAt("prep", "quiet", "仍要继续");
    await page.waitFor(`${M}.currentNav().gainAck === 2`, { label: "已报给处理器" });
    await reopen("知悉后关窗再开");
    run.eq([await at(), await locks()], [["prep", "quiet"], []], "关窗重开：还记得，仍是准备页");
    // 窗口关着时增益结果过期了（宿主换了采样率、声道布局）：之前按的不算数，和开着窗时一样
    await page.eval(`(${FD}.documentElement.dataset.closed = "1", true)`);
    await call(`closeEditor()`);
    await call(`mutate((s) => { s.results.gain.stale = true; s.steps.gain.status = "stale"; })`);
    await page.eval(`(document.getElementById("frame").contentWindow.location.reload(), true)`);
    await page.waitFor(
        `(() => { const d = ${FD}?.documentElement; return !!d && d.dataset.closed !== "1" && d.dataset.ready === "1"; })()`,
        { label: "关窗期间过期后再开" },
    );
    run.eq([await at(), await locks()], [["gate", "quiet"], LOCKED], "关窗期间增益过期：重新锁上");
    await click(GO);
    await waitAt("prep", "quiet", "过期以后再按一次“仍要继续”");
    await page.waitFor(`${M}.currentNav().gainAck !== null`, { label: "已报给处理器" });
    await reopen("过期后知悉再关窗");
    run.eq(await at(), ["prep", "quiet"], "过期以后按的，关窗重开还记得");
    await open("gateLow");
    run.eq(await at(), ["gate", "quiet"], "换一个插件实例：不记得，重新显示警告");
    // 旧的原生端：nav 里没有 gainAck，存的时候也把它丢掉
    await page.eval(`(() => { const n = ${M}.currentNav(); delete n.gainAck; ${M}.setNavRaw(n); })()`);
    await reopen("旧的原生端开窗");
    run.eq(await at(), ["gate", "quiet"], "旧的原生端：照样有警告页");
    await click(GO);
    await waitAt("prep", "quiet", "旧的原生端：仍要继续照样进准备页");
    await page.eval(`(() => { const n = ${M}.currentNav(); delete n.gainAck; ${M}.setNavRaw(n); })()`);
    await call(`mutate((s) => { s.uiRev = (s.uiRev || 0) + 1; })`);
    await goStep("room");
    run.eq(await at(), ["prep", "room"], "旧的原生端：在本窗口内一直记得");

    // ---- ⑤ 增益自己的结果页 ----
    for (const lang of ["zh", "en", "fr"]) {
        const s = S[lang];
        // usb：USB 话筒削波时建议写的是系统的输入音量，法语的第一条建议有两行，最占地方
        for (const [scene, usb] of [["gateLow"], ["gateHigh"], ["gateClip"], ["gateFlat"], ["gateClip", true]]) {
            const label = `${lang} ${scene}${usb ? "（USB 话筒）" : ""} 增益结果页`;
            await open(scene, `&page=gain&lang=${lang}`);
            if (usb) {
                await call(`mutate((s) => { s.micType = "usb"; })`);
                await page.waitFor(
                    `${q(".res .pn__lead")}?.textContent === ${JSON.stringify(s["flow.gr.clip.usb.e"])}`,
                    { label: `${label}：换成 USB 话筒的说明` },
                );
            }
            run.eq(
                [await at(), await text(".res__gate-t"), await text(".res__gate-b")],
                [["result", "gain"], s["flow.gate.t"], s["flow.gate.body"]],
                `${label}：同样的警告`,
            );
            run.eq(
                await page.eval(
                    `(() => { const n = ${q('[data-part="gain-gate"]')}; return [n.dataset.tone, n.classList.contains("sc-banner--red")]; })()`,
                ),
                ["red", true],
                `${label}：测出来不合格，警告是红的`,
            );
            run.eq(
                await page.eval(`[...${FD}.querySelectorAll(".pn__cta .sc-btn")].map((b) => b.textContent.trim())`),
                [s["flow.btn.retest.here"], s["flow.gate.go"]],
                `${label}：主按钮是重新测试，另一个是仍要继续`,
            );
            run.eq(
                [
                    (await page.eval(`${FD}.querySelectorAll(".res__acts li").length`)) > 0,
                    (await text(".pn__lead")).length > 0,
                    await page.eval(`${FD}.querySelectorAll(".bands__seg").length`),
                ],
                [true, true, 6],
                `${label}：要调多少的说明和图都在`,
            );
            run.eq(await pageLayoutProblems(page, FD, win), [], `${label}：不溢出、不重叠`);
            run.check(
                await page.eval(
                    `(() => { const p = ${q(".panel.res")}.getBoundingClientRect(); return [...${FD}.querySelectorAll(".pn__cta .sc-btn")].every((b) => b.getBoundingClientRect().bottom <= p.bottom - 8); })()`,
                ),
                `${label}：按钮在卡片里`,
            );
            const gap = await page.eval(
                `${q(".pn__cta .sc-btn")}.getBoundingClientRect().top - ${q(".res__acts li:last-child")}.getBoundingClientRect().bottom`,
            );
            run.check(gap >= 14, `${label}：最后一条建议离按钮 ${gap.toFixed(1)} px，至少 14 px`);
            if (lang === "zh")
                run.eq((await splitNames(".res__gate-b")).split, [], `${label}：正文里的步骤名不拆成两行`);
            await checkLegibility(run, page, FD, label);
        }
    }
    await readable([".res__gate-t", ".res__gate-b", ".pn__cta--gate .sc-btn--cta", GO], "增益结果页");
    await click(GO);
    await waitAt("prep", "quiet", "增益结果页的“仍要继续”去下一步的准备页");
    run.eq([await started(), await locks()], [[], []], "增益结果页的“仍要继续”：记下已知悉，不直接开始");

    // ---- ⑥ 已经测过的结果 ----
    // 一张卡从上到下：颜色、结论词、可信度那一行和它的圆点
    const face = (card) =>
        page.eval(`(() => {
            const c = ${FD}.querySelector('.rc[data-card="${card}"]');
            const conf = c.querySelector(".rc__conf");
            return [c.dataset.tone, c.querySelector(".rc__word").textContent.trim(), conf.textContent.trim(),
                conf.querySelector(".sc-dot").dataset.tone];
        })()`);
    const buttonsInside = () =>
        page.eval(
            `(() => { const p = ${q(".panel.res")}.getBoundingClientRect(); return [...${FD}.querySelectorAll(".pn__cta .sc-btn")].every((b) => b.getBoundingClientRect().bottom <= p.bottom - 8); })()`,
        );
    const banner = '[data-part="gain-doubt"]';
    for (const lang of ["zh", "en", "fr"]) {
        const s = S[lang];
        for (const [scene, why, tone, key] of [
            ["doubtUntested", "untested", "amber", "flow.doubt.untested"],
            ["doubtStale", "stale", "amber", "flow.doubt.stale"],
            ["doubtBefore", "before", "amber", "flow.doubt.before"],
            ["doubtLow", "low", "red", "flow.doubt.bad"],
            ["doubtHigh", "high", "red", "flow.doubt.bad"],
            ["doubtClip", "clip", "red", "flow.doubt.bad"],
            ["doubtFlat", "flat", "red", "flow.doubt.bad"],
            ["doubtLow", "quiet", "red", "flow.qr.lowgain"],
        ]) {
            await open(scene, `&page=quiet&lang=${lang}`);
            // 偏低没有单独的场景：把过低改成偏低
            if (why === "quiet") {
                await call(`mutate((s) => { s.results.gain.band = "quiet"; })`);
                await page.waitFor(`${q(banner)}?.textContent === ${JSON.stringify(s[key])}`, {
                    label: `${lang}：换成偏低的说明`,
                });
            }
            for (const [id, card, word, others] of [
                ["quiet", "noise", "flow.w.snr.good", ["hum"]],
                ["room", "room", "flow.w.normal", []],
                ["position", "dr", "flow.w.v.good", ["plosive", "sib", "mouth"]],
            ]) {
                // 报过调增益：底噪跟着过期了，写已过期，不写存疑；偏低只影响底噪
                if (why === "stale" && id === "quiet") continue;
                if (why === "quiet" && id !== "quiet") continue;
                await goStep(id);
                const label = `${lang} ${why} ${id} 结果页`;
                run.eq(
                    [await at(), await face(card)],
                    [
                        ["result", id],
                        ["gray", s[word], s[`flow.cf.doubt.${why}`], "gray"],
                    ],
                    `${label}：照常写结论，卡是灰的，卡底写存疑和原因`,
                );
                const rest = [];
                for (const k of others) rest.push(await face(k));
                run.check(
                    rest.every(([, , conf]) => !conf.startsWith(s["flow.cf.doubt"])),
                    `${label}：别的卡不标存疑（${JSON.stringify(rest)}）`,
                );
                const note = id === "quiet" && why === "low" ? s["flow.qr.toolowgain"] : s[key].split("{")[0];
                run.check((await text(banner))?.startsWith(note), `${label}：写明为什么存疑`);
                run.eq(
                    await page.eval(
                        `(() => { const b = ${q(banner)}; return [b.dataset.tone, b.classList.contains("sc-banner--red"), b.getAttribute("role"), b.getAttribute("aria-label")]; })()`,
                    ),
                    [tone, tone === "red", "note", s["flow.qr.warning"]],
                    `${label}：说明条的颜色按原因，读屏名称不变`,
                );
                run.eq(await pageLayoutProblems(page, FD, win), [], `${label}：不溢出、不重叠`);
                run.check(await buttonsInside(), `${label}：按钮在卡片里`);
                await checkLegibility(run, page, FD, label);
                if (lang !== "zh") continue;
                // 报过调增益：齿音跟着过期，距离那一步算过期，和底噪一样画锁
                run.eq(await locks(), why === "stale" ? ["quiet", "position"] : [], `${label}：有有效结果的步骤不画锁`);
            }
        }
    }
    // 叠卡上面露出的那张摘要：结论词、读数，后面写存疑
    await open("doubtHigh", "&page=room");
    run.eq(
        await page.eval(`${q('.stk__peek[data-pos="up"] .stk__sum')}.textContent`),
        "优秀 47.6 dB(A) · 存疑 · 电流声 0.0 dB",
        "底噪的摘要：照常写结论，后面写存疑",
    );
    await readable([`${banner} .sc-banner__text`], "红色的说明条");
    await open("doubtBefore", "&page=room");
    await readable([`${banner} .sc-banner__text`], "琥珀色的说明条");
    // 结论和说明都最长的几页：房混严重（说明两行）、底噪又要重测（卡底三行）、四项都较差，三种语言都放得下
    for (const lang of ["zh", "en", "fr"])
        for (const [id, edit, word] of [
            [
                "room",
                `Object.assign(s.results.reverb, { band: "very-boomy", tone: "red", tMidSec: 1.12 })`,
                "flow.w.verymixed",
            ],
            ["quiet", `s.results.deviceProcessing = { detected: true, longestZeroMs: 180 }`, "flow.w.snr.good"],
            [
                "position",
                `for (const k of ["directRatio", "plosive", "sibilance", "click"]) Object.assign(s.results[k], { severity: "heavy", tone: "red" })`,
                "flow.w.v.poor",
            ],
        ]) {
            const card = { quiet: "noise", room: "room", position: "dr" }[id];
            const label = `${lang} ${id} 结果页（文字最长）`;
            await open("doubtBefore", `&page=${id}&lang=${lang}`);
            await call(`mutate((s) => { ${edit}; })`);
            await page.waitFor(
                id === "quiet"
                    ? `${q(".rc[data-card='noise'] .rc__conf")}.dataset.ok === "0"`
                    : `${q(`.rc[data-card="${card}"] .rc__word`)}.textContent.trim() === ${JSON.stringify(S[lang][word])}`,
                { label },
            );
            const [tone, w, conf] = await face(card);
            run.eq([tone, w], ["gray", S[lang][word]], `${label}：照常写结论，卡是灰的`);
            run.check(conf.endsWith(S[lang]["flow.cf.doubt.before"]), `${label}：卡底写存疑和原因（${conf}）`);
            run.eq(await pageLayoutProblems(page, FD, win), [], `${label}：不溢出、不重叠`);
            run.check(await buttonsInside(), `${label}：按钮在卡片里`);
            await checkLegibility(run, page, FD, label);
        }
    // 说明最长的一种底噪结果（有电流声）：多了一条说明和“重测增益和底噪”，按钮仍在卡片里
    for (const lang of ["zh", "en", "fr"])
        for (const scene of ["doubtLow", "doubtHigh", "doubtUntested", "doubtBefore"]) {
            await open(scene, `&page=quiet&lang=${lang}`);
            await page.eval(
                `import("/web-preview/mock/results.js").then((m) => (${M}.mutate((s) => { Object.assign(s.results, m.resultsFor("quiet")); }), 1))`,
            );
            await page.waitFor(`${FD}.querySelectorAll(".res__acts li").length > 0`, {
                label: `${lang} ${scene}：有建议`,
            });
            run.eq(await pageLayoutProblems(page, FD, win), [], `${lang} ${scene}：有电流声的底噪结果页不溢出`);
            run.check(await buttonsInside(), `${lang} ${scene}：按钮在卡片里`);
        }
    await open("doubtHigh", "&page=room");
    await click(".pn__cta .sc-btn:not(.sc-btn--cta)");
    await waitAt("gate", "room", "结果页上点“重新测试”：先到警告页");
    await click(GO);
    await waitAt("prep", "room", "知悉后到准备页");
    // 没有声音时照旧不能开始
    await call(`mutate((s) => { s.connect.signalState = "all-zero-after-signal"; })`);
    await page.waitFor(`${q(START)}?.disabled === true`, { label: "知悉后没有声音：开始仍不可用" });
    run.eq(await exists("#pp-why"), true, "没有声音：写着原因");

    // ---- ⑦ 报告与从报告发起的重测 ----
    for (const lang of ["zh", "en", "fr"]) {
        for (const [scene, key] of [
            ["doubtUntested", "flow.doubt.untested"],
            ["doubtStale", "flow.doubt.stale"],
            ["doubtLow", "flow.doubt.bad"],
            ["doubtHigh", "flow.doubt.bad"],
            ["doubtClip", "flow.doubt.bad"],
            ["doubtFlat", "flow.doubt.bad"],
            ["doubtBefore", "flow.doubt.before"],
        ]) {
            await open(scene, `&lang=${lang}`);
            const label = `${lang} ${scene} 报告`;
            const w = S[lang]["flow.w.doubt"];
            const stale = scene === "doubtStale";
            run.eq(
                [
                    (await doubtWords()).map((v) => v === w),
                    (await text('.rp .rc[data-card="noise"] .rc__conf')).includes(S[lang]["flow.cf.stale"]),
                ],
                [[!stale, true, true], stale],
                `${label}：${stale ? "底噪写已过期，" : "底噪、"}房混、直混比写存疑`,
            );
            // 报告的卡底只写“存疑”，原因在顶部那一条；顶部一律是红的，不跟着结果页分颜色
            run.eq(
                await page.eval(
                    `["noise", "room", "dr"].map((k) => ${FD}.querySelector('.rp .rc[data-card="' + k + '"]')).map((c) => [c.dataset.tone, c.querySelector(".rc__conf").textContent.trim()])`,
                ),
                [
                    ["gray", S[lang][stale ? "flow.cf.stale" : "flow.cf.doubt"]],
                    ["gray", S[lang]["flow.cf.doubt"]],
                    ["gray", S[lang]["flow.cf.doubt"]],
                ],
                `${label}：卡是灰的，卡底只写存疑，不写原因`,
            );
            run.eq(
                await page.eval(
                    `(() => { const b = ${q('.rp [data-part="fix-warn"]')}; return [b.dataset.tone, b.classList.contains("sc-banner--red")]; })()`,
                ),
                ["red", true],
                `${label}：顶部的说明是红的`,
            );
            run.eq(
                await page.eval(
                    `["hum", "plosive", "sib", "mouth"].some((k) => ${FD}.querySelector('.rp .rc[data-card="' + k + '"] .rc__word').textContent.trim() === ${JSON.stringify(w)})`,
                ),
                false,
                `${label}：别的卡不标存疑`,
            );
            const warns = await page.eval(
                `[...${FD}.querySelectorAll('.rp [data-part="fix-warn"]')].map((e) => e.textContent.trim())`,
            );
            run.eq(
                [warns.length, warns[0]?.startsWith(S[lang][key].split("{")[0])],
                [1, true],
                `${label}：顶部只有一条说明`,
            );
            run.eq(await pageLayoutProblems(page, FD, win), [], `${label}：不溢出、不重叠`);
            await checkLegibility(run, page, FD, label);
        }
    }
    // 单项重测房混：增益过高 → 警告页；去调增益，增益排到前面，做完接着测房混，再回报告
    await open("doubtHigh");
    await click('[data-part="card-retest"][data-card="room"]');
    await waitAt("gate", "room", "报告里重测房混：先到警告页");
    run.eq(
        [await started(), await nav()],
        [[], { page: "room", retest: true, queue: [], armed: true, gainAck: null }],
        "没有开始测，重测的去处还在",
    );
    await click(FIX);
    await waitAt("result", "gain", "去调增益：增益的结果页");
    run.eq(
        await nav(),
        { page: "gain", retest: true, queue: ["room"], armed: false, gainAck: null },
        "增益排到前面，房混还在队列里",
    );
    run.eq(
        await page.eval(`[...${FD}.querySelectorAll(".pn__cta .sc-btn")].map((b) => b.textContent.trim())`),
        [S.zh["flow.btn.retest.here"], S.zh["flow.gate.go"]],
        "重测途中增益结果页仍是这两个按钮",
    );
    await call(`sim.setGain({ band: "too-loud", tone: "red" })`);
    await click(".pn__cta--gate .sc-btn--cta");
    await waitAt("prep", "gain", "重新测试：增益的准备页");
    run.eq((await nav()).queue, ["room"], "增益准备页：房混还在队列里");
    await click(START);
    await runStep("gain", "队列里的增益");
    run.eq((await nav()).queue, ["room"], "增益做完：房混还在队列里");
    await click(GO);
    await waitAt("prep", "room", "仍过高、仍要继续：接着去房混的准备页，不再拦一次");
    await click(START);
    await runStep("room", "队列里的房混");
    await click(".pn__cta .sc-btn--cta");
    await waitAt("report-page", "report", "房混做完：继续按钮回报告");
    run.eq(await started(), ["gain", "room"], "两步各测一次");
    run.eq(await doubtWords(), Array(3).fill(S.zh["flow.w.doubt"]), "增益仍过高：按过“仍要继续”也写存疑");

    // “重测增益和底噪”照常工作，做完仍不合格时底噪再显示警告；留着的队列不丢
    await open("doubtLow");
    await call(`sim.setGain({ band: "too-quiet", tone: "red" })`);
    await click('[data-part="card-retest"][data-card="noise"]');
    await runStep("gain", "重测增益和底噪");
    run.eq((await nav()).queue, ["quiet"], "增益做完：底噪在队列里");
    await goStep("gain");
    await page.eval(`${M}.sim.setGain(null)`);
    await click(".pn__cta--gate .sc-btn--cta");
    await waitAt("prep", "gain", "仍过低：再测一次增益");
    await click(START);
    await runStep("gain", "第二次重测增益");
    run.eq(
        [(await nav()).queue, await exists('[data-part="gain-gate"]')],
        [["quiet"], false],
        "这次合格：底噪仍在队列里，没有警告",
    );
    await click(".pn__cta .sc-btn--cta");
    await waitAt("prep", "quiet", "合格后继续：底噪直接是准备页");
    await click(START);
    await runStep("quiet", "队列里的底噪");
    await click(".pn__cta .sc-btn--cta");
    await waitAt("report-page", "report", "底噪做完回报告");
    run.eq(
        (await doubtWords()).map((w) => w === S.zh["flow.w.doubt"]),
        [false, true, true],
        "增益合格后：重测过的底噪不再存疑，之前测的房混和直混比仍写存疑",
    );
    // 只重测增益，不管再合格几次，之前测的都不会变干净，报告也不说“可以录”
    for (const n of [1, 2]) {
        await click('[data-part="card-retest"][data-card="level"]');
        await runStep("gain", `又重测增益，第 ${n} 次`);
        await click(".pn__cta .sc-btn--cta");
        await waitAt("report-page", "report", `又重测增益第 ${n} 次：回报告`);
        run.eq(
            [
                (await doubtWords()).map((w) => w === S.zh["flow.w.doubt"]),
                (await text('[data-part="fix-warn"]'))?.startsWith(S.zh["flow.doubt.before"].split("{")[0]),
            ],
            [[false, true, true], true],
            `增益又合格了 ${n} 次：房混和直混比仍写存疑，说明还在`,
        );
    }
    // 顶部主按钮把剩下的存疑步骤重测完，存疑全部消失
    await click(".fix__btns .sc-btn--cta");
    await runStep("room", "重测存疑的几步");
    await click(".pn__cta .sc-btn--cta");
    await waitAt("prep", "position", "继续到距离的准备页");
    await click(START);
    await runStep("position", "重测存疑的几步");
    await click(".pn__cta .sc-btn--cta");
    await waitAt("report-page", "report", "全部做完回报告");
    run.eq(
        [(await doubtWords()).includes(S.zh["flow.w.doubt"]), await exists('[data-part="fix-warn"]')],
        [false, false],
        "存疑的都重测完：不再写存疑，也没有说明",
    );

    // 没测过增益：从报告重测距离，“去调增益”进增益准备页，做完接着测距离
    await open("doubtUntested");
    await click('[data-part="card-retest"][data-card="dr"]');
    await waitAt("gate", "position", "没测过增益：重测距离先到警告页");
    await reopen("停在警告页时关窗再开");
    run.eq(await at(), ["gate", "position"], "停在警告页关窗重开：仍是警告页");
    await click(FIX);
    await waitAt("prep", "gain", "没测过：去增益的准备页");
    run.eq(
        await nav(),
        { page: "gain", retest: true, queue: ["position"], armed: true, gainAck: null },
        "距离留在队列里",
    );
    await click(START);
    await runStep("gain", "补测增益");
    await click(".pn__cta .sc-btn--cta");
    await waitAt("prep", "position", "增益做完：接着是距离的准备页");
    // 翻到别处就放弃这轮重测，和原来一样
    await goStep("report");
    run.eq((await nav()).retest, false, "翻走：这轮重测作废");

    run.eq(page.errors, [], "不应有页面异常或 console.error");
} finally {
    await browser.close();
    await server.close();
}
run.finish();

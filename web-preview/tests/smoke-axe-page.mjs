// SPDX-License-Identifier: GPL-3.0-or-later
//
// axe 无障碍检查（需要 playwright 与 axe-core）：对预览页里的外壳跑 WCAG 2 A 与 AA 规则，
// serious、critical 级别的违规判红。本仓没有 npm 运行时依赖；这两个包只在测试工具链里用，版本与完整性哈希
// 钉在 web-preview/tests/axe/package.json 与 package-lock.json（docs-truth 的 pins 检查把关），安装用
// `npm ci --ignore-scripts`，浏览器用 `playwright install chromium`（版本由钉死的 playwright 决定）。
// 依赖目录：环境变量 MICIRI_AXE_DEPS 指向装好 node_modules 的目录；缺省是 web-preview/tests/axe/。
// 找不到任何一个包时整套跳过（退出码 2）并写明缺什么，绝不记成通过；CI 设了 MICIRI_REQUIRE_AXE=1，
// 此时缺包不再是跳过而是失败，免得有人删掉安装步骤后 axe 悄悄变成空转。
//
// 中文与法语各审一遍（法语的 lang 属性、对话框名字与按钮名字都要过）。每个状态审之前先核对 html 的 lang 属性真是这一遍的语言：
// 场景快照自带 lang，套上去会把界面盖回中文，所以套快照时要同时写 lang，否则“法语”一遍审的是中文页。
// 审默认页、连接页带高频结果；远距离模式里还不能结束、可以结束、待开始；方向步的回到上一个、四个方向都念完；
// 默认页上打开着的应用内指南、报告页、报告页上开着的悬停说明、报告页上打开着的详情窗（过期的卡）、打开着带证据画布的详情窗、
// 页顶有“工程里存的上次结果”那一行的报告页、指向的提示卡、参考句的几个场景，以及第一次打开时的选语言页。
//
// 用法：node web-preview/tests/smoke-axe-page.mjs [仓库根]

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { SCENES } from "../mock/report-fixtures.js";

const ROOT = repoRoot();
const run = createRun("axe 无障碍");
const here = path.dirname(fileURLToPath(import.meta.url));
const depsDir = process.env.MICIRI_AXE_DEPS ? path.resolve(process.env.MICIRI_AXE_DEPS) : path.join(here, "axe");
const require = createRequire(path.join(depsDir, "package.json"));

const missing = ["playwright", "axe-core"].filter((name) => {
    try {
        require.resolve(name);
        return false;
    } catch {
        return true;
    }
});
if (missing.length > 0) {
    const why = `没有安装 ${missing.join("、")}；axe 未运行。依赖目录是 MICIRI_AXE_DEPS，缺省 web-preview/tests/axe/；安装用 npm ci --ignore-scripts，再 playwright install chromium`;
    if (process.env.MICIRI_REQUIRE_AXE === "1") {
        run.check(false, `MICIRI_REQUIRE_AXE=1 要求 axe 必须运行，但${why}`);
        run.finish();
        process.exit(process.exitCode);
    }
    run.skip(why);
}

const { chromium } = require("playwright");
const axeSource = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const server = await startStaticServer(ROOT);
const browser = await chromium.launch();
try {
    for (const lang of ["zh", "en", "fr"]) {
        const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
        await page.goto(`${server.url}/web-preview/index.html?lang=${lang}`);
        const frame = page.frames().find((f) => f.url().endsWith("/web/app/shell/index.html"));
        run.check(!!frame, "应能找到外壳 iframe");
        await frame.waitForFunction(() => document.documentElement.dataset.ready === "1");
        run.eq(
            await frame.evaluate(() => document.documentElement.lang),
            lang,
            `${lang}：html 的 lang 属性跟着界面语言`,
        );
        await frame.evaluate(axeSource);
        // 同一套规则审几个状态：默认页、报告页、报告页上打开着的详情窗（背景 inert、对话框名字、焦点）
        const audit = async (name, target = frame) => {
            const label = `${name}，${lang}`;
            // 套快照时 lang 会被快照自带的值盖回去：审之前先确认界面真在这门语言上，否则“，fr”审的是别的语言
            run.eq(
                await target.evaluate(() => document.documentElement.lang),
                lang,
                `${label}：审的时候 html 的 lang 属性是 ${lang}`,
            );
            const result = await target.evaluate(() => axe.run(document, { runOnly: ["wcag2a", "wcag2aa"] }));
            const bad = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
            for (const v of bad) {
                run.check(false, `axe（${label}）${v.impact} ${v.id}：${v.help}（${v.nodes.length} 处）`);
                // 把命中的节点打出来，免得只看到“1 处”却不知道是哪个元素
                for (const n of v.nodes)
                    run.log(`    ${n.target.join(" ")}  ${n.html.replace(/\s+/g, " ").slice(0, 240)}`);
            }
            run.check(bad.length === 0, `${label}：不应有 serious 或 critical 的 axe 违规`);
            run.log(
                `  axe（${label}）规则 ${result.passes.length} 条通过，${result.violations.length} 条违规（其中 serious 以上 ${bad.length}），${result.incomplete.length} 条需人工复核`,
            );
        };
        await audit("默认页");
        // 点“开始”进连接步的大字朗读视图，审完后推进结束看高频结果
        await frame.evaluate(() => document.querySelector('[data-part="cta"]').click());
        await frame.waitForSelector('.rm[data-step="connect"]', { state: "visible" });
        await audit("连接页（朗读中）");
        await page.evaluate((bw) => {
            const m = window.__MICIRI_MOCK__;
            m.sim.setInput("ok");
            m.sim.advance(6);
            m.mutate((s) => {
                s.connect.bandwidth = bw;
            });
        }, SCENES.bandwidthMic().connect.bandwidth);
        await frame.waitForFunction(() => document.querySelector('[data-part="connect-bandwidth"]')?.textContent);
        await audit("连接页（高频结果）");
        await page.evaluate((bw) => {
            window.__MICIRI_MOCK__.mutate((s) => {
                s.connect.bandwidth = bw;
            });
        }, SCENES.bandwidthVoiceCutoff().connect.bandwidth);
        await frame.waitForSelector('[data-part="voice-spectrum"] .bw__label', { state: "visible" });
        await audit("连接页（13 kHz 高频异常）");
        const phone = SCENES.bandwidthPhone();
        await page.evaluate(
            ([snap, lang]) => {
                window.__MICIRI_MOCK__.mutate((s) => {
                    Object.assign(s, snap, { lang });
                });
            },
            [phone, lang],
        );
        await frame.waitForFunction(
            () => document.querySelectorAll('[data-part="voice-spectrum"] .bw__label').length === 2,
        );
        await audit("连接页（电话频带）");
        await frame.evaluate(() => document.querySelector('.step[data-step="position"]').click());
        await frame.waitForSelector('[data-part="position-bandwidth"]');
        await audit("距离页（电话频带）");
        await frame.evaluate(() => document.querySelector('.step[data-step="report"]').click());
        await frame.waitForSelector('[data-part="bandwidth-notice"]');
        await audit("报告页（电话频带）");
        await frame.evaluate(() => document.querySelector('.step[data-step="connect"]').click());
        // 远距离模式的手动分段：进行中还不能结束（“结束”是 aria-disabled）、可以结束、待开始（大的“开始”）；审完取消
        await page.evaluate(() => window.__MICIRI_MOCK__.startStep("position"));
        await frame.waitForSelector('[data-part="end"][aria-disabled="true"]', { state: "visible" });
        await audit("远距离模式（还不能结束）");
        // 模拟的轻拍每 2 秒一下：第 8 秒有两下有效，“结束”可以按，槽位里也有削波与没量出的判定
        await page.evaluate(() => window.__MICIRI_MOCK__.sim.advance(8));
        await frame.waitForSelector('[data-part="end"][aria-disabled="false"]', { state: "visible" });
        await audit("远距离模式（可以结束）");
        await page.evaluate(() => window.__MICIRI_MOCK__.endPhase());
        await frame.waitForSelector('[data-part="start"]', { state: "visible" });
        await audit("远距离模式（待开始）");
        await page.evaluate(() => window.__MICIRI_MOCK__.cancelStep());
        await frame.waitForSelector('[data-part="start"]', { state: "detached" });
        // 方向步：第 2 个方向待开始（“开始”旁边有“回到上一个”，有距离与音量的提醒），四个方向念完停住（“完成”与“重测最后一个”）
        const sayDirection = () =>
            page.evaluate(() => {
                const m = window.__MICIRI_MOCK__;
                m.startPhase();
                m.sim.advance(2.5);
                return m.endPhase();
            });
        await page.evaluate(() => window.__MICIRI_MOCK__.startStep("direction"));
        await sayDirection();
        await frame.waitForSelector('[data-part="back"]', { state: "visible" });
        await audit("方向步（回到上一个）");
        for (let d = 2; d <= 4; d++) await sayDirection();
        await frame.waitForSelector('[data-part="finish"]', { state: "visible" });
        await audit("方向步（四个方向都念完了）");
        await page.evaluate(() => window.__MICIRI_MOCK__.cancelStep());
        await frame.waitForSelector('[data-part="finish"]', { state: "detached" });
        // 指南：对话框，背景 inert，说明框里的按钮要有名字；审完用 Esc 关掉，再接着审报告页
        await frame.evaluate(() => document.querySelector('[data-part="help"]').click());
        await frame.waitForSelector('[data-part="guide-callout"]', { state: "visible" });
        await audit("应用内指南");
        await frame.evaluate(() =>
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })),
        );
        await frame.waitForSelector('[data-part="guide"]', { state: "detached" });
        const snap = await page.evaluate(
            async (u) => (await import(u)).SCENES.staleGain(),
            `${server.url}/web-preview/mock/report-fixtures.js`,
        );
        await page.evaluate(
            ([x, l]) => window.__MICIRI_MOCK__.mutate((st) => Object.assign(st, x, { lang: l })),
            [snap, lang],
        );
        await frame.evaluate(() => document.querySelector('.step[data-step="report"]').click());
        await frame.waitForSelector('[data-part="report-page"]');
        await audit("报告页");
        // 悬停说明开着时再审一遍：提示框 aria-hidden，不带 role，挂在 body 下、外壳之外
        await frame.hover('[data-part="compare"]');
        await frame.waitForSelector('[data-part="tooltip"]', { state: "visible" });
        await audit("报告页（悬停说明开着）");
        await page.mouse.move(0, 0);
        await frame.waitForSelector('[data-part="tooltip"]', { state: "hidden" });
        await frame.evaluate(() => {
            const b = document.querySelector('[data-part="card-open"][data-card="sib"]');
            b.focus();
            b.click();
        });
        await frame.waitForSelector('[data-part="detail"]', { state: "visible" });
        await audit("详情窗（过期的卡）");
        // 带证据画布的详情窗：先关掉上一个，换成各步有证据的场景，打开喷麦卡，等画布画出来
        await page.keyboard.press("Escape");
        await frame.waitForSelector('[data-part="detail"]', { state: "hidden" });
        const withEvidence = await page.evaluate(
            async (u) => (await import(u)).SCENES.evidence(),
            `${server.url}/web-preview/mock/report-fixtures.js`,
        );
        await page.evaluate(
            ([x, l]) => window.__MICIRI_MOCK__.mutate((st) => Object.assign(st, x, { lang: l })),
            [withEvidence, lang],
        );
        await frame.evaluate(() => {
            const b = document.querySelector('[data-part="card-open"][data-card="plosive"]');
            b.focus();
            b.click();
        });
        await frame.waitForSelector('[data-part="evidence-canvas"]', { state: "visible" });
        await audit("详情窗（带证据画布）");
        await page.keyboard.press("Escape");
        await frame.waitForSelector('[data-part="detail"]', { state: "hidden" });
        await frame.evaluate(() => {
            const b = document.querySelector('[data-part="card-open"][data-card="noise"]');
            b.focus();
            b.click();
        });
        await frame.waitForSelector('[data-part="detail"] [data-part="voice-spectrum"]', { state: "visible" });
        await audit("详情窗（带人声频谱图）");
        // 重开工程读回来的结果：报告页顶多一行
        await page.keyboard.press("Escape");
        await frame.waitForSelector('[data-part="detail"]', { state: "hidden" });
        const restored = await page.evaluate(
            async (u) => (await import(u)).SCENES.restored(),
            `${server.url}/web-preview/mock/report-fixtures.js`,
        );
        await page.evaluate(
            ([x, l]) => window.__MICIRI_MOCK__.mutate((st) => Object.assign(st, x, { lang: l })),
            [restored, lang],
        );
        await frame.waitForSelector('[data-part="restored"]', { state: "visible" });
        run.check(
            (await frame.evaluate(() => document.querySelector('[data-part="restored"]').textContent)).startsWith(
                { fr: "Derniers résultats", zh: "这些是工程里存的", en: "Last results saved" }[lang],
            ),
            `${lang}：页顶那一行是用 ${lang} 写的`,
        );
        await audit("报告页（工程里存的上次结果）");
        // 增益没过关：警告页（步骤条上带小锁）、增益自己的结果页、存疑的结果页与报告
        for (const [name, scene, at, wait] of [
            ["增益警告页", "gateLow", "room", '[data-part="gate"]'],
            ["增益警告页（没测过）", "gateUntested", "quiet", '[data-part="gate"]'],
            ["增益结果页（削波）", "gateClip", "gain", '[data-part="gain-gate"]'],
            ["房混结果页（存疑）", "doubtHigh", "room", '[data-part="gain-doubt"]'],
            ["底噪结果页（存疑，没测过增益）", "doubtUntested", "quiet", '[data-part="gain-doubt"]'],
            ["距离结果页（存疑，增益调好之前测的）", "doubtBefore", "position", '[data-part="gain-doubt"]'],
            ["报告页（存疑）", "doubtHigh", "report", '[data-part="fix-warn"]'],
        ]) {
            await page.goto(`${server.url}/web-preview/index.html?lang=${lang}&scene=${scene}&page=${at}`);
            const gateFrame = page.frame({ url: /\/web\/app\/shell\/index\.html$/ });
            await gateFrame.waitForSelector(wait, { state: "visible" });
            await gateFrame.evaluate(axeSource);
            await audit(name, gateFrame);
        }
        // 新实例第一次进指向：说明这一步可选的提示卡
        await page.goto(`${server.url}/web-preview/index.html?lang=${lang}`);
        const introFrame = page.frame({ url: /\/web\/app\/shell\/index\.html$/ });
        await introFrame.waitForFunction(() => document.documentElement.dataset.ready === "1");
        await introFrame.evaluate(() => document.querySelector('.step[data-step="direction"]').click());
        await introFrame.waitForSelector('[data-part="intro"]', { state: "visible" });
        await introFrame.evaluate(axeSource);
        await audit("指向的提示卡", introFrame);
        for (const scene of ["noRef", "different", "rejected", "buildingRefRound1", "loopTake3"]) {
            await page.goto(`${server.url}/web-preview/index.html?lang=${lang}&scene=${scene}`);
            const phraseFrame = page.frame({ url: /\/web\/app\/shell\/index\.html$/ });
            const running = scene === "buildingRefRound1" || scene === "loopTake3";
            await phraseFrame.waitForSelector(
                running ? '#remote .rm[data-step="phrase"]' : '[data-part="phrase-page"]',
            );
            if (scene === "different") {
                // 没选的项目才列在详细读数里：先熄灭语速
                await phraseFrame.locator('[data-part="phrase-check-rate"]').click();
                const rate = phraseFrame.locator('[data-part="phrase-details"] [data-measure="rate"] dd');
                await rate.waitFor({ state: "attached" });
                run.eq(await rate.textContent(), lang === "fr" ? "100\u00a0%" : "100%", `${lang}：语速百分比`);
            }
            await phraseFrame.evaluate(axeSource);
            await audit(`参考句 ${scene}`, phraseFrame);
        }
        // 第一次打开时的选语言页：盖住整个外壳的对话框，背景 inert；三句标题与三枚按钮各带自己的 lang 属性
        await page.goto(`${server.url}/web-preview/index.html?lang=${lang}&langPick=1`);
        const pickFrame = page.frame({ url: /\/web\/app\/shell\/index\.html$/ });
        await pickFrame.waitForSelector('[data-part="lang-pick"]', { state: "visible" });
        await pickFrame.evaluate(axeSource);
        await audit("选语言页", pickFrame);
        await page.close();
    }
} finally {
    await browser.close();
    await server.close();
}
run.finish();

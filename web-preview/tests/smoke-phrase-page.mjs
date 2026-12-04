// SPDX-License-Identifier: GPL-3.0-or-later
//
// --routes-only 只验证查询参数与预览快照，不启动浏览器。

import { launchBrowser, findBrowser, NO_BROWSER_HINT } from "./lib/browser.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";
import { checkLegibility } from "./lib/legibility.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { PHRASE_SCENES } from "../mock/phrase-fixtures.js";
import { DESIGN } from "../../web/shared/design-box.js";
import phraseWords from "../../web/app/phrase/phrase-strings.js";

const run = createRun("参考句对照（页面）");
const scenes = Object.entries(PHRASE_SCENES);

// 在启动浏览器前检查真实预览入口确实按场景装载快照及导航。
let routesOk = true;
globalThis.document = { getElementById: () => ({ style: {} }) };
globalThis.window = {};
try {
    for (const [scene, snapshot] of scenes) {
        globalThis.location = { search: `?scene=${scene}&lang=fr` };
        await import(`../preview.js?scene=${scene}`);
        const state = await window.__MICIRI_MOCK__.requestInitialState();
        const expected = snapshot();
        routesOk =
            run.eq(
                [state.nav.page, state.lang, state.phrase, state.results.phrase, state.live],
                ["phrase", "fr", expected.phrase, expected.results.phrase, expected.live],
                `${scene}：预览入口`,
            ) && routesOk;
        if (expected.phrase.status === "running") {
            const command = expected.phrase.mode === "reference" ? "endPhase" : "stopPhraseLoop";
            routesOk =
                run.eq(await window.__MICIRI_MOCK__[command](), { ok: true }, `${scene}：运行中的场景可操作`) &&
                routesOk;
        }
    }
} finally {
    delete globalThis.location;
    delete globalThis.window;
    delete globalThis.document;
}

if (routesOk && !process.argv.includes("--routes-only")) {
    if (!findBrowser()) run.skip(NO_BROWSER_HINT);
    const server = await startStaticServer(repoRoot());
    const win = { width: DESIGN.shell.w, height: DESIGN.shell.h };
    const browser = await launchBrowser({ width: 1400, height: 1000 });
    try {
        const page = await browser.newPage();
        const doc = "document.getElementById('frame').contentDocument";
        const mock = "window.__MICIRI_MOCK__";
        const sel = (part) => `[data-part="${part}"]`;
        const q = (selector) => `${doc}?.querySelector(${JSON.stringify(selector)})`;
        const part = (name) => q(sel(name));
        const click = (name) => page.eval(`${part(name)}.click()`);
        const button = (name) => page.eval(`${part(name)} ? !${part(name)}.disabled : null`);
        const show = async (lang, scene) => {
            await page.goto(`${server.url}/web-preview/index.html?lang=${lang}&scene=${scene}`);
            await page.waitFor(`!!${part("phrase-page")}`);
        };
        for (const [lang, sentence] of Object.entries({
            zh: "她拍拍手，悄悄说：四十只兔子跑上山坡。",
            en: "She claps her hands and whispers: forty rabbits run up the hill.",
            fr: "Elle tape dans ses mains et chuchote\u202f: quarante lapins montent la colline.",
        })) {
            for (const [scene, snapshot] of scenes) {
                const { phrase, results, live } = snapshot();
                await show(lang, scene);
                const label = `${lang} ${scene}`;
                const ref = phrase.mode === "reference" || !phrase.hasReference;
                const running = phrase.status === "running";
                run.eq(await page.eval(`${part("phrase-sentence")}.textContent`), sentence, `${label}：固定句`);
                if (scene === "noRef" || scene === "refReady")
                    run.check(
                        (await page.eval(`${part("phrase-page")}.textContent`)).includes(
                            phraseWords[lang]["phrase.language-note"],
                        ),
                        `${label}：切换语言需重建参考`,
                    );
                run.eq(await button("phrase-start"), running ? null : true, `${label}：开始`);
                run.eq(
                    await button("phrase-end"),
                    running && live.phase === "phrase-speech" ? live.canEnd : null,
                    `${label}：读完`,
                );
                run.eq(await button("phrase-stop"), phrase.mode === "compare" ? true : null, `${label}：结束循环`);
                run.eq(await button("phrase-delete"), ref ? null : !running, `${label}：删除`);
                run.eq(
                    await page.eval(`${part("phrase-result")}?.dataset.take ?? null`),
                    results.phrase ? String(results.phrase.takeIndex) : null,
                    `${label}：最近结果遍数`,
                );
                run.eq(await page.eval(`${doc}.querySelectorAll(".step").length`), 8, `${label}：步骤条含录音共 8 项`);
                run.eq(
                    await page.eval(`${q('.step[data-step="phrase"]')}.getAttribute("aria-current")`),
                    "step",
                    `${label}：录音项标为当前页`,
                );
                if (scene === "noRef")
                    run.check(
                        (await page.eval(`${part("phrase-report-hint")}?.textContent`)) ===
                            phraseWords[lang]["phrase.report-hint"],
                        `${label}：报告有待改项且无参考时显示先按报告改好的提示`,
                    );
                run.eq(await pageLayoutProblems(page, doc, win), [], `${label}：不裁字、不压字`);
                await checkLegibility(run, page, doc, label, { monoText: false });
            }

            const words = phraseWords[lang];
            await show(lang, "gainChanged");
            await page.eval(`${mock}.mutate(s => {
                s.results.phrase.alphaDeltaDb = 10;
                s.results.phrase.rate = 1.076;
            })`);
            run.eq(
                await page.eval(`${q('[data-part="phrase-details"] dl > div:last-child dd')}.textContent`),
                lang === "fr" ? "108\u00a0%" : "108%",
                `${lang}：语速显示为取整后的百分比`,
            );
            const resultText = await page.eval(`${part("phrase-result")}.textContent`);
            run.check(
                !resultText.includes(words["phrase.outside.silence"]) &&
                    resultText.includes(words["phrase.outside.alpha"]),
                `${lang}：增益提示时只列高低频平衡，不单列安静段`,
            );
            await page.eval(`${mock}.mutate(s => { s.results.phrase.hint = "none"; })`);
            await page.waitFor(
                `${part("phrase-result")}.textContent.includes(${JSON.stringify(words["phrase.outside.silence"])})`,
                {
                    label: `${lang}：没有提示时列出超容差的安静段`,
                },
            );
            await page.eval(`${mock}.mutate(s => { s.results.phrase.hint = "gain-changed"; })`);
            await page.waitFor(
                `!${part("phrase-result")}.textContent.includes(${JSON.stringify(words["phrase.outside.silence"])})`,
                {
                    label: `${lang}：恢复增益提示`,
                },
            );
            run.check(resultText.includes(lang === "fr" ? "+4,2\u00a0dB" : "+4.2 dB"), `${lang}：增益提示带本地化读数`);
            run.check(
                resultText.includes(words["phrase.measure.outside"]) &&
                    resultText.includes(words["phrase.measure.inside"]),
                `${lang}：指针包含供读屏使用的容差状态`,
            );
            await show(lang, "refReady");
            for (const reason of ["mismatch", "insufficient-points", "changed-during", "interrupted"]) {
                await page.eval(`${mock}.mutate(s => Object.assign(s.phrase, {
                    status: "invalid", refError: ${JSON.stringify(reason === "interrupted" ? "none" : reason)},
                    invalidReason: ${JSON.stringify(reason === "interrupted" ? "overflow" : "none")}
                }))`);
                run.eq(
                    await page.eval(`${q(".phr__notice")}?.textContent`),
                    words[`phrase.error.${reason}`],
                    `${lang}：失败原因 ${reason}`,
                );
                run.eq(
                    await page.eval(`${part("phrase-start")}?.textContent`),
                    words["phrase.read-once"],
                    `${lang}：失败后保留对照入口`,
                );
            }
            await click("phrase-loop");
            await click("phrase-start");
            await page.waitFor(`${part("phrase-stop")}?.disabled === false`);
            run.check(
                await page.eval(`${mock}.calls.some(c => c.name === "startPhraseCheck")`),
                `${lang}：重建失败后仍可循环对照`,
            );

            await show(lang, "unknownInsufficientPoints");
            for (const reason of ["insufficient-points", "missing-measures"]) {
                await page.eval(`${mock}.mutate(s => { s.results.phrase.unknownReason = ${JSON.stringify(reason)}; })`);
                run.eq(
                    await page.eval(`${q(".phr__result h3")}?.textContent`),
                    words[`phrase.result.${reason}`],
                    `${lang}：对照失败原因 ${reason}`,
                );
                run.eq(await page.eval(`!!${q(".phr__pointers")}`), false, `${lang}：测不出时无指针`);
            }
            await show(lang, "buildingRefRound1");
            await click("phrase-back");
            await page.waitFor(`!!${part("report-page")}`);
            run.eq(
                await page.eval(`${mock}.requestInitialState().then(s => s.phrase.mode)`),
                "none",
                `${lang}：离页取消建参考`,
            );

            await show(lang, "noRef");
            await page.eval(`${mock}.mutate(s => { s.connect.signalState = "no-callback"; })`);
            run.eq(await button("phrase-start"), false, `${lang}：没有信号时不能开始`);
            run.check(
                await page.eval(
                    `!!${q("#phrase-why")}?.textContent && ${part("phrase-start")}.getAttribute("aria-describedby") === "phrase-why"`,
                ),
                `${lang}：开始按钮说明禁用原因`,
            );
            await show(lang, "noRef");
            await page.eval(`${part("phrase-start")}.click(); ${part("phrase-back")}.click()`);
            await page.waitFor(`!!${part("report-page")}`);
            run.eq(
                await page.eval(`${mock}.requestInitialState().then(s => s.phrase.mode)`),
                "none",
                `${lang}：命令在路上也能离页`,
            );
            await show(lang, "noRef");
            await click("phrase-start");
            await page.waitFor(`${part("phrase-progress")}?.dataset.phase === "silence"`);
            await page.eval(`window.cancelBeforeTick = ${part("phrase-cancel")};
                window.countdownBeforeTick = ${part("phrase-countdown")}?.firstChild;
                window.countdownTextBeforeTick = window.countdownBeforeTick?.data;
                ${mock}.sim.advance(1.2); ${mock}.sim.advance(1)`);
            run.check(
                await page.eval(`window.cancelBeforeTick === ${part("phrase-cancel")}`),
                `${lang}：倒计时保留取消按钮`,
            );
            run.check(
                await page.eval(`window.countdownBeforeTick === ${part("phrase-countdown")}?.firstChild
                    && window.countdownBeforeTick?.data !== window.countdownTextBeforeTick`),
                `${lang}：倒数就地修改文本节点`,
            );
            await click("phrase-cancel");
            await page.waitFor(`${part("phrase-start")}?.disabled === false`);
            await click("phrase-start");
            await page.waitFor(`${part("phrase-progress")}?.dataset.phase === "silence"`);
            run.eq(await button("phrase-end"), null, `${lang}：安静段没有结束按钮`);
            await page.eval(`${mock}.sim.advance(Infinity)`);
            await page.waitFor(`!!${part("phrase-end")}`);
            run.eq(await button("phrase-end"), false, `${lang}：未收够不可点`);
            await page.eval(`${mock}.sim.advance(2)`);
            await page.waitFor(`${part("phrase-end")}?.disabled === false`);
            await click("phrase-end");
            await page.waitFor(`${part("phrase-progress")}?.dataset.round === "2"`);
            await page.eval(`${mock}.sim.advance(Infinity); ${mock}.sim.advance(Infinity)`);
            await page.waitFor(`!!${part("phrase-ready")}`);
            await click("phrase-start");
            await page.waitFor(`${part("phrase-stop")}?.disabled === false`);
            await page.eval(`(() => {
                const afterFirst = '[data-part="phrase-progress"][data-round="2"]';
                window.phraseNextRound = false;
                new MutationObserver(records => {
                    window.phraseNextRound ||= records.some(r => [...r.addedNodes].some(
                        n => n.matches?.(afterFirst) || n.querySelector?.(afterFirst)
                    ));
                }).observe(${q(".main")}, { subtree: true, childList: true });
            })()`);
            await page.eval(`${mock}.sim.advance(Infinity); ${mock}.sim.advance(Infinity)`);
            await page.waitFor(`${mock}.calls.some(c => c.name === "stopPhraseLoop") && !${part("phrase-stop")}`);
            run.eq(await page.eval(`${part("phrase-result")}.dataset.take`), "1", `${lang}：读一遍后自动停止`);
            run.eq(await page.eval("window.phraseNextRound"), false, `${lang}：单遍结束不闪下一遍进度`);
            await click("phrase-start");
            await page.waitFor(`${part("phrase-stop")}?.disabled === false`);
            await page.eval(`${mock}.sim.advance(1); ${mock}.sim.advance(1)`);
            run.eq(
                await page.eval(`${mock}.calls.filter(c => c.name === "stopPhraseLoop").length`),
                1,
                `${lang}：旧循环的第 1 遍不会结束新一轮`,
            );
            await page.eval(`${mock}.sim.advance(Infinity); ${mock}.sim.advance(Infinity)`);
            await page.waitFor(
                `${mock}.calls.filter(c => c.name === "stopPhraseLoop").length === 2 && !${part("phrase-stop")}`,
            );
            await click("phrase-loop");
            await click("phrase-start");
            await page.waitFor(`${part("phrase-stop")}?.disabled === false`);
            await page.eval(`window.phraseLiveBefore = ${part("phrase-live")}`);
            await page.eval(`for (let i = 0; i < 4; i++) ${mock}.sim.advance(Infinity)`);
            await page.waitFor(`${part("phrase-result")}?.dataset.take === "2"`);
            run.eq(await button("phrase-stop"), true, `${lang}：循环第二遍继续采集`);
            run.check(
                await page.eval(
                    `window.phraseLiveBefore === ${part("phrase-live")} && ${part("phrase-live")}.textContent.includes("2")`,
                ),
                `${lang}：播报容器保留并更新遍数`,
            );
            await click("phrase-stop");
            await page.waitFor(`!${part("phrase-stop")}`);
            await page.eval(
                `${mock}.mutate(s => { s.results.phrase.stale = true; s.results.phrase.highDeltaDb = null; })`,
            );
            await page.waitFor(`${part("phrase-result")}?.dataset.tone === "gray"`);
            run.eq(
                await page.eval(`${part("phrase-result")}.querySelectorAll(".phr__needle").length`),
                2,
                `${lang}：缺测高频无指针，过期整卡变灰`,
            );
            await click("phrase-back");
            await page.waitFor(`!!${part("report-page")}`);
            await page.eval(`import("/web-preview/mock/report-fixtures.js").then(({ SCENES }) =>
                ${mock}.mutate(s => Object.assign(s, SCENES.staleGain(), { lang: s.lang, phrase: s.phrase })))`);
            await page.waitFor(`!!${part("phrase-entry")}`);
            run.check(
                await page.eval(`!!${part("phrase-entry")}?.closest('[data-part="changes"]')`),
                `${lang}：灰色报告也有参考句入口`,
            );
            run.check(
                await page.eval(`!!${part("report-phrase")}?.closest('[data-part="fix"]')`),
                `${lang}：有待改项的报告顶部也显示“下一步：录音”`,
            );
            await page.eval(`import("/web-preview/mock/report-fixtures.js").then(({ SCENES }) =>
                ${mock}.mutate(s => Object.assign(s, SCENES.ready(), { lang: s.lang, phrase: s.phrase })))`);
            const referenceEntry = await page.eval(`${part("phrase-entry")}.textContent`);
            await page.eval(`${q('.step[data-step="connect"]')}.click()`);
            await page.waitFor(`${part("phrase-entry")}?.closest('[data-part="connect"]') != null`);
            await page.eval(`Promise.allSettled(${q(".stk__track")}.getAnimations().map(a => a.finished))`);
            run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：连接页带入口时不压字`);
            run.eq(
                await page.eval(`${part("phrase-entry")}.textContent`),
                referenceEntry,
                `${lang}：报告和连接的对照入口`,
            );
            await click("phrase-entry");
            await page.waitFor(`!!${part("phrase-delete")}`);
            await click("phrase-rebuild");
            run.eq(await button("phrase-start"), true, `${lang}：重建准备页`);
            await click("phrase-start");
            await page.waitFor(`!!${part("phrase-cancel")}`);
            await page.waitFor(`${part("phrase-cancel")}?.disabled === false`);
            await click("phrase-cancel");
            await page.waitFor(`${part("phrase-delete")}?.disabled === false`);
            await click("phrase-delete");
            run.eq(await button("phrase-confirm-delete"), true, `${lang}：删除先确认`);
            await click("phrase-cancel-delete");
            run.eq(await button("phrase-confirm-delete"), null, `${lang}：撤销删除`);
            await click("phrase-delete");
            await click("phrase-confirm-delete");
            await page.waitFor(`!${part("phrase-delete")}`);
            run.eq(await button("phrase-start"), true, `${lang}：删除后可重新建立`);
            // 报告结论是“可以开始录音了”且无参考时，不显示“建议先按报告改好”的提示
            run.eq(await page.eval(`!!${part("phrase-report-hint")}`), false, `${lang}：报告可录时不显示待改提示`);
            await click("phrase-back");
            await page.waitFor(`!!${part("report-page")}`);
            run.eq(await page.eval(`!!${part("phrase-entry")}`), false, `${lang}：删除参考后不显示“参考句对照”入口`);
            run.check(await page.eval(`!!${part("report-phrase")}`), `${lang}：报告顶部始终显示“下一步：录音”`);
            await page.eval(`import("/web-preview/mock/report-fixtures.js").then(({ SCENES }) =>
                ${mock}.mutate(s => Object.assign(s, SCENES.veryBoomy(), { lang: s.lang, phrase: s.phrase })))`);
            await page.waitFor(`!!${part("report-phrase")}`);
            await click("report-phrase");
            await page.waitFor(`!!${part("phrase-page")}`);
            run.check(
                (await page.eval(`${part("phrase-report-hint")}?.textContent`)) ===
                    phraseWords[lang]["phrase.report-hint"],
                `${lang}：从有待改项的报告进录音页时显示待改提示`,
            );
            run.eq(await button("phrase-start"), true, `${lang}：有待改提示时建参考按钮仍可点`);
            run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：录音页带待改提示不裁字、不压字`);
        }
    } finally {
        await browser.close();
        server.close();
    }
}
run.finish();

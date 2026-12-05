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
const checkKeys = [
    "phrase.checks.legend",
    "phrase.preset.speech",
    "phrase.preset.singing",
    "phrase.preset.custom",
    "phrase.measure.distance",
    "phrase.measure.alpha",
    "phrase.check.pass",
    "phrase.check.fail",
    "phrase.check.unknown",
    "phrase.check.limit",
    "phrase.check.distance-reading",
    "phrase.check.rate-limit",
];
for (const [lang, words] of Object.entries(phraseWords)) {
    run.eq(
        checkKeys.filter((key) => !words[key]),
        [],
        `${lang}：确认项文案齐全`,
    );
}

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
        const rmPart = (name) => q(`#remote [data-part="${name}"]`);
        const rmVisible = () => page.eval(`${q("#shell")}?.getAttribute("data-remote") === "1"`);
        const show = async (lang, scene) => {
            const running = PHRASE_SCENES[scene]().phrase.status === "running";
            await page.goto(`${server.url}/web-preview/index.html?lang=${lang}&scene=${scene}`);
            await page.waitFor(running ? `!!${q('#remote .rm[data-step="phrase"]')}` : `!!${part("phrase-page")}`);
        };
        for (const [lang, sentence] of Object.entries({
            zh: "她拍拍手，悄悄说：四十只兔子跑上山坡。",
            en: "She claps her hands and whispers: forty rabbits run up the hill.",
            fr: "Elle tape dans ses mains et chuchote\u202f: quarante lapins montent la colline.",
        })) {
            const words = phraseWords[lang];
            const fmtRoundOf = (n, total) => words["phrase.round-of"].replace("{n}", n).replace("{total}", total);
            const fmtRound = (n) => words["phrase.round"].replace("{n}", n);
            for (const [scene, snapshot] of scenes) {
                const { phrase, results, live } = snapshot();
                await show(lang, scene);
                const label = `${lang} ${scene}`;
                const ref = phrase.mode === "reference" || !phrase.hasReference;
                const running = phrase.status === "running";
                if (running) {
                    run.eq(await rmVisible(), true, `${label}：运行时显示大字画面`);
                    run.eq(
                        await page.eval(`${rmPart("cmd")}.textContent`),
                        words["phrase.rm.cmd"],
                        `${label}：大字标题`,
                    );
                    run.eq(await page.eval(`${rmPart("words")}.textContent`), sentence, `${label}：大字例句`);
                    run.eq(
                        await page.eval(`${rmPart("keep")}.textContent`),
                        words[phrase.mode === "reference" ? "phrase.rm.ref-hint" : "phrase.rm.check-hint"],
                        `${label}：一致性与勿动增益提示`,
                    );
                    run.eq(
                        await page.eval(`${rmPart("aux")}.textContent`),
                        phrase.mode === "reference" ? fmtRoundOf(live.round, live.rounds) : fmtRound(live.round),
                        `${label}：大字遍数`,
                    );
                    run.eq(await page.eval(`!!${rmPart("bar")}`), true, `${label}：大字电平表`);
                    run.eq(
                        await page.eval(`${rmPart("end")}.textContent`),
                        words["phrase.end"],
                        `${label}：完成按钮文案`,
                    );
                    run.eq(
                        await page.eval(`${rmPart("end")}.getAttribute("aria-disabled")`),
                        live.canEnd ? "false" : "true",
                        `${label}：完成按钮可点状态`,
                    );
                    run.eq(await page.eval(`!!${rmPart("cancel")}`), true, `${label}：取消按钮`);
                    run.eq(
                        await page.eval(`!!${rmPart("stop")}`),
                        phrase.mode === "compare",
                        `${label}：仅对照时显示停止对照按钮`,
                    );
                    run.eq(await page.eval(`!!${part("phrase-countdown")}`), false, `${label}：无安静倒计时`);
                    run.eq(await pageLayoutProblems(page, doc, win), [], `${label}：大字画面不裁字、不压字`);
                    await checkLegibility(run, page, doc, label, { monoText: false });
                    continue;
                }
                run.eq(await rmVisible(), false, `${label}：非运行时回到录音页`);
                run.eq(await page.eval(`${part("phrase-sentence")}.textContent`), sentence, `${label}：固定句`);
                const pageText = await page.eval(`${part("phrase-page")}.textContent`);
                if (scene === "noRef" || scene === "refReady")
                    run.check(pageText.includes(words["phrase.language-note"]), `${label}：切换语言需重建参考`);
                run.eq(await page.eval(`!!${part("phrase-countdown")}`), false, `${label}：页面无安静倒计时`);
                run.eq(await page.eval(`!!${part("phrase-progress")}`), false, `${label}：页面无旧进度卡`);
                run.check(
                    !pageText.includes("检查增益旋钮") &&
                        !pageText.includes("Check the gain knob") &&
                        !pageText.includes("Vérifiez le bouton de gain") &&
                        !pageText.includes("底噪与参考差距较大"),
                    `${label}：页面不再出现增益提示与底噪超容差`,
                );
                run.eq(await button("phrase-start"), true, `${label}：开始`);
                run.eq(await button("phrase-delete"), ref ? null : true, `${label}：删除`);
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
                // 一项都还没测时报告里没有待改项，不提示“先按报告改好”
                if (scene === "noRef")
                    run.eq(
                        await page.eval(`!!${part("phrase-report-hint")}`),
                        false,
                        `${label}：还没测过时不显示先按报告改好的提示`,
                    );
                run.eq(await pageLayoutProblems(page, doc, win), [], `${label}：不裁字、不压字`);
                await checkLegibility(run, page, doc, label, { monoText: false });
            }

            await show(lang, "different");
            await page.eval(`${mock}.mutate(s => {
                s.results.phrase.alphaDeltaDb = 10;
                s.results.phrase.checkStatuses[4] = "fail";
                s.results.phrase.rate = 1.076;
            })`);
            run.eq(
                await page.eval(`${q('[data-part="phrase-details"] [data-measure="rate"] dd')}.textContent`),
                lang === "fr" ? "108\u00a0%" : "108%",
                `${lang}：语速显示为取整后的百分比`,
            );
            const resultText = await page.eval(`${part("phrase-result")}.textContent`);
            run.check(
                resultText.includes(words["phrase.measure.alpha"]) &&
                    resultText.includes(words["phrase.action.try-again"]),
                `${lang}：列出音色和再试提示`,
            );
            run.check(
                resultText.includes(words["phrase.check.fail"]) && resultText.includes(words["phrase.check.pass"]),
                `${lang}：逐项显示通过和不通过`,
            );
            await click("phrase-preset-singing");
            await page.waitFor(part("phrase-preset-singing") + '.getAttribute("aria-pressed") === "true"');
            run.eq(
                await page.eval(part("phrase-result") + ".querySelector('h3').textContent"),
                words["phrase.result.consistent"],
                lang + "：唱歌预设立即重判旧结果",
            );
            run.eq(await page.eval(part("phrase-result") + ".dataset.take"), "1", lang + "：重判仍是同一遍");
            run.eq(await page.eval(part("phrase-check-level") + ".checked"), false, lang + "：唱歌不检查音量");
            run.eq(
                await page.eval("!!" + q('[data-part="phrase-details"] [data-measure="level"]')),
                true,
                lang + "：音量放在详细读数",
            );
            await click("phrase-check-high");
            await page.waitFor(part("phrase-preset-custom") + ".textContent !== ''");
            run.eq(
                await page.eval(part("phrase-preset-custom") + ".textContent"),
                words["phrase.preset.custom"],
                lang + "：改单项后显示自定义",
            );
            run.eq(
                await page.eval(part("phrase-check-distance") + '.getAttribute("aria-disabled")'),
                "true",
                lang + "：最后一项锁定",
            );
            await click("phrase-check-distance");
            run.eq(await page.eval(part("phrase-check-distance") + ".checked"), true, lang + "：最后一项无法取消");
            await page.eval(part("phrase-check-distance") + ".focus()");
            for (const type of ["keyDown", "keyUp"])
                await page.send("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
            run.eq(await page.eval(part("phrase-check-distance") + ".checked"), true, lang + "：空格无法取消最后一项");
            await click("phrase-preset-speech");
            await page.waitFor(part("phrase-preset-speech") + '.getAttribute("aria-pressed") === "true"');
            run.eq(
                await page.eval(part("phrase-result") + ".querySelector('h3').textContent"),
                words["phrase.result.different"],
                lang + "：切回说话，恢复音量判定",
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
            await page.waitFor(`!!${rmPart("stop")}`);
            run.eq(
                await page.eval(`${mock}.setPhraseChecks(["high"])`),
                { ok: false, reason: "busy" },
                `${lang}：录音时拒绝更改`,
            );
            run.eq(
                await page.eval(`${mock}.setPhraseChecks([])`),
                { ok: false, reason: "bad-arg" },
                `${lang}：桥拒绝空勾选`,
            );
            run.check(
                await page.eval(`${mock}.calls.some(c => c.name === "startPhraseCheck")`),
                `${lang}：重建失败后仍可循环对照`,
            );
            await page.eval(`${rmPart("cancel")}.click()`);
            await page.waitFor(`!!${part("phrase-page")} && ${q("#shell")}.getAttribute("data-remote") === "0"`);

            await show(lang, "unknownInsufficientPoints");
            for (const reason of ["insufficient-points", "missing-measures"]) {
                await page.eval(`${mock}.mutate(s => { s.results.phrase.unknownReason = ${JSON.stringify(reason)}; })`);
                run.eq(
                    await page.eval(`${q(".phr__result h3")}?.textContent`),
                    words[`phrase.result.${reason}`],
                    `${lang}：对照失败原因 ${reason}`,
                );
                run.eq(await page.eval(`!!${q(".phr__track")}`), false, `${lang}：测不出时无指针`);
            }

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

            // 建参考：大字画面出现、遍数与提示正确、未收够时完成不可点、收够可点、取消与完成回录音页且无绿色成功屏
            await show(lang, "noRef");
            await click("phrase-start");
            await page.waitFor(`!!${q('#remote .rm[data-step="phrase"][data-struct="phrase:reference"]')}`);
            run.eq(await page.eval(`${rmPart("aux")}.textContent`), fmtRoundOf(1, 2), `${lang}：建参考第 1 遍大字遍数`);
            run.eq(
                await page.eval(`${rmPart("keep")}.textContent`),
                words["phrase.rm.ref-hint"],
                `${lang}：建参考大字提示`,
            );
            run.eq(
                await page.eval(`${doc}.activeElement === ${rmPart("end")}`),
                true,
                `${lang}：大字画面自动聚焦完成按钮`,
            );
            run.eq(
                await page.eval(`${rmPart("end")}.getAttribute("aria-disabled")`),
                "true",
                `${lang}：未收够时完成按钮不可点`,
            );
            await page.eval(`${rmPart("cancel")}.click()`);
            await page.waitFor(
                `${q("#shell")}.getAttribute("data-remote") === "0" && ${part("phrase-start")}?.disabled === false`,
            );

            await click("phrase-start");
            await page.waitFor(`!!${q('#remote .rm[data-step="phrase"][data-struct="phrase:reference"]')}`);
            await page.eval(`(() => {
                window.seenGreenSuccess = false;
                new MutationObserver(() => {
                    if (${q('#remote .rm[data-rtone="green"]')}) window.seenGreenSuccess = true;
                }).observe(${q("#remote")}, { subtree: true, childList: true, attributes: true });
            })()`);
            await page.eval(`${mock}.sim.advance(2)`);
            await page.waitFor(`${rmPart("end")}?.getAttribute("aria-disabled") === "false"`);
            await page.eval(`${rmPart("end")}.click()`);
            await page.waitFor(`${rmPart("aux")}?.textContent === ${JSON.stringify(fmtRoundOf(2, 2))}`);
            await page.eval(`${mock}.sim.advance(Infinity)`);
            await page.waitFor(`${q("#shell")}.getAttribute("data-remote") === "0" && !!${part("phrase-ready")}`);
            run.eq(await page.eval("window.seenGreenSuccess"), false, `${lang}：建参考结束不出现流程成功屏`);

            // 单次对照：大字画面出现、遍数与提示正确、结束后回到录音页显示结果卡且不闪第 2 遍
            await click("phrase-start");
            await page.waitFor(`!!${q('#remote .rm[data-step="phrase"][data-struct="phrase:compare"]')}`);
            run.eq(await page.eval(`${rmPart("aux")}.textContent`), fmtRound(1), `${lang}：单次对照第 1 遍大字遍数`);
            run.eq(
                await page.eval(`${rmPart("keep")}.textContent`),
                words["phrase.rm.check-hint"],
                `${lang}：对照大字提示`,
            );
            run.eq(await page.eval(`!!${rmPart("stop")}`), true, `${lang}：单次对照大字画面有停止对照按钮`);
            await page.eval(`(() => {
                const round2 = ${JSON.stringify(fmtRound(2))};
                window.phraseNextRound = false;
                new MutationObserver(() => {
                    if (${rmPart("aux")}?.textContent === round2) window.phraseNextRound = true;
                }).observe(${q("#remote")}, { subtree: true, childList: true, characterData: true });
            })()`);
            await page.eval(`${mock}.sim.advance(Infinity)`);
            await page.waitFor(
                `${mock}.calls.some(c => c.name === "stopPhraseLoop") && ${q("#shell")}.getAttribute("data-remote") === "0" && !!${part("phrase-result")}`,
            );
            run.eq(
                await page.eval(`${part("phrase-result")}.dataset.take`),
                "1",
                `${lang}：读一遍后自动停止并回结果卡`,
            );
            run.eq(await page.eval("window.phraseNextRound"), false, `${lang}：单遍结束不闪下一遍`);
            run.eq(await page.eval("window.seenGreenSuccess"), false, `${lang}：单次对照结束不出现流程成功屏`);

            // 新一轮单次对照：旧循环结果不会提前结束新一轮；取消回到录音页保留旧结果
            await click("phrase-start");
            await page.waitFor(`!!${q('#remote .rm[data-step="phrase"][data-struct="phrase:compare"]')}`);
            await page.eval(`${mock}.sim.advance(1)`);
            run.eq(
                await page.eval(`${mock}.calls.filter(c => c.name === "stopPhraseLoop").length`),
                1,
                `${lang}：旧循环的第 1 遍不会结束新一轮`,
            );
            await page.eval(`${rmPart("cancel")}.click()`);
            await page.waitFor(`${q("#shell")}.getAttribute("data-remote") === "0" && !!${part("phrase-result")}`);
            run.eq(await page.eval(`${part("phrase-result")}.dataset.take`), "1", `${lang}：对照中途取消保留旧结果`);

            // 循环对照：大字画面持续显示遍数、播报容器更新、停止对照后回录音页看最新结果
            await click("phrase-loop");
            await click("phrase-start");
            await page.waitFor(`!!${q('#remote .rm[data-step="phrase"][data-struct="phrase:compare"]')}`);
            await page.eval(`window.phraseLiveBefore = ${part("phrase-live")}`);
            await page.eval(`${mock}.sim.advance(Infinity); ${mock}.sim.advance(Infinity)`);
            await page.waitFor(`${rmPart("aux")}?.textContent === ${JSON.stringify(fmtRound(3))}`);
            run.check(
                await page.eval(
                    `window.phraseLiveBefore === ${part("phrase-live")} && ${part("phrase-live")}.textContent.includes("2")`,
                ),
                `${lang}：循环对照期间播报容器保留并更新遍数`,
            );
            await page.eval(`${rmPart("stop")}.click()`);
            await page.waitFor(
                `${q("#shell")}.getAttribute("data-remote") === "0" && ${part("phrase-result")}?.dataset.take === "2"`,
            );
            run.eq(await page.eval("window.seenGreenSuccess"), false, `${lang}：停止循环不出现流程成功屏`);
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
            await page.waitFor(`!!${rmPart("cancel")}`);
            await page.eval(`${rmPart("cancel")}.click()`);
            await page.waitFor(
                `${q("#shell")}.getAttribute("data-remote") === "0" && ${part("phrase-delete")}?.disabled === false`,
            );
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

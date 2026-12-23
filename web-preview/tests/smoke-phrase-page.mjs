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
import { ENUM_PHRASE_CHECK_ITEM } from "../../web/shared/bridge-api.js";
import { PHRASE_PRESETS } from "../../web/app/phrase/phrase-core.js";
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
    "phrase.check.pending",
    "phrase.check.distance-reading",
    "phrase.tip.actual",
    "phrase.tip.range",
    "phrase.tip.span",
    "phrase.tip.threshold",
    "phrase.tip.distance-rule",
    "phrase.axis.level",
    "phrase.axis.low",
    "phrase.legend.level-only",
];
// 远近标尺端头不再标“近”“远”（方向由结果卡顶上的提示和标尺颜色说），两个词条已删
const retiredKeys = ["phrase.loop-start", "phrase.rm.cmd", "phrase.chart.closer", "phrase.chart.farther"];
for (const [lang, words] of Object.entries(phraseWords)) {
    run.eq(
        checkKeys.filter((key) => !words[key]),
        [],
        `${lang}：确认项文案齐全`,
    );
    run.eq(
        retiredKeys.filter((key) => key in words),
        [],
        `${lang}：旧循环入口、通用口令与标尺端头词条已删`,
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
        // 直接读浏览器算出的名称和描述，避免只核对可见文字而漏掉两行粘在一起的读屏名称。
        const startAccessibility = async () => {
            const { result } = await page.send("Runtime.evaluate", { expression: part("phrase-start") });
            const { nodes } = await page.send("Accessibility.getPartialAXTree", {
                objectId: result.objectId,
                fetchRelatives: false,
            });
            return [nodes[0].name?.value, nodes[0].description?.value];
        };
        // 可用 = 没有原生禁用，也没挂 aria-disabled（命令在路上时按钮只挂 aria-disabled、点了不发命令）
        const button = (name) =>
            page.eval(
                `${part(name)} ? !${part(name)}.disabled && ${part(name)}.getAttribute("aria-disabled") !== "true" : null`,
            );
        const rmPart = (name) => q(`#remote [data-part="${name}"]`);
        const rmVisible = () => page.eval(`${q("#shell")}?.getAttribute("data-remote") === "1"`);
        const pressed = (name) => page.eval(`${part(name)}.getAttribute("aria-pressed")`);
        const tipOf = (id) => q(`#phrase-${id}-tip`);
        const tipShown = (id) => `getComputedStyle(${tipOf(id)}).opacity === "1"`;
        // 浮层与评估项那排开关在竖直方向上不重叠（浮层不盖住开关）
        const tipClearOfToggles = (id) =>
            page.eval(`(() => {
                const t = ${tipOf(id)}.getBoundingClientRect();
                const g = ${q(".phr__toggles")}.getBoundingClientRect();
                return t.bottom <= g.top || t.top >= g.bottom;
            })()`);
        // 真的把鼠标移到元素上（:hover 只认真实的指针位置，派发 mouseover 事件不算）。
        // 只滚录音页自己的滚动区，不用 scrollIntoView：它会连外壳一起滚，页眉被滚出窗口
        const hoverPart = async (name) => {
            const [x, y] = await page.eval(`(() => {
                const f = document.getElementById("frame").getBoundingClientRect();
                const e = ${part(name)};
                const p = e.closest(".phr");
                const pb = p.getBoundingClientRect();
                p.scrollTop += e.getBoundingClientRect().top - pb.top - p.clientHeight / 2;
                const b = e.getBoundingClientRect();
                return [f.x + b.x + b.width * 0.3, f.y + b.y + b.height / 2];
            })()`);
            await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        };
        // 收尾把指针挪开，免得后面的场景里有一行一直悬停着、浮层盖住别的字
        const hoverAway = () => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
        const pressKey = async (key, code, vk, modifiers = 0) => {
            for (const type of ["keyDown", "keyUp"])
                await page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers });
        };
        const show = async (lang, scene) => {
            const running = PHRASE_SCENES[scene]().phrase.status === "running";
            await page.openPreview(`${server.url}/web-preview/index.html?lang=${lang}&scene=${scene}`);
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
                        words[ref ? "phrase.rm.cmd.ref" : "phrase.rm.cmd.check"],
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
                        `${label}：仅对照时显示停止检查按钮`,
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
                if (scene === "noRef" || scene === "refReady" || results.phrase) {
                    const name =
                        words[ref ? "phrase.build" : results.phrase ? "phrase.check-again" : "phrase.read-once"];
                    const cap = words[ref ? "phrase.build.cap" : "phrase.check.cap"];
                    run.eq(
                        await page.eval(
                            `[${q(".phr-go__label")}.textContent, ${q(".phr-go__cap")}.textContent, ${part("phrase-loop")}?.textContent ?? null]`,
                        ),
                        [name, cap, ref ? null : words["phrase.loop"]],
                        label + "：主按钮、遍数说明与连续检查",
                    );
                    run.eq(await startAccessibility(), [name, cap], label + "：主按钮只用标签作名称，遍数说明作描述");
                    // 醒目样式只留在录音页：紫粉渐变底、白字、一圈白光、前面一个三角，按钮比别的页高
                    run.eq(
                        await page.eval(`(() => {
                            const go = ${part("phrase-start")};
                            const s = getComputedStyle(go);
                            const probe = ${doc}.createElement("i");
                            probe.style.backgroundImage = "var(--acc-cta-strong-grad)";
                            probe.style.boxShadow = "var(--acc-cta-ring)";
                            go.append(probe);
                            const want = getComputedStyle(probe);
                            const got = [s.backgroundImage.includes("gradient") && s.backgroundImage === want.backgroundImage,
                                s.boxShadow !== "none" && s.boxShadow === want.boxShadow, s.color, s.minHeight,
                                getComputedStyle(go, "::before").borderLeftWidth];
                            probe.remove();
                            return got;
                        })()`),
                        [true, true, "rgb(255, 255, 255)", "56px", "12px"],
                        label + "：主按钮是醒目样式",
                    );
                }
                if (scene === "refReady") {
                    run.check(
                        await page.eval(`${part("phrase-ready")}.matches("p:not([role]):not([aria-live])")`),
                        label + "：就绪提示是普通段落，重绘时不重复播报",
                    );
                    run.eq(
                        await page.eval(
                            `[${q(".phr-status:has(svg) + .phr__controls")}?.previousElementSibling.textContent, !!${q(".phr__controls > .phr__manage:last-child")}]`,
                        ),
                        [words["phrase.ready"], true],
                        label + "：状态在按钮上方，管理按钮排在行末",
                    );
                }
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

            // 旧工程里存着没有语速的说话勾选：照存的显示成自定义，不替用户点亮语速；没选的语速列在详细读数里
            await show(lang, "different");
            await page.eval(`${mock}.mutate(s => {
                s.phrase.checks = s.phrase.checks.filter((id) => id !== "rate");
                s.results.phrase.checkStatuses[6] = "unchecked";
                s.results.phrase.alphaDeltaDb = 10;
                s.results.phrase.checkStatuses[4] = "fail";
                s.results.phrase.rate = 1.076;
            })`);
            run.eq(
                [
                    await page.eval(`${part("phrase-preset-custom")}.textContent`),
                    await pressed("phrase-preset-speech"),
                    await pressed("phrase-check-rate"),
                    await page.eval(`${mock}.calls.filter(c => c.name === "setPhraseChecks").length`),
                ],
                [words["phrase.preset.custom"], "false", "false", 0],
                lang + "：旧工程存的六项显示成自定义，语速仍是灭的，页面不改写勾选",
            );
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
            run.eq(await pressed("phrase-check-level"), "false", lang + "：唱歌不检查音量");
            run.eq(
                await page.eval("!!" + q('[data-part="phrase-details"] [data-measure="level"]')),
                true,
                lang + "：音量放在详细读数",
            );
            // 唱歌只剩远近与高频，远近是第一行：它上面只有卡头，浮层往下开，不越过卡片盖住评估项开关
            await hoverPart("phrase-row-distance");
            await page.waitFor(tipShown("distance"));
            run.check(
                await page.eval(
                    `${tipOf("distance")}.getBoundingClientRect().top >= ${part("phrase-row-distance")}.getBoundingClientRect().bottom`,
                ),
                lang + "：第一行的浮层往下开",
            );
            run.check(await tipClearOfToggles("distance"), lang + "：第一行的浮层不盖住评估项开关");
            run.eq(
                await pageLayoutProblems(page, doc, win, { ignoreCovered: true, ignoreOverlap: true }),
                [],
                lang + "：第一行往下开的浮层不裁字、不出界",
            );
            await hoverAway();
            await page.waitFor(`getComputedStyle(${tipOf("distance")}).opacity === "0"`);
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
            run.check(
                await page.eval(
                    `${part("phrase-check-distance")}.dataset.locked === "1" && !!${part("phrase-check-distance")}.querySelector(".phr__lock")`,
                ),
                lang + "：最后一项显示小锁",
            );
            run.eq(
                await page.eval(
                    `(() => { const others = [...${doc}.querySelectorAll(".phr__toggle")].filter(b => b !== ${part("phrase-check-distance")}); return [others.length > 0, others.filter(b => b.hasAttribute("data-locked") || !!b.querySelector(".phr__lock")).length]; })()`,
                ),
                [true, 0],
                lang + "：没锁的按钮不带 data-locked 属性、没有小锁（样式只认锁住的那个）",
            );
            // 锁住的最后一项：仍是亮着的白玻璃底，但不画渐变描边环（::before），改成虚线边；熄灭的也没有环。读计算样式，不改页面
            const ringOf = (sel) => `${doc}.defaultView.getComputedStyle(${sel}, "::before").content !== "none"`;
            run.eq(
                await page.eval(`[
                    ${ringOf(part("phrase-check-distance"))},
                    ${doc}.defaultView.getComputedStyle(${part("phrase-check-distance")}).borderTopStyle,
                    ${doc}.defaultView.getComputedStyle(${part("phrase-check-distance")}).backgroundColor,
                    ${ringOf(q('.phr__toggle[aria-pressed="false"]'))},
                ]`),
                [false, "dashed", "rgba(255, 255, 255, 0.72)", false],
                lang + "：锁住的最后一项是白玻璃底加虚线边、没有描边环；熄灭的没有环",
            );
            const setCalls = `${mock}.calls.filter(c => c.name === "setPhraseChecks").length`;
            const callsBeforeLocked = await page.eval(setCalls);
            await click("phrase-check-distance");
            run.eq(await pressed("phrase-check-distance"), "true", lang + "：最后一项无法熄灭");
            await page.eval(part("phrase-check-distance") + ".focus()");
            await pressKey(" ", "Space", 32);
            await pressKey("Enter", "Enter", 13);
            run.eq(await pressed("phrase-check-distance"), "true", lang + "：空格与回车也无法熄灭最后一项");
            run.eq(await page.eval(setCalls), callsBeforeLocked, lang + "：点锁住的最后一项不发命令");
            await click("phrase-preset-speech");
            await page.waitFor(part("phrase-preset-speech") + '.getAttribute("aria-pressed") === "true"');
            run.eq(
                await page.eval(part("phrase-result") + ".querySelector('h3').textContent"),
                words["phrase.result.different"],
                lang + "：切回说话，恢复音量判定",
            );
            // 亮着的开关与分段钮同一套样子：白玻璃底、深紫字、渐变描边环
            run.eq(
                await page.eval(
                    `[${part("phrase-preset-speech")}, ${q('.phr__toggle[aria-pressed="true"]')}].map((b) => {
                        const cs = ${doc}.defaultView.getComputedStyle(b);
                        return [${doc}.defaultView.getComputedStyle(b, "::before").content !== "none", cs.color, cs.backgroundColor];
                    })`,
                ),
                Array.from({ length: 2 }, () => [true, "rgb(76, 68, 120)", "rgba(255, 255, 255, 0.72)"]),
                lang + "：亮着的分段钮与开关是白玻璃底、深紫字加渐变描边环",
            );

            // 评估项是七个开关按钮：亮灭只看 aria-pressed；说话与唱歌是一组分段按钮；自定义是只读标记
            run.eq(
                await page.eval(
                    `[...${doc}.querySelectorAll('[data-part^="phrase-check-"]')].map(b => [b.dataset.part, b.tagName, b.type, b.getAttribute("aria-pressed")])`,
                ),
                ENUM_PHRASE_CHECK_ITEM.map((id) => [
                    "phrase-check-" + id,
                    "BUTTON",
                    "button",
                    PHRASE_PRESETS.speech.includes(id) ? "true" : "false",
                ]),
                lang + "：评估项是七个开关按钮，说话预设点亮全部七项",
            );
            run.check(
                await page.eval(
                    `${part("phrase-checks")}.tagName === "FIELDSET" && ${part("phrase-checks")}.querySelector("legend")?.textContent === ${JSON.stringify(words["phrase.checks.legend"])}`,
                ),
                lang + "：评估项保留 fieldset 与 legend",
            );
            run.eq(
                await page.eval(
                    `[...${q(".phr__seg")}.children].map(b => [b.dataset.part, b.getAttribute("aria-pressed")])`,
                ),
                [
                    ["phrase-preset-speech", "true"],
                    ["phrase-preset-singing", "false"],
                ],
                lang + "：说话与唱歌是一组分段按钮",
            );
            run.eq(
                await page.eval(`getComputedStyle(${part("phrase-preset-custom")}).display`),
                "none",
                lang + "：等于预设时自定义标记不占位",
            );
            await click("phrase-check-rate");
            await page.waitFor(`${part("phrase-check-rate")}.getAttribute("aria-pressed") === "false"`);
            run.eq(
                [await pressed("phrase-preset-speech"), await pressed("phrase-preset-singing")],
                ["false", "false"],
                lang + "：熄灭语速后两个预设都熄灭",
            );
            run.check(
                await page.eval(
                    `${part("phrase-preset-custom")}.textContent === ${JSON.stringify(words["phrase.preset.custom"])} && getComputedStyle(${part("phrase-preset-custom")}).display !== "none" && !!${part("phrase-preset-custom")}.querySelector(".phr__custom-dot") && ${part("phrase-preset-custom")}.getAttribute("role") === "status"`,
                ),
                lang + "：自定义标记出现，带小圆点，仍是 status",
            );
            await click("phrase-check-rate");
            await page.waitFor(`${part("phrase-check-rate")}.getAttribute("aria-pressed") === "true"`);
            run.eq(
                [await page.eval(`${part("phrase-preset-custom")}.textContent`), await pressed("phrase-preset-speech")],
                ["", "true"],
                lang + "：点亮语速回到说话预设，自定义标记消失",
            );

            // 命令在路上（回执未到）：所有开关挂 aria-disabled，点了不再发命令；回执到了恢复
            await page.eval(`(() => {
                const m = ${mock};
                const orig = m.setPhraseChecks;
                window.__phraseCalls = 0;
                m.setPhraseChecks = (...a) => {
                    window.__phraseCalls++;
                    return new Promise((resolve) => {
                        window.__phraseRelease = () => {
                            m.setPhraseChecks = orig;
                            resolve(orig.apply(m, a));
                        };
                    });
                };
            })()`);
            const toggles = `[...${doc}.querySelectorAll('[data-part^="phrase-check-"], .phr__seg-btn')]`;
            await click("phrase-check-rate");
            await page.waitFor(`${toggles}.every(b => b.getAttribute("aria-disabled") === "true")`);
            await click("phrase-check-level");
            await click("phrase-preset-singing");
            run.eq(await page.eval("window.__phraseCalls"), 1, lang + "：命令在路上时开关点了不发命令");
            run.eq(
                await page.eval(`${doc}.querySelectorAll(".phr__lock").length`),
                0,
                lang + "：命令在路上不显示小锁（小锁只给最后一项）",
            );
            await page.eval("window.__phraseRelease()");
            await page.waitFor(
                `${part("phrase-check-rate")}.getAttribute("aria-pressed") === "false" && ${toggles}.every(b => !b.hasAttribute("aria-disabled"))`,
            );
            await click("phrase-check-rate");
            await page.waitFor(`${part("phrase-preset-speech")}.getAttribute("aria-pressed") === "true"`);

            // 改评估项或切说话与唱歌时，命令在路上的那一会儿：同一行的单次检查、连续检查、重建和删除
            // 不挂原生 disabled，样子（不透明度、底色、字色、指针）和在途前一样，不会变淡再恢复（看上去闪一下）；
            // 只挂 aria-disabled，点了不发命令、不改状态。回执到了照常可用。
            const steady = ["phrase-start", "phrase-loop", "phrase-rebuild", "phrase-delete"];
            const looks = () =>
                page.eval(`${JSON.stringify(steady)}.map((name) => {
                    const b = ${doc}.querySelector('[data-part="' + name + '"]');
                    const cs = ${doc}.defaultView.getComputedStyle(b);
                    return [name, b.disabled, cs.opacity, cs.backgroundColor, cs.backgroundImage, cs.color, cs.cursor];
                })`);
            const ariaDisabled = () =>
                page.eval(
                    `${JSON.stringify(steady)}.map((name) => ${doc}.querySelector('[data-part="' + name + '"]').getAttribute("aria-disabled"))`,
                );
            const startCalls = `${mock}.calls.filter(c => c.name === "startPhraseCheck" || c.name === "startPhraseRef").length`;
            const before = await looks();
            run.eq(
                before.map(([name, disabled]) => [name, disabled]),
                steady.map((name) => [name, false]),
                lang + "：在途前单次检查、连续检查、重建与删除都可用",
            );
            const startsBefore = await page.eval(startCalls);
            for (const trigger of ["phrase-check-rate", "phrase-preset-singing"]) {
                const what = trigger === "phrase-check-rate" ? "改评估项" : "切说话与唱歌";
                const setsBefore = await page.eval(setCalls);
                await page.eval(`${mock}.holdCall("setPhraseChecks")`);
                await click(trigger);
                // 以开关进入在途态为准（开关本来就只挂 aria-disabled），不拿被测的按钮当等待条件
                await page.waitFor(`${toggles}.every(b => b.getAttribute("aria-disabled") === "true")`);
                run.eq(await page.eval(setCalls), setsBefore + 1, `${lang}：${what}发出一条命令，回执挂起`);
                run.eq(await looks(), before, `${lang}：${what}的命令在路上时，四个按钮不挂原生禁用、样子不变`);
                run.eq(
                    await ariaDisabled(),
                    ["true", "true", "true", "true"],
                    `${lang}：${what}的命令在路上时挂 aria-disabled`,
                );
                const callsHeld = await page.eval(`${mock}.calls.length`);
                await click("phrase-start");
                await click("phrase-loop");
                await click("phrase-rebuild");
                await click("phrase-delete");
                run.eq(
                    [await page.eval(startCalls), await page.eval(`${mock}.calls.length`)],
                    [startsBefore, callsHeld],
                    `${lang}：${what}的命令在路上时点单次检查不发开始命令，也不连发别的命令`,
                );
                run.eq(
                    [
                        await pressed("phrase-loop"),
                        await page.eval(`!!${part("phrase-cancel-rebuild")}`),
                        await page.eval(`!!${part("phrase-confirm-delete")}`),
                    ],
                    [null, false, false],
                    `${lang}：${what}的命令在路上时点连续检查、重建、删除不改状态`,
                );
                await page.eval(`${mock}.releaseCall("setPhraseChecks")`);
                await page.waitFor(`${toggles}.every(b => !b.hasAttribute("aria-disabled"))`);
                run.eq(await looks(), before, `${lang}：${what}的回执到了，四个按钮样子照旧`);
                run.eq(
                    await Promise.all(steady.map(button)),
                    steady.map(() => true),
                    `${lang}：${what}的回执到了，四个按钮恢复可用`,
                );
            }
            run.eq(await pressed("phrase-preset-singing"), "true", lang + "：挂起的切换回执到了照常生效");
            run.eq(await pressed("phrase-loop"), null, lang + "：连续检查没有开关状态");
            await click("phrase-start");
            await page.waitFor(`!!${q('#remote .rm[data-step="phrase"][data-struct="phrase:compare"]')}`);
            run.eq(await page.eval(startCalls), startsBefore + 1, lang + "：回执到了点单次检查发出开始命令");
            await page.eval(`${rmPart("cancel")}.click()`);
            await page.waitFor(`${q("#shell")}.getAttribute("data-remote") === "0" && !!${part("phrase-page")}`);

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
                    await page.eval(`${q(".phr-go__label")}?.textContent`),
                    words["phrase.read-once"],
                    `${lang}：失败后保留对照入口`,
                );
            }
            await click("phrase-loop");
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
                run.eq(
                    [await page.eval(`!!${q(".phr__track")}`), await page.eval(`!!${q(".phr__dot")}`)],
                    [true, false],
                    `${lang}：测不出时照画区间、不画点`,
                );
            }
            run.eq(
                [
                    await page.eval(`!!${q('.phr__side[data-side="level-only"]')}`),
                    await page.eval(`!!${part("phrase-legend-level-only")}`),
                ],
                [false, false],
                `${lang}：低频缺测时远近两侧没有斜纹，也不出斜纹图例`,
            );

            // 七项全选、通过与不通过与缺测混合：每行都有图；悬停与键盘聚焦都出浮层，浮层里有实际值与合格区间
            await show(lang, "mixed");
            run.eq(
                await page.eval(
                    `[...${doc}.querySelectorAll(".phr__row")].map(r => [r.dataset.measure, r.dataset.status, r.querySelectorAll(".phr__chart.phr__track").length, [...r.querySelectorAll(".phr__side")].map(s => s.dataset.side).join(" "), !!r.querySelector(".phr__dot"), r.tabIndex])`,
                ),
                [
                    ["level", "pass", 1, "fail fail", true, 0],
                    ["distance", "pass", 1, "farther level-only", true, 0],
                    ["low", "fail", 1, "fail fail", true, 0],
                    ["high", "unknown", 1, "fail fail", false, 0],
                    ["alpha", "pass", 1, "fail fail", true, 0],
                    ["pitch", "pass", 1, "fail fail", true, 0],
                    ["rate", "fail", 1, "fail fail", true, 0],
                ],
                `${lang}：七项全选时每行都是同一种一维标尺（远近两侧看低频），缺测的高频只画区间，行可聚焦`,
            );
            run.eq(
                await page.eval(`${q('[data-part="phrase-row-rate"] .phr__dot')}.dataset.clamp`),
                "hi",
                `${lang}：出界的点停在端点，并标出出界方向`,
            );
            run.eq(
                await page.eval(
                    `[...${doc}.querySelectorAll(".phr__dot[data-clamp]")].map(d => d.closest(".phr__row").dataset.measure)`,
                ),
                ["rate"],
                `${lang}：没出界的点不带 data-clamp 属性（箭头样式只认出界的点）`,
            );
            run.eq(
                await page.eval(`(() => {
                    const r = ${part("phrase-row-distance")};
                    const others = ${part("phrase-row-level")}.querySelector(".phr__track").getBoundingClientRect();
                    const tr = r.querySelector(".phr__track").getBoundingClientRect();
                    return [
                        r.querySelector(".phr__track").dataset.zone,
                        [...r.querySelectorAll(".phr__side")].map(s => s.dataset.side),
                        r.querySelector(".phr__track").textContent,
                        tr.height === others.height && tr.left === others.left && tr.width === others.width,
                        ${doc}.querySelectorAll(".phr__plane, .phr__corner, .phr__pass").length,
                    ];
                })()`),
                ["center", ["farther", "level-only"], "", true, 0],
                `${lang}：远近是和别的行同高同宽的标尺；低频大降，左侧是“远”的不合格区，点在中间；标尺上不写字`,
            );
            run.eq(await page.eval(`${q(".phr__row small")}`), null, `${lang}：行里不再常显容差小字（挪进浮层）`);
            run.eq(
                await page.eval(`${part("phrase-legend-level-only")}?.textContent`),
                words["phrase.legend.level-only"],
                `${lang}：远近一侧是“仍合格”的斜纹时，底部图例说明斜纹`,
            );

            const fr = lang === "fr";
            const num = (s) => (fr ? s.replace(".", ",") : s);
            const unit = (s, u) => `${num(s)}${fr ? "\u00a0" : " "}${u}`;
            const span = (a, b) => words["phrase.tip.span"].replace("{min}", num(a)).replace("{max}", num(b));
            const semi = (n) => words["phrase.semitones"].replace("{n}", n);
            const pct = (n) => words["phrase.rate-value"].replace("{n}", n);
            const gate = (n) => words["phrase.tip.threshold"].replace("{n}", unit(n, "dB"));
            const actualRange = (actual, range) => [
                words["phrase.tip.actual"],
                actual,
                words["phrase.tip.range"],
                range,
            ];
            const tipWants = {
                level: actualRange(unit("+1.4", "dB"), `${span("−2.0", "+2.0")}${fr ? "\u00a0" : " "}dB`),
                distance: [
                    words["phrase.axis.level"].replace("{n}", unit("+1.4", "dB")),
                    gate("4.0"),
                    words["phrase.axis.low"].replace("{n}", unit("−2.1", "dB")),
                    gate("1.0"),
                    words["phrase.tip.distance-rule"],
                ],
                low: actualRange(unit("−2.1", "dB"), `${span("−1.5", "+1.5")}${fr ? "\u00a0" : " "}dB`),
                high: actualRange(words["phrase.measure.missing"], `${span("−1.5", "+1.5")}${fr ? "\u00a0" : " "}dB`),
                alpha: actualRange(unit("+0.6", "dB"), `${span("−1.5", "+1.5")}${fr ? "\u00a0" : " "}dB`),
                pitch: actualRange(semi(num("−0.4")), semi(span("−1.0", "+1.0"))),
                rate: actualRange(pct("160"), pct(span("84", "119"))),
            };
            // 浮层单元格可能含 .num；只读外层单元格和注释，悬停与聚焦共用。
            const tipTexts = (id) =>
                page.eval(
                    `[...${tipOf(id)}.querySelectorAll(".phr__tip-grid > span, .phr__tip-note")].map(n => n.textContent).filter(Boolean)`,
                );
            run.eq(await page.eval(`getComputedStyle(${tipOf("level")}).opacity`), "0", `${lang}：浮层平时透明`);
            for (const id of ENUM_PHRASE_CHECK_ITEM) {
                run.eq(
                    await page.eval(
                        `[${part("phrase-row-" + id)}.getAttribute("aria-describedby"), ${tipOf(id)}.getAttribute("role")]`,
                    ),
                    [`phrase-${id}-tip`, "tooltip"],
                    `${lang} ${id}：行的描述指向浮层`,
                );
                await hoverPart("phrase-row-" + id);
                await page.waitFor(
                    `${tipShown(id)} && getComputedStyle(${part("phrase-row-" + id)}).translate === "0px -1px"`,
                );
                run.eq(await tipTexts(id), tipWants[id], `${lang} ${id}：悬停出浮层，写实际值与合格区间`);
                run.eq(
                    await page.eval(`getComputedStyle(${part("phrase-row-" + id)}).translate`),
                    "0px -1px",
                    `${lang} ${id}：悬停时这一行微微浮起`,
                );
                run.eq(
                    await pageLayoutProblems(page, doc, win, { ignoreCovered: true, ignoreOverlap: true }),
                    [],
                    `${lang} ${id}：悬停的浮层不裁字、不出界`,
                );
                run.check(
                    await page.eval(`(() => {
                        const p = ${q(".phr")};
                        const card = ${part("phrase-result")}.getBoundingClientRect();
                        const t = ${tipOf(id)}.getBoundingClientRect();
                        return p.scrollWidth <= p.clientWidth && t.left >= card.left && t.right <= card.right;
                    })()`),
                    `${lang} ${id}：浮层在结果卡的左右边以内，不撑出横向滚动条`,
                );
                run.check(await tipClearOfToggles(id), `${lang} ${id}：浮层不盖住评估项开关`);
            }
            run.eq(
                await page.eval(`(() => {
                    const lines = (n) => Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight));
                    const tip = ${tipOf("distance")};
                    return [tip.querySelectorAll(".phr__tip-grid > span").length / 2, lines(tip.querySelector(".phr__tip-note"))];
                })()`),
                [2, 1],
                `${lang}：远近浮层三行（两行读数与门限、一行规则）`,
            );
            await hoverAway();
            await page.waitFor(`getComputedStyle(${tipOf("rate")}).opacity === "0"`);
            // 键盘：从语速开关往后按 Tab，依次进入各行；聚焦到音高这一行时出同一个浮层
            await page.eval(`${part("phrase-check-rate")}.focus()`);
            let reached = false;
            for (let i = 0; i < 12 && !reached; i++) {
                await pressKey("Tab", "Tab", 9);
                reached = await page.eval(`${doc}.activeElement === ${part("phrase-row-pitch")}`);
            }
            run.check(reached, `${lang}：Tab 能走到结果行`);
            await page.waitFor(tipShown("pitch"));
            run.eq(await tipTexts("pitch"), tipWants.pitch, `${lang}：键盘聚焦到行时出同一个浮层`);
            run.eq(
                await page.eval(`getComputedStyle(${tipOf("level")}).opacity`),
                "0",
                `${lang}：只有聚焦的那一行出浮层`,
            );
            run.eq(
                await pageLayoutProblems(page, doc, win, { ignoreCovered: true, ignoreOverlap: true }),
                [],
                `${lang}：聚焦的浮层不裁字、不出界`,
            );
            // Esc 收起浮层，焦点不动；接着往后按 Tab 能离开结果行（不成键盘陷阱），离开后浮层收起、Esc 标记清掉
            await pressKey("Escape", "Escape", 27);
            await page.waitFor(`getComputedStyle(${tipOf("pitch")}).opacity === "0"`);
            run.eq(
                await page.eval(`${doc}.activeElement === ${part("phrase-row-pitch")}`),
                true,
                `${lang}：Esc 收起浮层，焦点仍在这一行`,
            );
            let left = false;
            for (let i = 0; i < 12 && !left; i++) {
                await pressKey("Tab", "Tab", 9);
                left = await page.eval(`!${doc}.activeElement?.closest(".phr__check-results")`);
            }
            run.check(left, `${lang}：Tab 能从结果行继续往后走，不困在结果区`);
            run.eq(
                await page.eval(`${part("phrase-row-pitch")}.hasAttribute("data-tip-hidden")`),
                false,
                `${lang}：焦点离开后清掉 Esc 标记，下次聚焦照常出浮层`,
            );
            // 低频缺测：远近两侧画成未知，不标近远；电平测到了，点照画
            await page.eval(`${mock}.mutate(s => {
                s.results.phrase.lowDeltaDb = null;
                s.results.phrase.checkStatuses[1] = "unknown";
                s.results.phrase.checkStatuses[2] = "unknown";
            })`);
            await page.waitFor(`${part("phrase-row-distance")}.dataset.status === "unknown"`);
            run.eq(
                await page.eval(
                    `[[...${part("phrase-row-distance")}.querySelectorAll(".phr__side")].map(s => [s.dataset.side, s.textContent]), !!${part("phrase-row-distance")}.querySelector(".phr__dot")]`,
                ),
                [
                    [
                        ["unknown", ""],
                        ["unknown", ""],
                    ],
                    true,
                ],
                `${lang}：低频缺测时远近两侧是未知，不标近远，点照画`,
            );

            // 设置改了、旧结果过期：选中的每一行都改写“待测试”，不再沿用旧的通过与不通过；字用中性灰（不是绿、不是琥珀）；
            // 读屏名字里的状态也跟着写；标尺与点照旧画（读数是真的），整条标尺褪色
            const rowStates = () =>
                page.eval(`(() => {
                    const ink = ${doc}.createElement("i");
                    ink.style.color = "var(--ink-gray)";
                    ${doc}.body.append(ink);
                    const gray = getComputedStyle(ink).color;
                    ink.remove();
                    return {
                        gray,
                        rows: [...${doc}.querySelectorAll(".phr__row")].map((r) => {
                            const st = r.querySelector(".phr__status");
                            return {
                                id: r.dataset.measure,
                                status: r.dataset.status,
                                text: st.textContent,
                                color: getComputedStyle(st).color,
                                // 读屏名字是“项目名 状态 实际值”三段，第二段是状态
                                spoken: r.getAttribute("aria-labelledby").split(" ").map((i) => ${doc}.getElementById(i).textContent)[1],
                                dot: !!r.querySelector(".phr__dot"),
                                filter: getComputedStyle(r.querySelector(".phr__chart")).filter,
                            };
                        }),
                    };
                })()`);
            const fresh = await rowStates();
            const colorOf = (id) => fresh.rows.find((r) => r.id === id).color;
            run.check(
                new Set([colorOf("level"), colorOf("rate"), fresh.gray]).size === 3,
                `${lang}：未过期时通过、不通过与中性灰是三种字色（下面比对过期后的字色才有意义）`,
            );
            await page.eval(`${mock}.mutate(s => { s.results.phrase.stale = true; })`);
            await page.waitFor(`${part("phrase-result")}?.dataset.tone === "gray"`);
            const stale = await rowStates();
            run.eq(
                stale.rows.map((r) => [r.id, r.status, r.text, r.color === stale.gray, r.spoken]),
                fresh.rows.map((r) => [
                    r.id,
                    "pending",
                    words["phrase.check.pending"],
                    true,
                    words["phrase.check.pending"],
                ]),
                `${lang}：过期时每一行状态写“待测试”，字色是中性灰，读屏名字里的状态也是“待测试”`,
            );
            run.eq(
                [stale.rows.map((r) => r.dot), stale.rows.map((r) => r.filter)],
                [fresh.rows.map((r) => r.dot), stale.rows.map(() => "saturate(0.15)")],
                `${lang}：过期时标尺与点照旧画，整条标尺按褪色处理`,
            );

            // 近了的一遍：右侧是“近”的不合格区，点落在里面；标尺上不写“近”“远”，方向只靠结果卡顶上的提示与标尺颜色
            await show(lang, "closer");
            run.eq(
                await page.eval(`(() => {
                    const r = ${part("phrase-row-distance")};
                    const tr = r.querySelector(".phr__track").getBoundingClientRect();
                    const dot = r.querySelector(".phr__dot").getBoundingClientRect();
                    return [
                        r.querySelector(".phr__track").dataset.zone,
                        [...r.querySelectorAll(".phr__side")].map(s => [s.dataset.side, s.textContent, s.childElementCount]),
                        r.querySelector(".phr__track").textContent,
                        (dot.left + dot.right) / 2 >= tr.left + tr.width * 0.75,
                    ];
                })()`),
                [
                    "closer",
                    [
                        ["level-only", "", 0],
                        ["closer", "", 0],
                    ],
                    "",
                    true,
                ],
                `${lang}：近了的一遍，右侧是不合格区、点落在里面，标尺上没有“近”“远”字`,
            );
            run.eq(
                await page.eval(`${q(".phr__result > p")}?.textContent`),
                words["phrase.action.closer"],
                `${lang}：近了的方向由结果卡顶上的提示说`,
            );

            await show(lang, "noRef");
            await page.eval(`${mock}.mutate(s => { s.connect.signalState = "no-callback"; })`);
            run.eq(await button("phrase-start"), false, `${lang}：没有信号时不能开始`);
            run.check(
                await page.eval(
                    `!!${q("#phrase-why")}?.textContent && ${part("phrase-start")}.getAttribute("aria-describedby") === "phrase-start-cap phrase-why"`,
                ),
                `${lang}：开始按钮同时说明遍数和禁用原因`,
            );
            await show(lang, "refReady");
            await page.eval(`${mock}.mutate(s => { s.connect.signalState = "no-callback"; })`);
            run.eq(
                await Promise.all(["phrase-start", "phrase-loop"].map(button)),
                [false, false],
                lang + "：无信号时两种检查都不能启动",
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
                `${q("#shell")}.getAttribute("data-remote") === "0" && ${part("phrase-start")}?.disabled === false && !${part("phrase-start")}.hasAttribute("aria-disabled")`,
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
            const stopCalls = `${mock}.calls.filter(c => c.name === "stopPhraseLoop").length`;
            for (const manual of [true, false]) {
                const label = lang + (manual ? " 点完成" : " 自动结束");
                const stopsBefore = await page.eval(stopCalls);
                await click("phrase-start");
                await page.waitFor(`!!${q('#remote .rm[data-step="phrase"][data-struct="phrase:compare"]')}`);
                run.eq(
                    await page.eval(`${rmPart("aux")}.textContent`),
                    fmtRound(1),
                    `${label}：单次对照第 1 遍大字遍数`,
                );
                run.eq(
                    await page.eval(`${rmPart("keep")}.textContent`),
                    words["phrase.rm.check-hint"],
                    `${label}：对照大字提示`,
                );
                run.eq(await page.eval(`!!${rmPart("stop")}`), true, `${label}：单次对照大字画面有停止检查按钮`);
                // 同时检查遍数节点新增的文字，即使同一轮更新里大字屏已被撤掉，也能抓到闪过的下一遍。
                await page.eval(`(() => {
                    const round2 = ${JSON.stringify(fmtRound(2))};
                    const aux = ${rmPart("aux")};
                    window.phraseNextRound = false;
                    const observer = new MutationObserver(records => {
                        if (${rmPart("aux")}?.textContent === round2 ||
                            records.some(r => r.target === aux && [...r.addedNodes].some(n => n.textContent === round2)))
                            window.phraseNextRound = true;
                        if (!aux.isConnected) observer.disconnect();
                    });
                    observer.observe(${q("#remote")}, { subtree: true, childList: true, characterData: true });
                })()`);
                if (manual) {
                    await page.eval(`${mock}.sim.advance(2)`);
                    await page.waitFor(`${rmPart("end")}?.getAttribute("aria-disabled") === "false"`);
                    await page.eval(`${rmPart("end")}.click()`);
                } else await page.eval(`${mock}.sim.advance(Infinity)`);
                await page.waitFor(
                    `${stopCalls} === ${stopsBefore + 1} && ${q("#shell")}.dataset.remote === "0" &&
                        !!${part("phrase-result")} && ${part("phrase-start")}?.getAttribute("aria-disabled") === null`,
                );
                run.eq(
                    await page.eval(`${part("phrase-result")}.dataset.take`),
                    "1",
                    `${label}：读一遍后自动停止并回结果卡`,
                );
                run.eq(await page.eval("window.phraseNextRound"), false, `${label}：单遍结束不闪下一遍`);
                run.eq(await page.eval("window.seenGreenSuccess"), false, `${label}：单次对照结束不出现流程成功屏`);
            }

            // 新一轮单次对照：旧循环结果不会提前结束新一轮；取消回到录音页保留旧结果
            await click("phrase-start");
            await page.waitFor(`!!${q('#remote .rm[data-step="phrase"][data-struct="phrase:compare"]')}`);
            await page.eval(`${mock}.sim.advance(1)`);
            run.eq(await page.eval(stopCalls), 2, `${lang}：旧循环的第 1 遍不会结束新一轮`);
            await page.eval(`${rmPart("cancel")}.click()`);
            await page.waitFor(`${q("#shell")}.getAttribute("data-remote") === "0" && !!${part("phrase-result")}`);
            run.eq(await page.eval(`${part("phrase-result")}.dataset.take`), "1", `${lang}：对照中途取消保留旧结果`);

            // 循环对照：大字画面持续显示遍数、播报容器更新、停止检查后回录音页看最新结果
            const beforeLoop = await page.eval(startCalls);
            await click("phrase-loop");
            await page.waitFor(`!!${q('#remote .rm[data-step="phrase"][data-struct="phrase:compare"]')}`);
            run.eq(await page.eval(startCalls), beforeLoop + 1, lang + "：单击连续检查直接发出一次开始命令");
            run.eq(await page.eval(`${rmPart("stop")}.textContent`), words["phrase.stop"], lang + "：停止检查文案");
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
            // 连续检查只影响本次采集，回到主按钮仍应一遍即停。
            await page.waitFor(`!${part("phrase-start")}.hasAttribute("aria-disabled")`);
            await click("phrase-start");
            await page.waitFor(`!!${rmPart("stop")}`);
            await page.eval(`${mock}.sim.advance(Infinity)`);
            await page.waitFor(`${q("#shell")}.dataset.remote === "0" && !!${part("phrase-result")}`);
            run.eq(
                await page.eval(`${part("phrase-result")}.dataset.take`),
                "1",
                lang + "：连续检查停止后再检查一次只收一遍",
            );
            await page.eval(
                `${mock}.mutate(s => { s.results.phrase.stale = true; s.results.phrase.highDeltaDb = null; })`,
            );
            await page.waitFor(`${part("phrase-result")}?.dataset.tone === "gray"`);
            run.eq(
                await page.eval(
                    `[...${part("phrase-result")}.querySelectorAll(".phr__row")].filter(r => !r.querySelector(".phr__dot")).map(r => r.dataset.measure)`,
                ),
                ["high"],
                `${lang}：过期整卡变灰，缺测的高频不画点，其余照画`,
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
                `${q("#shell")}.getAttribute("data-remote") === "0" && ${part("phrase-delete")}?.disabled === false && !${part("phrase-delete")}.hasAttribute("aria-disabled")`,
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
            run.check(await page.eval(`!!${part("report-phrase")}`), `${lang}：有信号时，报告顶部显示“下一步：录音”`);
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

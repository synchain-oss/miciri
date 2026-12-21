// SPDX-License-Identifier: GPL-3.0-or-later

import { launchBrowser, findBrowser, NO_BROWSER_HINT } from "./lib/browser.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";
import { SCENES } from "../mock/report-fixtures.js";
import flowStrings from "../../web/app/flow/flow-strings.js";

const run = createRun("人声带宽（页面）");

// 距离页右栏的建议：0–4 条。“可能离远了”的“靠近一点”排第一（有它时 D/R 的“靠近一点”不重复），
// 之后按卡的顺序接最长的卡片短提示：口水音（“依然较差、喝点水”那一条最长）、齿音、喷麦；四条是右栏最多的情况。
// 右栏最多列 ACTS_MAX 条，多出来的写一行“另有 N 条建议”，指到报告里标红的卡（每条提示都在那张卡的详情里）。
const ACTS_MAX = 2;
const POOR = SCENES.voicePoor().results;
const FAR = SCENES.maybeTooFar().results.distance;
const FINE = SCENES.bandwidthLowCut().results;
const ADVICE_SETS = [
    [],
    ["closer"],
    ["closer", "click"],
    ["closer", "sibilance", "click"],
    ["closer", "plosive", "sibilance", "click"],
];
const TIP_ADVICE = { plosive: "pop-filter-or-back-off", sibilance: "angle-soften-de-ess", click: "drink-water" };
// 每条建议在右栏的词条，以及它在报告上属于哪张卡（“靠近一点”不会被省掉：它总在第一条）
const ACT_KEY = {
    closer: "flow.pr.a.closer",
    ...Object.fromEntries(Object.entries(TIP_ADVICE).map(([id, tip]) => [id, `flow.tip.s.${tip}`])),
};
const CARD_OF = { plosive: "plosive", sibilance: "sib", click: "mouth" };
function adviceState(list) {
    const results = { distance: list.includes("closer") ? FAR : FINE.distance };
    const advice = { distance: list.includes("closer") ? "move-closer" : "none" };
    for (const id of Object.keys(TIP_ADVICE)) {
        results[id] = list.includes(id) ? POOR[id] : FINE[id];
        advice[id] = list.includes(id) ? TIP_ADVICE[id] : "none";
    }
    return { results, advice };
}
// 原来这里按语言给了“必须不滚动”的建议条数上限（zh 3、en 2、fr 1），超过时只要求能键盘聚焦滚动。
// 右栏最多列两条建议、“可能离远了”的说明改短以后，所有情况、三种语言、0–4 条建议都要求不滚动
if (!findBrowser()) run.skip(NO_BROWSER_HINT);
const server = await startStaticServer(repoRoot());
const browser = await launchBrowser({ width: 1400, height: 1000 });
try {
    const page = await browser.newPage();
    const win = "document.getElementById('frame').contentWindow";
    const doc = `${win}.document`;
    const mock = "window.__MICIRI_MOCK__";
    const q = (s) => `${doc}.querySelector(${JSON.stringify(s)})`;
    const read = (s) => page.eval(`${q(s)}?.textContent.trim().replace(/\\s+/g, " ") ?? null`);
    const part = (id) => `[data-part="${id}"]`;
    const open = async (lang, scene = "") => {
        await page.openPreview(`${server.url}/web-preview/index.html?lang=${lang}&scene=${scene}`);
    };
    const click = async (selector) => {
        run.check(await page.eval(`!!${q(selector)}`), `有按钮 ${selector}`);
        return page.eval(`${q(selector)}?.click()`);
    };
    const go = (step) => click(`.step[data-step="${step}"]`);
    const line = part("connect-bandwidth");
    const notice = part("bandwidth-notice");
    const pill = part("bandwidth-pill");
    // 标签上看得见的那个词：完整说明以前在 title 里，现在在悬停说明（data-tip）里，标签里另放了一份视觉隐藏的同一份说明给读屏，
    // 所以读标签上的字只读看得见的那个子节点，不读整个标签的 textContent
    const pillWord = `${pill} > :not(.sr-only)`;
    const spec = part("voice-spectrum");
    const detailNotes = `${part("detail")} .dt__notes`;
    const openNoiseDetail = async () => {
        await click(`${part("card-open")}[data-card="noise"]`);
        await page.waitFor(`!!${q(detailNotes)}`);
        return read(detailNotes);
    };
    const count = (s) => page.eval(`${doc}.querySelectorAll(${JSON.stringify(s)}).length`);
    const red = '.sc-banner[data-tone="red"]';
    const live = part("connect-bandwidth-live");
    // 结论块：只有“高频正常”是横幅上方的普通文字；无法判断进琥珀条，其余（真问题）进红条。每种颜色一个条，
    // 按消息顺序排，同色几条合在一个条里，一个图标、一条一行；条不带 role（读屏播报只由公告区负责，否则会念两遍）。
    // plain 列普通文字里的词，bars 按显示顺序列 [颜色, [每条消息里的一个词]]。
    // 距离页的条用短句：给了 titles（每个条一组，列完整原句里的一个词）时，bars 里写的是整条短句，条里的文字必须正好是它，
    // 条的悬停说明（data-tip）一条一行写完整的原句；读屏不读短句（aria-hidden），读的是另放的视觉隐藏的完整原句，和悬停说明一条一行相同。
    // 没给 titles（连接页）时条里是完整的原句，条上没有悬停说明，读屏读到的就是看得见的文字。
    // 悬停说明以前写在 title 里，由系统画白底灰框；现在由界面自己的提示框画，文字写在 data-tip 里，所以这里改读 data-tip，
    // 判据不变（参数名 titles 照旧，指的是那几句完整的原句）。
    // 词条里有不换行空格（法语的 kHz 前），比对前和 read() 一样把空白归一成普通空格。
    const flat = (s) => s.replace(/\s+/g, " ");
    const checkNote = async (host, { plain = [], bars = [], titles = null }, label) => {
        const got = await page.eval(`(() => {
            const box = (n) => n.getBoundingClientRect();
            // 读屏读得到的文字：跳过 aria-hidden 的子树，每个文字节点一段；句中包着数字的 .num 和两边的字连成一段。
            // .num 里数字与单位之间的空格单独包在 .num__gap 里，读屏照样读到这个空格
            const spoken = (n) => {
                if (n.nodeType === 3)
                    return n.textContent.trim() || n.parentElement?.matches(".num__gap") ? [n.textContent] : [];
                if (n.getAttribute?.("aria-hidden") === "true") return [];
                const parts = [...n.childNodes].flatMap(spoken);
                return n.querySelector?.(":scope > .num") ? [parts.join("")] : parts;
            };
            const ps = [...${doc}.querySelectorAll(${JSON.stringify(`${host} > p`)})];
            return {
                plain: ps.map((n) => n.textContent).join("\\n"),
                plainBottom: Math.max(-1e9, ...ps.map((n) => box(n).bottom)),
                bars: [...${doc}.querySelectorAll(${JSON.stringify(`${host} .sc-banner`)})].map((b) => ({
                    tone: b.dataset.tone,
                    role: b.getAttribute("role"),
                    tip: b.getAttribute("data-tip"),
                    icons: b.querySelectorAll(":scope > svg").length,
                    top: box(b).top,
                    lines: [...b.querySelectorAll(".pn__bw-msg")].map((n) => ({
                        text: n.textContent, top: box(n).top, bottom: box(n).bottom,
                        hidden: n.getAttribute("aria-hidden") === "true",
                    })),
                    spoken: spoken(b),
                    srOnly: [...b.querySelectorAll(".sr-only")].map((n) => box(n).width <= 1 && box(n).height <= 1),
                })),
            };
        })()`);
        const plainText = flat(got.plain);
        for (const w of plain) run.check(plainText.includes(w), `${label}：「${w}」是普通文字`);
        for (const [, words] of bars)
            for (const w of words) run.check(!plainText.includes(w), `${label}：「${w}」不是普通文字`);
        run.eq(
            got.bars.map((b) => b.tone),
            bars.map(([tone]) => tone),
            `${label}：横幅依次是 ${bars.map(([tone]) => tone).join("、") || "（无）"}`,
        );
        bars.forEach(([tone, words], i) => {
            const b = got.bars[i];
            if (!b) return;
            const same = (text, w) => (titles ? flat(text) === w : flat(text).includes(w));
            run.check(
                b.lines.length === words.length && words.every((w, j) => same(b.lines[j].text, w)),
                `${label}：${tone} 条里依次是 ${words.join("、")}`,
            );
            if (titles) {
                const full = (b.tip ?? "").split("\n");
                run.check(
                    full.length === titles[i].length && titles[i].every((w, j) => flat(full[j]).includes(w)),
                    `${label}：${tone} 条的悬停说明一条一行是完整的原句（${titles[i].join("、")}）`,
                );
                run.check(
                    b.lines.length > 0 && b.lines.every((l) => l.hidden),
                    `${label}：${tone} 条里看得见的短句对读屏隐藏`,
                );
                run.eq(
                    b.spoken.map(flat),
                    full.map(flat),
                    `${label}：${tone} 条读屏读到的是完整的原句（与悬停说明一条一行相同），不是短句`,
                );
                run.check(
                    b.srOnly.length === full.length && b.srOnly.every(Boolean),
                    `${label}：${tone} 条给读屏的完整原句视觉隐藏`,
                );
            } else {
                run.eq(b.tip, null, `${label}：${tone} 条没有悬停说明`);
                run.check(
                    b.srOnly.length === 0 && b.lines.every((l) => !l.hidden),
                    `${label}：${tone} 条读屏读到的就是看得见的文字（没有隐藏的短句、没有另放的原句）`,
                );
                run.eq(
                    b.spoken.map(flat),
                    b.lines.map((l) => flat(l.text)),
                    `${label}：${tone} 条读屏读到的文字与看得见的一致`,
                );
            }
            run.check(
                b.lines.every((l, j) => j === 0 || l.top >= b.lines[j - 1].bottom - 1),
                `${label}：${tone} 条里每条各起一行`,
            );
            run.eq(b.icons, 1, `${label}：${tone} 条只有一个图标`);
            run.eq(b.role, null, `${label}：${tone} 条不带 role`);
        });
        for (const w of plain)
            run.check(
                !got.bars.some((b) => b.lines.some((l) => flat(l.text).includes(w))),
                `${label}：「${w}」不在横幅里`,
            );
        if (plain.length && got.bars.length)
            run.check(got.plainBottom <= got.bars[0].top, `${label}：普通文字在横幅上方`);
    };
    const R = (...words) => ["red", words];
    const A = (...words) => ["amber", words];
    // 连接页有频谱图时：所有横幅都在频谱图上方；按钮不越过卡片的内边距（越过就是网格放不下、按钮被往下挤），
    // 版面不裁字、不压字。按钮的文字框压到卡片外的摘要卡上时 pageLayoutProblems 不一定量得到，所以单独量
    const checkConnectFit = async (label) => {
        const fit = await page.eval(`(() => {
            const box = (n) => n.getBoundingClientRect();
            const bars = [...${doc}.querySelectorAll(${JSON.stringify(`${line} .sc-banner`)})];
            const chart = box(${doc}.querySelector(${JSON.stringify(`${spec} svg`)}));
            const panel = ${doc}.querySelector(${JSON.stringify(part("connect"))});
            const inner = box(panel).bottom - parseFloat(${win}.getComputedStyle(panel).paddingBottom);
            const ctas = [...panel.querySelectorAll(":scope > .pn__cta button")];
            return {
                barsAboveChart: bars.length > 0 && bars.every((b) => box(b).bottom <= chart.top),
                overflowPx: ctas.length ? Math.round(Math.max(...ctas.map((b) => box(b).bottom)) - inner) : null,
            };
        })()`);
        run.check(fit.barsAboveChart, `${label}：横幅都在频谱图上方`);
        run.check(
            fit.overflowPx !== null && fit.overflowPx <= 1,
            `${label}：按钮在卡片的内边距以内（超出 ${fit.overflowPx} px）`,
        );
        run.eq(await pageLayoutProblems(page, doc, win), [], `${label}：连接页不裁字、不压字`);
    };
    // 距离页右栏：不需要滚动，推荐距离那一行完整落在右栏的可视区里。
    // 余量是推荐距离的底边到右栏内边距的距离，写进日志，版式改动时一眼能看出还剩多少
    const positionFit = () =>
        page.eval(`(() => {
            const v = ${q(`${part("result")} .pn__viz`)};
            const rec = v.querySelector('[data-part="rec-dist"]');
            const bottom = v.getBoundingClientRect().top + v.clientTop + v.clientHeight;
            const inner = bottom - parseFloat(${win}.getComputedStyle(v).paddingBottom);
            const recBottom = rec ? rec.getBoundingClientRect().bottom : null;
            return {
                over: v.scrollHeight - v.clientHeight,
                recVisible: recBottom !== null && recBottom <= bottom,
                slack: recBottom === null ? null : Math.round(inner - recBottom),
                focusable: v.getAttribute("tabindex") === "0",
                hasRec: !!rec,
            };
        })()`);
    const checkPositionFit = async (label) => {
        const fit = await positionFit();
        run.check(fit.over <= 0, `${label}：距离页右栏不需要滚动（多出 ${fit.over} px）`);
        run.check(fit.recVisible, `${label}：推荐距离完整可见（余量 ${fit.slack} px）`);
        run.log(`  ${label}：距离页右栏余量 ${fit.slack} px`);
    };
    // 读屏公告区：逐条消息用换行隔开（与红条改版前一样），连起来就是结论块的全部文字
    const checkLive = async (words, label) => {
        await page.waitFor(
            `${q(live)}?.textContent.replace(/\\s+/g, " ").includes(${JSON.stringify(words[words.length - 1])})`,
        );
        const text = await page.eval(`${q(live)}.textContent`);
        const lines = text.split("\n");
        run.check(
            lines.length === words.length && words.every((w, i) => flat(lines[i]).includes(w)),
            `${label}：公告区逐条播报、消息之间有换行（${JSON.stringify(text)}）`,
        );
        run.eq(lines.join(""), await page.eval(`${q(line)}.textContent`), `${label}：公告区包含结论块的全部文字`);
    };
    for (const [lang, copy] of Object.entries({
        zh: {
            sentence: "四十七，七十四，三十四，四十三。",
            ok: "高频正常",
            dark: "高频偏暗",
            mic: "话筒本身",
            path75: "约 7.5 kHz",
            path42: "约 4.2 kHz",
            cutoff: "高频发现异常",
            cutoffKhz: "13 kHz",
            forbidNormal: "正常",
            low: "声音偏小",
            masked: "底噪掩盖",
            other: "请完整朗读例句",
            pillLacking: "高频缺失",
            pillCutoff: "高频异常",
            sentenceSource: "例句",
            lowLabel: "约 300 Hz",
            phoneHigh: "约 3.4 kHz",
            lowPath: "在音频路径中被切掉",
            lowVoice: "以下几乎没有人声",
            pillLow: "低频缺失",
        },
        en: {
            sentence: "Six spoons of fresh snow peas.",
            ok: "look normal",
            dark: "sound dark",
            mic: "mic itself",
            path75: "about 7.5 kHz",
            path42: "about 4.2 kHz",
            cutoff: "High-frequency anomaly",
            cutoffKhz: "13 kHz",
            forbidNormal: "normal",
            low: "level is too low",
            masked: "masked by ambient",
            other: "Read the whole example sentence",
            pillLacking: "Missing highs",
            pillCutoff: "High-end anomaly",
            sentenceSource: "example sentence",
            lowLabel: "About 300 Hz",
            phoneHigh: "about 3.4 kHz",
            lowPath: "cut in the audio path",
            lowVoice: "almost none of your voice below",
            pillLow: "Missing lows",
        },
        fr: {
            sentence: "Ça sent le sucre et le citron.",
            ok: "semblent normales",
            dark: "semblent sombres",
            mic: "micro lui-même",
            path75: "environ 7,5 kHz",
            path42: "environ 4,2 kHz",
            cutoff: "Anomalie dans les aigus",
            cutoffKhz: "13 kHz",
            forbidNormal: "normales",
            low: "niveau est trop faible",
            masked: "sont masquées",
            other: "Lisez toute la phrase d’exemple",
            pillLacking: "Aigus manquants",
            pillCutoff: "Aigus anormaux",
            sentenceSource: "phrase d’exemple",
            lowLabel: "Environ 300 Hz",
            phoneHigh: "environ 3,4 kHz",
            lowPath: "coupées dans le trajet audio",
            lowVoice: "presque aucune voix sous",
            pillLow: "Graves manquants",
        },
    })) {
        // 距离页右栏的短句：照词条表填数（fr 的小数点是逗号），空白归一后整句比对
        const short = (id, vars = {}) =>
            flat(
                Object.entries(vars).reduce(
                    (s, [k, v]) => s.split(`{${k}}`).join(lang === "fr" ? String(v).replace(".", ",") : String(v)),
                    flowStrings[lang][`flow.bw.s.${id}`],
                ),
            );
        const S = {
            dark: short("dark"),
            lacking: short("lacking"),
            low: short("lowcut", { hz: 300 }),
            path75: short("lacking.khz", { khz: 7.5 }),
            phone: short("lacking.khz", { khz: 3.4 }),
            cutoff: short("cutoff", { khz: 13 }),
        };
        await open(lang);
        // 首屏只有说明和“开始”，点了才出大字例句，免得没点就开始读
        run.eq(await read(part("connect-sentence")), null, `${lang}：首屏不预先显示例句`);
        run.eq(await count(spec), 0, `${lang}：未听到声音时不画频谱图`);
        const scenes = [
            ["bandwidthOk", copy.ok, false],
            ["bandwidthDark", copy.dark, false],
            ["bandwidthPath4k", copy.path42, true],
            ["bandwidthPath", copy.path75, true],
            ["bandwidthVoiceCutoff", copy.cutoff, true],
            ["bandwidthMic", copy.mic, false],
            ["bandwidthUnknown", copy.low, false],
        ];
        for (const [scene, word, hasCut] of scenes) {
            await open(lang, scene);
            const message = await read(line);
            run.check(message?.includes(word), `${lang} ${scene}：连接页文案包含 ${word}`);
            // 高频正常是普通文字；无法判断（声音偏小）进琥珀条；偏暗、高频异常、高频缺失（路径、话筒）进红条
            const ok = scene === "bandwidthOk";
            const unknown = scene === "bandwidthUnknown";
            const note = ok ? { plain: [word] } : { bars: [unknown ? A(word) : R(word)] };
            await checkNote(line, note, `${lang} ${scene}：连接页`);
            if (ok || unknown) run.eq(await count(red), 0, `${lang} ${scene}：页面上没有红条`);
            await checkLive([word], `${lang} ${scene}`);
            if (scene === "bandwidthVoiceCutoff") {
                run.check(message?.includes(copy.cutoffKhz), `${lang} 13 kHz：连接页写出截止频率`);
                run.check(!message?.includes(copy.forbidNormal), `${lang} 13 kHz：连接页不出现“${copy.forbidNormal}”`);
            }
            run.eq(await read(part("connect-sentence")), copy.sentence, `${lang}：还能看到例句`);
            run.eq(await count(`${spec} svg[role="img"]`), 1, `${lang} ${scene}：连接页画出人声频谱图`);
            const expectedMissing = SCENES[scene]().connect.bandwidth.spectrumTone.filter(
                (x) => x === "missing",
            ).length;
            run.eq(
                await count(`${spec} svg .bw__band[data-tone="missing"]`),
                expectedMissing,
                `${lang} ${scene}：淡红色带段数与 spectrumTone 一致`,
            );
            run.eq(
                await count(`${spec} svg .bw__mark--dashed`),
                hasCut ? 1 : 0,
                `${lang} ${scene}：${hasCut ? "有" : "无"}截断虚线`,
            );
            run.eq(
                await count(`${spec} svg .bw__label`),
                hasCut ? 1 : 0,
                `${lang} ${scene}：${hasCut ? "有" : "无"}截断频率标签`,
            );
            run.eq(await pageLayoutProblems(page, doc, win), [], `${lang} ${scene}：连接页不裁字、不压字`);
        }
        // 无频谱数据或过期时：不画图也不报错
        await page.eval(`${mock}.mutate((s) => {
            s.connect.bandwidth.stale = true;
        })`);
        await page.waitFor(`!${q(spec)}`);
        run.eq(await count(spec), 0, `${lang}：过期时不画图`);
        run.eq(await count(`${line} ${red}`), 0, `${lang}：过期的结论不显示，也没有红条`);
        await page.eval(`${mock}.mutate((s) => {
            s.connect.bandwidth.stale = false;
            s.connect.bandwidth.spectrumSpeechDb = null;
            s.connect.bandwidth.spectrumNoiseDb = null;
            s.connect.bandwidth.spectrumTone = null;
        })`);
        await page.waitFor(`!!${q(line)} && ${q(line)}.textContent.includes(${JSON.stringify(copy.low)})`);
        run.eq(await count(spec), 0, `${lang}：缺频谱数据时不画图`);
        // 没有频谱图时结论在左边窄栏里，红条也不能挤坏版面
        await checkNote(line, { bars: [A(copy.low)] }, `${lang} 缺频谱数据`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：缺频谱数据时连接页不裁字、不压字`);

        await page.eval(`window.live = ${q(part("connect-bandwidth-live"))};
            ${mock}.mutate(s => { s.connect.bandwidth.unknownReason = "invalid-input"; })`);
        if (await page.eval(`!!${q(line)}`))
            await page.waitFor(`${q(line)}?.textContent.includes(${JSON.stringify(copy.other)})`);
        run.check((await read(line))?.includes(copy.other), `${lang}：未知理由回退`);
        await checkNote(line, { bars: [A(copy.other)] }, `${lang} 未知理由回退`);
        await checkLive([copy.other], `${lang} 未知理由回退`);
        run.eq(
            await page.eval(`window.live?.isConnected && window.live === ${q(part("connect-bandwidth-live"))}`),
            true,
            "公告容器持续挂载",
        );
        await click(part("connect-reread"));
        run.eq(
            await page.eval(`${doc}.getElementById("shell").dataset.remote`),
            "1",
            `${lang}：点请再读一遍立刻切进运行视图`,
        );
        await page.waitFor(`${mock}.sim.runningStep() === "connect"`);
        run.eq(await read(part("words")), copy.sentence, `${lang}：运行视图显示大字例句`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：连接运行视图不裁字、不压字`);
        await page.eval(`${mock}.sim.advance(6)`);
        await page.waitFor(`${doc}.getElementById("shell").dataset.remote === "0"`);
        run.eq(await page.eval(`${mock}.sim.runningStep()`), null, `${lang}：一轮结束后回到连接页`);

        // 回执晚到：等回执期间点了取消，回执回来后要补发取消，不留下用户取消过的检测
        const cancels = () => page.eval(`${mock}.calls.filter((c) => c.name === "cancelStep").length`);
        const before = await cancels();
        await page.eval(`${mock}.holdStart()`);
        await click(part("connect-reread"));
        run.eq(
            await page.eval(`${doc}.getElementById("shell").dataset.remote`),
            "1",
            `${lang}：等回执时已切进运行视图`,
        );
        await click(part("cancel"));
        await page.waitFor(`${doc}.getElementById("shell").dataset.remote === "0"`);
        await page.eval(`${mock}.releaseStart()`);
        await page.waitFor(`${mock}.calls.filter((c) => c.name === "cancelStep").length >= ${before + 2}`);
        run.eq(await page.eval(`${mock}.sim.runningStep()`), null, `${lang}：回执晚到的那一轮被补发取消`);

        await open(lang, "bandwidthReport");
        run.check((await read(notice))?.includes(copy.mic), `${lang}：报告显示话筒归因`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：报告不裁字、不压字`);
        run.eq(await read(pillWord), copy.pillLacking, `${lang}：电平卡标出高频缺失`);
        const detail = await openNoiseDetail();
        run.check(detail?.includes(copy.sentenceSource) && /38[.,]0 dB/.test(detail), `${lang}：人声详情有来源与读数`);
        run.eq(await count(`${part("detail")} ${spec} svg[role="img"]`), 1, `${lang}：人声详情画频谱图`);
        run.eq(await count(`${part("detail")} ${spec} svg .bw__mark--dashed`), 0, `${lang}：话筒缺高频详情无截断虚线`);
        await click(part("detail-close"));
        await click(part("bandwidth-reread"));
        await page.waitFor(`!!${q(part("connect"))}`);
        run.check(await read(part("connect-sentence")), "报告按钮返回连接页");

        // 13 kHz 高频异常：电平卡标签、报告文案与详情频谱图
        await open(lang, "bandwidthVoiceCutoff");
        await go("report");
        await page.waitFor(`!!${q(notice)}`);
        run.eq(await read(pillWord), copy.pillCutoff, `${lang}：13 kHz 电平卡标签`);
        const cutNotice = await read(notice);
        run.check(cutNotice?.includes(copy.cutoff) && cutNotice?.includes(copy.cutoffKhz), `${lang}：13 kHz 报告文案`);
        run.check(!cutNotice?.includes(copy.forbidNormal), `${lang}：13 kHz 报告不出现“${copy.forbidNormal}”`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：13 kHz 报告不裁字、不压字`);
        await openNoiseDetail();
        run.eq(await count(`${part("detail")} ${spec} svg .bw__mark--dashed`), 1, `${lang}：13 kHz 详情有截断虚线`);
        await click(part("detail-close"));

        // 4 kHz 路径截断：报告文案带截止频率，详情画频谱图与截断虚线
        await open(lang, "bandwidthPath4k");
        await go("report");
        await page.waitFor(`!!${q(notice)}`);
        run.eq(await read(pillWord), copy.pillLacking, `${lang}：4 kHz 电平卡标签`);
        run.check((await read(notice))?.includes(copy.path42), `${lang}：4 kHz 报告写出截止频率`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：4 kHz 报告不裁字、不压字`);
        await openNoiseDetail();
        run.eq(await count(`${part("detail")} ${spec} svg .bw__mark--dashed`), 1, `${lang}：4 kHz 详情有截断虚线`);
        await click(part("detail-close"));

        await open(lang, "bandwidthSpeech");
        run.check((await read(part("position-bandwidth")))?.includes(copy.ok), `${lang}：位置步显示朗读结论`);
        run.eq(await count(`${part("result")} ${spec} svg[role="img"]`), 1, `${lang}：位置步显示朗读频谱图`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：位置步不裁字、不压字`);
        await checkNote(part("position-bandwidth"), { plain: [copy.ok] }, `${lang} 距离页高频正常`);
        // 没有低频结论时右栏不可聚焦，最长的一条高频警告（话筒缺高频）放进红条后也不能让右栏滚动。
        // 朗读结果与 results.bandwidth 一起换（和场景夹具一样），页面才会按新结果重画
        await page.eval(`${mock}.mutate((s) => {
            const mic = { ...${JSON.stringify(SCENES.bandwidthMic().connect.bandwidth)}, source: "speech" };
            s.speechBandwidth = mic;
            s.results.bandwidth = { ...mic };
        })`);
        // 距离页的红条用短句，完整的原句在 title 里
        await page.waitFor(`${q(part("position-bandwidth"))}?.textContent.includes(${JSON.stringify(S.lacking)})`);
        await checkNote(
            part("position-bandwidth"),
            { bars: [R(S.lacking)], titles: [[copy.mic]] },
            `${lang} 距离页话筒缺高频`,
        );
        await checkPositionFit(`${lang} 距离页话筒缺高频`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：距离页带红条不裁字、不压字`);
        await go("quiet");
        await page.waitFor(`${q(part("result"))}?.dataset.step === "quiet"`);
        run.eq(await read(part("bandwidth")), null, "安静步不显示正常块");

        const checkLowCopy = (message, high, place, low = copy.lowPath) =>
            run.check(message?.includes(high) && message?.includes(low), `${lang} ${place}：同时显示高频和低频结论`);
        const checkMarks = async (frequencies) => {
            const marks = await page.eval(`(() => {
                const svg = ${q(`${spec} svg`)};
                const view = svg.viewBox.baseVal;
                const marks = [...svg.querySelectorAll(".bw__mark--dashed")];
                const labels = [...svg.querySelectorAll(".bw__label")].map(node => {
                    const {x, y, width, height} = node.getBBox();
                    return {x, y, right: x + width, bottom: y + height};
                });
                return {
                    xs: marks.map(line => Number(line.getAttribute("x1"))).sort((a, b) => a - b),
                    vertical: marks.every(line => line.getAttribute("x1") === line.getAttribute("x2")),
                    width: view.width,
                    inBounds: labels.every(b => b.x >= 0 && b.right <= view.width && b.y >= 0 && b.bottom <= view.height),
                    separate: labels.length < 2 || labels[0].right <= labels[1].x || labels[1].right <= labels[0].x ||
                        labels[0].bottom <= labels[1].y || labels[1].bottom <= labels[0].y,
                };
            })()`);
            const xs = frequencies.map((hz) => 12 + ((marks.width - 24) * Math.log(hz / 20)) / Math.log(1000));
            run.check(
                marks.xs.length === xs.length && xs.every((x, i) => Math.abs(marks.xs[i] - x) < 0.01) && marks.vertical,
                `${lang}：虚线与截止频率的横坐标一致`,
            );
            run.eq(await count(`${spec} .bw__label`), frequencies.length, `${lang}：每条虚线各有一个标签`);
            run.check(marks.inBounds && marks.separate, `${lang}：频率标签不重叠、不出界`);
        };
        for (const [scene, high, frequencies, shortHigh] of [
            ["bandwidthLowCut", copy.ok, [300], null],
            ["bandwidthPhone", copy.phoneHigh, [300, 3400], S.phone],
        ]) {
            await open(lang, scene);
            checkLowCopy(await read(line), high, "连接页");
            // 只有低频缺失时“高频正常”留在红条上方；电话频带的高频缺失和低频缺失合在同一个红条里
            const note =
                scene === "bandwidthLowCut"
                    ? { plain: [high], bars: [R(copy.lowPath)] }
                    : { bars: [R(high, copy.lowPath)] };
            await checkNote(line, note, `${lang} ${scene}：连接页`);
            await checkLive([high, copy.lowPath], `${lang} ${scene}`);
            await checkMarks(frequencies);
            run.check(
                await page.eval(`[...${doc}.querySelectorAll('${spec} .bw__label')].some(n =>
                    n.textContent.replace(/\\s+/g, " ") === ${JSON.stringify(copy.lowLabel)})`),
                `${lang}：低频标签使用整数 Hz`,
            );
            run.check(
                await page.eval(`[...${doc}.querySelectorAll('${spec} .bw__band[data-tone="missing"]')].some(n =>
                    Number(n.getAttribute("x")) < 240 && /0\\.22\\)$/.test(${win}.getComputedStyle(n).fill))`),
                `${lang}：低频缺失画在频谱左侧，使用淡红色`,
            );
            run.check(
                (await page.eval(`${q(`${spec} svg`)}.getAttribute("aria-label")`)).includes("300"),
                "读屏能获知低频截止",
            );
            run.eq(await pageLayoutProblems(page, doc, win), [], `${lang} ${scene}：连接页不裁字、不压字`);
            await go("position");
            await page.waitFor(`!!${q(part("position-bandwidth"))}`);
            await page.eval(`Promise.all(${q(".stk__track")}.getAnimations().map(a => a.finished))`);
            // 距离页：高频正常照旧是普通文字；警告用短句，完整的原句在条的 title 里
            const shortNote = shortHigh
                ? { bars: [R(shortHigh, S.low)], titles: [[high, copy.lowPath]] }
                : { plain: [high], bars: [R(S.low)], titles: [[copy.lowPath]] };
            await checkNote(part("position-bandwidth"), shortNote, `${lang} ${scene}：距离页`);
            await checkMarks(frequencies);
            run.eq(await pageLayoutProblems(page, doc, win), [], `${lang} ${scene}：距离页不裁字、不压字`);
            await checkPositionFit(`${lang} ${scene}`);

            await go("report");
            await page.waitFor(`!!${q(part("report-page"))}`);
            checkLowCopy(await read(notice), high, "报告");
            // 电平卡带宽标签的完整说明：以前在 title 里，现在在 data-tip 里（界面自己的提示框）
            checkLowCopy(
                await page.eval(`${q(pill)}.dataset.tip.toLowerCase().replace(/\\s+/g, " ")`),
                high.toLowerCase(),
                "电平卡悬停说明",
            );
            // 悬停说明不给读屏，标签里另放一份视觉隐藏的同一份说明（一条一行连成一段），读屏拿到的不比以前少
            const [pillSay, pillTip] = await page.eval(
                `[${q(pill)}.querySelector(".sr-only")?.textContent, ${q(pill)}.dataset.tip.split("\\n").join(" ")]`,
            );
            run.eq(pillSay, pillTip, `${lang}：电平卡带宽标签的读屏文字与悬停说明相同`);
            run.eq(await page.eval(`${q(notice)}?.dataset.tone`), "amber", `${lang}：报告带宽项为琥珀色`);
            run.eq(await page.eval(`${q(pill)}.dataset.tone`), "amber", `${lang}：电平卡带宽标签为琥珀色`);
            run.eq(
                await read(pillWord),
                frequencies.length === 1 ? copy.pillLow : copy.pillLacking,
                `${lang}：电平卡带宽标签`,
            );
            run.eq(await pageLayoutProblems(page, doc, win), [], `${lang} ${scene}：报告不裁字、不压字`);
            await openNoiseDetail();
            await checkMarks(frequencies);
            await click(part("detail-close"));
        }

        // 声音归因与截止频率取整。
        await open(lang, "bandwidthLowCut");
        await page.eval(`${mock}.mutate(s => {
            s.connect.bandwidth.lowCutReason = "voice";
            s.connect.bandwidth.lowCutHz = 300.4;
        })`);
        checkLowCopy(await read(line), copy.ok, "连接页的声音归因", copy.lowVoice);
        run.check(
            (await read(`${spec} .bw__label`))?.replace(/\s+/g, " ") === copy.lowLabel,
            `${lang}：低频截止四舍五入`,
        );

        // 最长的组合：话筒缺高频加低频缺失。连接页的红条不压住频谱图、不把按钮挤出卡片；
        // 距离页右栏也要放得下：不需要滚动，推荐距离完整可见。
        await open(lang, "bandwidthLowCut");
        await page.eval(`${mock}.mutate((s) => {
            for (const bw of [s.connect.bandwidth, s.speechBandwidth])
                Object.assign(bw, { state: "lacking", cause: "mic", lackingFromHz: 8000 });
        })`);
        await page.waitFor(`${q(line)}?.textContent.includes(${JSON.stringify(copy.mic)})`);
        await checkNote(line, { bars: [R(copy.mic, copy.lowPath)] }, `${lang} 最长组合：连接页`);
        await checkConnectFit(`${lang} 最长组合`);
        await go("position");
        await page.waitFor(`${q(part("position-bandwidth"))}?.textContent.includes(${JSON.stringify(S.lacking)})`);
        await page.eval(`Promise.all(${q(".stk__track")}.getAnimations().map(a => a.finished))`);
        await checkNote(
            part("position-bandwidth"),
            { bars: [R(S.lacking, S.low)], titles: [[copy.mic, copy.lowPath]] },
            `${lang} 最长组合：距离页`,
        );
        // 原来这里只要求“放不下时能用键盘滚动”；现在要求右栏根本不需要滚动，推荐距离不被推到可视区以外
        await checkPositionFit(`${lang} 最长组合`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang} 最长组合：距离页不裁字、不压字`);

        // 其余带频率的组合：路径截断 7.5 kHz、高频异常 13 kHz，各加低频缺失；距离页的短句也带频率
        for (const [name, patch, word, shortWord] of [
            [
                "路径截断 7.5 kHz",
                { state: "lacking", cause: "path", voiceCutoffHz: 7500, lackingFromHz: 7500 },
                copy.path75,
                S.path75,
            ],
            [
                "高频异常 13 kHz",
                { state: "cutoff", cause: "path", voiceCutoffHz: 13000, lackingFromHz: 13000 },
                copy.cutoff,
                S.cutoff,
            ],
        ]) {
            await open(lang, "bandwidthLowCut");
            await page.eval(`${mock}.mutate((s) => {
                for (const bw of [s.connect.bandwidth, s.speechBandwidth]) Object.assign(bw, ${JSON.stringify(patch)});
            })`);
            await page.waitFor(`${q(line)}?.textContent.replace(/\\s+/g, " ").includes(${JSON.stringify(word)})`);
            await go("position");
            await page.waitFor(
                `${q(part("position-bandwidth"))}?.textContent.replace(/\\s+/g, " ").includes(${JSON.stringify(shortWord)})`,
            );
            await page.eval(`Promise.all(${q(".stk__track")}.getAnimations().map(a => a.finished))`);
            const label = `${lang} ${name}加低频缺失`;
            await checkNote(
                part("position-bandwidth"),
                { bars: [R(shortWord, S.low)], titles: [[word, copy.lowPath]] },
                `${label}：距离页`,
            );
            await checkPositionFit(label);
            run.eq(await pageLayoutProblems(page, doc, win), [], `${label}：距离页不裁字、不压字`);
        }

        // 无法判断加低频缺失：用现成的低频缺失夹具，把高频改成“被底噪掩盖、无法判断”（无法判断里最长的一条）。
        // 连接页琥珀条在前、红条在后，各一个；距离页不显示无法判断的高频，只有低频的红条。
        await open(lang, "bandwidthLowCut");
        await page.eval(`${mock}.mutate((s) => {
            for (const bw of [s.connect.bandwidth, s.speechBandwidth, s.results.bandwidth])
                Object.assign(bw, { state: "unknown", unknownReason: "hf-masked" });
        })`);
        await page.waitFor(`${q(line)}?.textContent.replace(/\\s+/g, " ").includes(${JSON.stringify(copy.masked)})`);
        await checkNote(line, { bars: [A(copy.masked), R(copy.lowPath)] }, `${lang} 无法判断加低频缺失：连接页`);
        await checkLive([copy.masked, copy.lowPath], `${lang} 无法判断加低频缺失`);
        await checkConnectFit(`${lang} 无法判断加低频缺失`);
        await go("position");
        await page.waitFor(`${q(part("result"))}?.dataset.step === "position"`);
        await page.eval(`Promise.all(${q(".stk__track")}.getAnimations().map(a => a.finished))`);
        await checkNote(
            part("position-bandwidth"),
            { bars: [R(S.low)], titles: [[copy.lowPath]] },
            `${lang} 无法判断加低频缺失：距离页`,
        );
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang} 无法判断加低频缺失：距离页不裁字、不压字`);

        await open(lang, "bandwidthPhone");
        const lowOnly = SCENES.bandwidthLowCut().speechBandwidth;
        await page.eval(`${mock}.mutate(s => {
            for (const bw of [s.connect.bandwidth, s.results.bandwidth]) {
                bw.stale = true;
                bw.spectrumTone = ${JSON.stringify(lowOnly.spectrumTone.map((tone) => (tone === "missing" ? tone : "none")))};
            }
            s.speechBandwidth = ${JSON.stringify({ ...lowOnly, state: "unknown" })};
        })`);
        const checkOnlyLow = (message, place) =>
            run.check(
                message?.includes(copy.lowPath) && !message.includes(copy.phoneHigh),
                `${lang} ${place}：只显示新低频`,
            );
        checkOnlyLow(await read(line), "连接页");
        if (await count(`${spec} svg`)) await checkMarks([300]);
        else run.check(false, `${lang}：高频过期时仍有低频频谱图`);
        await go("position");
        await page.waitFor(`${q(part("result"))}?.dataset.step === "position"`);
        // 距离页用短句：只有新低频的那一句，完整的原句在 title 里
        await checkNote(
            part("position-bandwidth"),
            { bars: [R(S.low)], titles: [[copy.lowPath]] },
            `${lang} 高频过期：距离页只显示新低频`,
        );
        await go("report");
        await page.waitFor(`!!${q(part("report-page"))}`);
        checkOnlyLow(await read(notice), "报告");
        checkOnlyLow(await page.eval(`${q(pill)}.dataset.tip.replace(/\\s+/g, " ")`), "电平卡");
        run.eq(await read(pillWord), copy.pillLow, `${lang}：电平卡显示新低频标签`);
        run.eq(await page.eval(`${q(pill)}.dataset.tone`), "amber", `${lang}：新低频标签仍为琥珀色`);
        await openNoiseDetail();
        if (await count(`${spec} svg`)) await checkMarks([300]);
        else run.check(false, `${lang}：高频过期时详情仍有低频频谱图`);
        await click(part("detail-close"));

        // 通过假桥报告挪了位置，高低频一起过期（调增益时原生只让底噪那份过期，低频仍有效）。
        await page.eval(`${mock}.reportChange("position")`);
        run.eq(await read(notice), null, `${lang}：两边都过期时报告没有提示`);
        run.eq(
            await page.eval(`${q(pill)}.hidden && !${q(pill)}.dataset.tip`),
            true,
            `${lang}：两边都过期时电平卡没有提示`,
        );
        await go("connect");
        run.check(!(await read(line)), `${lang}：两边都过期时连接页没有提示`);
        run.eq(await count(`${part("connect")} ${spec}`), 0, `${lang}：两边都过期时没有人声频谱图`);

        // 用正常高频验证缺测和旧快照，避免高频警告掩盖低频误报。
        for (const patch of [
            ...["no-pause", "sample-rate", "too-short", "invalid-input", "future-reason"].map(
                (reason) => `bw.lowCutState = "unknown"; bw.lowCutReason = ${JSON.stringify(reason)}`,
            ),
            "delete bw.lowCutState; delete bw.lowCutReason; delete bw.lowCutHz; delete bw.f0Hz",
        ]) {
            await open(lang, "bandwidthLowCut");
            await page.eval(`${mock}.mutate(s => {
                s.connect.bandwidth.spectrumTone = ${JSON.stringify(SCENES.bandwidthOk().connect.bandwidth.spectrumTone)};
                for (const bw of [s.connect.bandwidth, s.results.bandwidth]) { ${patch}; }
            })`);
            run.check(!(await read(line))?.includes(copy.lowPath), `${lang}：连接页不显示无效低频结论`);
            run.eq(await count(`${spec} .bw__mark--dashed, ${spec} .bw__label`), 0, `${lang}：无效低频没有虚线与标签`);
            await go("report");
            await page.waitFor(`!!${q(part("report-page"))}`);
            run.eq(await read(notice), null, `${lang}：报告不显示无效低频结论`);
            run.eq(
                await page.eval(`${q(pill)}.hidden && !${q(pill)}.dataset.tip`),
                true,
                `${lang}：电平卡没有无效低频提示`,
            );
        }

        await open(lang, "bandwidthCutoff");
        run.check(await page.eval(`!!${q(part("bandwidth") + " svg .bw__mark")}`), "安静步显示断崖图");
        await go("report");
        await page.waitFor(`!!${q(notice)}`);
        run.check((await read(notice))?.includes("8 kHz"), "报告保留底噪断崖提示");
        const noiseDetail = await openNoiseDetail();
        run.check(/8 kHz/.test(noiseDetail) && /18[.,]0 dB/.test(noiseDetail), `${lang}：底噪详情有截止频率与余量`);
        run.eq(await count(`${part("detail")} ${spec}`), 0, `${lang}：底噪详情不画人声频谱图`);
        await click(part("detail-close"));
        await page.eval(`${mock}.mutate(s => { s.results.bandwidth.stale = true; })`);
        await page.waitFor(`!${q(notice)}`);
        run.eq(await read(notice), null, "报告隐藏过期结果");

        // 距离页右栏：各种人声结论 × 0–4 条建议，三种语言都要求右栏不需要滚动、推荐距离完整可见（余量写进日志）。
        // 条里是短句、title 与读屏是完整原句；有频谱图时保持 92；只有低频结论时右栏才能键盘聚焦。
        // 建议只列前两条（编号 1、2），多出来的写一行不编号的“另有 N 条建议”，两条及以下没有这一行。
        // 朗读结果、各卡的结果与建议一起换（results 变了页面才重画），等结果面板换成新节点再量
        const lowSpeech = SCENES.bandwidthLowCut().speechBandwidth;
        const asSpeech = (scene) => ({ ...SCENES[scene]().connect.bandwidth, source: "speech" });
        // [名字, 朗读结果, 结论块]：两条警告与只有低频时右栏加宽、可聚焦；只有高频警告、只有高频正常、没有人声结论时不加宽、不可聚焦
        const combos = [
            [
                "话筒缺高频加低频缺失",
                { ...lowSpeech, state: "lacking", cause: "mic", lackingFromHz: 8000 },
                { bars: [R(S.lacking, S.low)], titles: [[copy.mic, copy.lowPath]] },
            ],
            [
                "路径截断 7.5 kHz 加低频缺失",
                { ...lowSpeech, state: "lacking", cause: "path", voiceCutoffHz: 7500, lackingFromHz: 7500 },
                { bars: [R(S.path75, S.low)], titles: [[copy.path75, copy.lowPath]] },
            ],
            [
                "高频异常 13 kHz 加低频缺失",
                { ...lowSpeech, state: "cutoff", cause: "path", voiceCutoffHz: 13000, lackingFromHz: 13000 },
                { bars: [R(S.cutoff, S.low)], titles: [[copy.cutoff, copy.lowPath]] },
            ],
            [
                "电话频带",
                SCENES.bandwidthPhone().speechBandwidth,
                { bars: [R(S.phone, S.low)], titles: [[copy.phoneHigh, copy.lowPath]] },
            ],
            ["只有低频缺失", lowSpeech, { plain: [copy.ok], bars: [R(S.low)], titles: [[copy.lowPath]] }],
            ["只有高频偏暗", asSpeech("bandwidthDark"), { bars: [R(S.dark)], titles: [[copy.dark]] }],
            ["只有话筒缺高频", asSpeech("bandwidthMic"), { bars: [R(S.lacking)], titles: [[copy.mic]] }],
            ["只有高频正常", SCENES.bandwidthSpeech().speechBandwidth, { plain: [copy.ok] }],
            ["没有人声结论", null, null],
        ];
        await open(lang, "bandwidthLowCut");
        await go("position");
        await page.waitFor(`${q(part("result"))}?.dataset.step === "position"`);
        await page.eval(`Promise.all(${q(".stk__track")}.getAnimations().map(a => a.finished))`);
        const actText = (key, vars = {}) =>
            flat(
                Object.entries({ oneMore: lang === "fr" ? "Un" : 1, angle: "15–30°", ...vars }).reduce(
                    (s, [k, v]) => s.split(`{${k}}`).join(String(v)),
                    flowStrings[lang][key],
                ),
            );
        for (const [name, speech, note] of combos)
            for (const list of ADVICE_SETS) {
                const { results, advice } = adviceState(list);
                await page.eval(`window.__oldResult = ${q(part("result"))}; ${mock}.mutate((s) => {
                    Object.assign(s.results, ${JSON.stringify(results)}, { bandwidth: ${JSON.stringify(speech)} });
                    Object.assign(s.advice, ${JSON.stringify(advice)});
                    s.speechBandwidth = ${JSON.stringify(speech)};
                })`);
                await page.waitFor(
                    `${q(part("result"))} !== window.__oldResult && ${q(part("result"))}?.dataset.step === "position"`,
                );
                await page.eval(`${doc}.fonts.ready.then(() => 1)`);
                const label = `${lang} ${name}，${list.length} 条建议`;
                const got = await page.eval(`(() => {
                    const r = ${q(part("result"))};
                    const more = r.querySelector('[data-part="acts-more"]');
                    return {
                        acts: [...r.querySelectorAll(".res__acts li")].map((li) => ({
                            n: li.querySelector(".pn__n")?.textContent ?? null,
                            text: li.lastElementChild.textContent,
                        })),
                        more: more && {
                            text: more.textContent,
                            role: more.getAttribute("role"),
                            numbered: !!more.closest("ol, li") || !!more.querySelector(".pn__n"),
                            live: !!more.closest("[aria-live], [role=status], [role=alert]"),
                        },
                    };
                })()`);
                const shown = list.slice(0, ACTS_MAX);
                run.eq(
                    got.acts.map((a) => a.n),
                    shown.map((_, i) => String(i + 1)),
                    `${label}：右栏列 ${shown.length} 条建议，编号从 1 起`,
                );
                run.eq(
                    got.acts.map((a) => flat(a.text)),
                    shown.map((id) => actText(ACT_KEY[id])),
                    `${label}：列的是前 ${shown.length} 条（“靠近一点”在第一条，其余按卡的顺序）`,
                );
                const extra = list.length - ACTS_MAX;
                if (extra > 0) {
                    run.eq(
                        got.more && flat(got.more.text),
                        actText(extra === 1 ? "flow.rs.more.one" : "flow.rs.more", { n: extra }),
                        `${label}：建议下面一行写另有 ${extra} 条，指到报告里标红的卡`,
                    );
                    run.check(
                        got.more && got.more.role === null && !got.more.numbered && !got.more.live,
                        `${label}：“另有”那一行是普通文字：不编号、不带 role、不在公告区里`,
                    );
                } else run.eq(got.more, null, `${label}：两条及以下没有“另有”那一行`);
                if (note) await checkNote(part("position-bandwidth"), note, `${label}：距离页`);
                else run.eq(await count(part("position-bandwidth")), 0, `${label}：没有人声结论时没有结论块`);
                run.eq(
                    await page.eval(`${q(`${part("result")} ${spec} svg`)}?.viewBox.baseVal.height ?? null`),
                    speech ? 92 : null,
                    `${label}：${speech ? "频谱图保持 92" : "没有频谱图"}`,
                );
                const fit = await positionFit();
                run.check(fit.over <= 0, `${label}：距离页右栏不需要滚动（多出 ${fit.over} px）`);
                run.check(fit.recVisible, `${label}：推荐距离完整可见（余量 ${fit.slack} px）`);
                const low = !!note?.titles?.some((ts) => ts.includes(copy.lowPath));
                run.eq(
                    fit.focusable,
                    low,
                    `${label}：右栏${low ? "可以" : "不能"}键盘聚焦（tabindex 只在有低频结论时给）`,
                );
                run.log(`  ${label}：${fit.over > 0 ? `差 ${fit.over}` : `余量 ${fit.slack}`} px`);
                run.eq(await pageLayoutProblems(page, doc, win), [], `${label}：距离页不裁字、不压字`);
            }

        // 报告：右栏省掉的每条建议，在报告上对应的那张卡标红（较差），点开详情能看到这条建议（详情里是完整的那一句）
        for (const list of ADVICE_SETS.filter((l) => l.length > ACTS_MAX)) {
            await open(lang, "bandwidthLowCut");
            const { results, advice } = adviceState(list);
            await page.eval(`${mock}.mutate((s) => {
                Object.assign(s.results, ${JSON.stringify(results)});
                Object.assign(s.advice, ${JSON.stringify(advice)});
            })`);
            await go("report");
            await page.waitFor(`!!${q(part("report-page"))}`);
            for (const id of list.slice(ACTS_MAX)) {
                const card = CARD_OF[id];
                const label = `${lang} ${list.length} 条建议时省掉的${card}`;
                const face = await page.eval(`(() => {
                    const c = ${q(`${part("report-page")} .rc[data-card="${card}"]`)};
                    if (!c) return null;
                    const cs = ${win}.getComputedStyle(c);
                    return {
                        tone: c.dataset.tone,
                        border: cs.borderTopColor.replace(/\\s+/g, ""),
                        red: ${win}.getComputedStyle(${doc}.documentElement).getPropertyValue("--sem-red").replace(/\\s+/g, ""),
                    };
                })()`);
                run.check(
                    face?.tone === "red" && face.red !== "" && face.border.startsWith(`rgba(${face.red},`),
                    `${label}：报告上这张卡标红（data-tone=red，顶边是红色：${face?.border}）`,
                );
                await click(`${part("card-open")}[data-card="${card}"]`);
                await page.waitFor(`${doc}.querySelector(".dt")?.dataset.card === ${JSON.stringify(card)}`);
                const notes = await read(detailNotes);
                run.check(
                    !!notes && flat(notes).includes(actText(`flow.tip.${TIP_ADVICE[id]}`)),
                    `${label}：详情里能看到这条建议`,
                );
                await click(part("detail-close"));
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
run.finish();

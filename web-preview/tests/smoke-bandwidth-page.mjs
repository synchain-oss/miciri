// SPDX-License-Identifier: GPL-3.0-or-later

import { launchBrowser, findBrowser, NO_BROWSER_HINT } from "./lib/browser.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";
import { SCENES } from "../mock/report-fixtures.js";

const run = createRun("人声带宽（页面）");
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
        await page.goto(`${server.url}/web-preview/index.html?lang=${lang}&scene=${scene}`);
        await page.waitFor(`${doc}?.documentElement.dataset.ready === "1"`);
    };
    const click = async (selector) => {
        run.check(await page.eval(`!!${q(selector)}`), `有按钮 ${selector}`);
        return page.eval(`${q(selector)}?.click()`);
    };
    const go = (step) => click(`.step[data-step="${step}"]`);
    const line = part("connect-bandwidth");
    const notice = part("bandwidth-notice");
    const pill = part("bandwidth-pill");
    const spec = part("voice-spectrum");
    const detailNotes = `${part("detail")} .dt__notes`;
    const openNoiseDetail = async () => {
        await click(`${part("card-open")}[data-card="noise"]`);
        await page.waitFor(`!!${q(detailNotes)}`);
        return read(detailNotes);
    };
    const count = (s) => page.eval(`${doc}.querySelectorAll(${JSON.stringify(s)}).length`);
    for (const [lang, copy] of Object.entries({
        zh: {
            sentence: "四十七，七十四，三十四，四十三。",
            ok: "高频正常",
            mic: "话筒本身",
            path75: "约 7.5 kHz",
            path42: "约 4.2 kHz",
            cutoff: "高频发现异常",
            cutoffKhz: "13 kHz",
            forbidNormal: "正常",
            low: "声音偏小",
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
            mic: "mic itself",
            path75: "about 7.5 kHz",
            path42: "about 4.2 kHz",
            cutoff: "High-frequency anomaly",
            cutoffKhz: "13 kHz",
            forbidNormal: "normal",
            low: "level is too low",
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
            mic: "micro lui-même",
            path75: "environ 7,5 kHz",
            path42: "environ 4,2 kHz",
            cutoff: "Anomalie dans les aigus",
            cutoffKhz: "13 kHz",
            forbidNormal: "normales",
            low: "niveau est trop faible",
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
        await open(lang);
        // 首屏只有说明和“开始”，点了才出大字例句，免得没点就开始读
        run.eq(await read(part("connect-sentence")), null, `${lang}：首屏不预先显示例句`);
        run.eq(await count(spec), 0, `${lang}：未听到声音时不画频谱图`);
        const scenes = [
            ["bandwidthOk", copy.ok, false],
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
        await page.eval(`${mock}.mutate((s) => {
            s.connect.bandwidth.stale = false;
            s.connect.bandwidth.spectrumSpeechDb = null;
            s.connect.bandwidth.spectrumNoiseDb = null;
            s.connect.bandwidth.spectrumTone = null;
        })`);
        await page.waitFor(`!!${q(line)} && ${q(line)}.textContent.includes(${JSON.stringify(copy.low)})`);
        run.eq(await count(spec), 0, `${lang}：缺频谱数据时不画图`);

        await page.eval(`window.live = ${q(part("connect-bandwidth-live"))};
            ${mock}.mutate(s => { s.connect.bandwidth.unknownReason = "invalid-input"; })`);
        if (await page.eval(`!!${q(line)}`))
            await page.waitFor(`${q(line)}?.textContent.includes(${JSON.stringify(copy.other)})`);
        run.check((await read(line))?.includes(copy.other), `${lang}：未知理由回退`);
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
        run.eq(await read(pill), copy.pillLacking, `${lang}：电平卡标出高频缺失`);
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
        run.eq(await read(pill), copy.pillCutoff, `${lang}：13 kHz 电平卡标签`);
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
        run.eq(await read(pill), copy.pillLacking, `${lang}：4 kHz 电平卡标签`);
        run.check((await read(notice))?.includes(copy.path42), `${lang}：4 kHz 报告写出截止频率`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：4 kHz 报告不裁字、不压字`);
        await openNoiseDetail();
        run.eq(await count(`${part("detail")} ${spec} svg .bw__mark--dashed`), 1, `${lang}：4 kHz 详情有截断虚线`);
        await click(part("detail-close"));

        await open(lang, "bandwidthSpeech");
        run.check((await read(part("position-bandwidth")))?.includes(copy.ok), `${lang}：位置步显示朗读结论`);
        run.eq(await count(`${part("result")} ${spec} svg[role="img"]`), 1, `${lang}：位置步显示朗读频谱图`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：位置步不裁字、不压字`);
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
        for (const [scene, high, frequencies] of [
            ["bandwidthLowCut", copy.ok, [300]],
            ["bandwidthPhone", copy.phoneHigh, [300, 3400]],
        ]) {
            await open(lang, scene);
            checkLowCopy(await read(line), high, "连接页");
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
            checkLowCopy(await read(part("position-bandwidth")), high, "距离页");
            await checkMarks(frequencies);
            run.eq(await pageLayoutProblems(page, doc, win), [], `${lang} ${scene}：距离页不裁字、不压字`);

            await go("report");
            await page.waitFor(`!!${q(part("report-page"))}`);
            checkLowCopy(await read(notice), high, "报告");
            checkLowCopy(
                await page.eval(`${q(pill)}.title.toLowerCase().replace(/\\s+/g, " ")`),
                high.toLowerCase(),
                "电平卡 title",
            );
            run.eq(await page.eval(`${q(notice)}?.dataset.tone`), "amber", `${lang}：报告带宽项为琥珀色`);
            run.eq(await page.eval(`${q(pill)}.dataset.tone`), "amber", `${lang}：电平卡带宽标签为琥珀色`);
            run.eq(
                await read(pill),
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
        checkOnlyLow(await read(part("position-bandwidth")), "距离页");
        await go("report");
        await page.waitFor(`!!${q(part("report-page"))}`);
        checkOnlyLow(await read(notice), "报告");
        checkOnlyLow(await page.eval(`${q(pill)}.title.replace(/\\s+/g, " ")`), "电平卡");
        run.eq(await read(pill), copy.pillLow, `${lang}：电平卡显示新低频标签`);
        run.eq(await page.eval(`${q(pill)}.dataset.tone`), "amber", `${lang}：新低频标签仍为琥珀色`);
        await openNoiseDetail();
        if (await count(`${spec} svg`)) await checkMarks([300]);
        else run.check(false, `${lang}：高频过期时详情仍有低频频谱图`);
        await click(part("detail-close"));

        // 通过假桥报告挪了位置，高低频一起过期（调增益时原生只让底噪那份过期，低频仍有效）。
        await page.eval(`${mock}.reportChange("position")`);
        run.eq(await read(notice), null, `${lang}：两边都过期时报告没有提示`);
        run.eq(await page.eval(`${q(pill)}.hidden && !${q(pill)}.title`), true, `${lang}：两边都过期时电平卡没有提示`);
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
            run.eq(await page.eval(`${q(pill)}.hidden && !${q(pill)}.title`), true, `${lang}：电平卡没有无效低频提示`);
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
    }
} finally {
    await browser.close();
    server.close();
}
run.finish();

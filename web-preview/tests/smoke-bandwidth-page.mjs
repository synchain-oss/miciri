// SPDX-License-Identifier: GPL-3.0-or-later

import { launchBrowser, findBrowser, NO_BROWSER_HINT } from "./lib/browser.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";
import { SCENES } from "../mock/report-fixtures.js";

const run = createRun("人声高频（页面）");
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

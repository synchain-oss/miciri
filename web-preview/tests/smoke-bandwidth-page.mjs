// SPDX-License-Identifier: GPL-3.0-or-later

import { launchBrowser, findBrowser, NO_BROWSER_HINT } from "./lib/browser.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";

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
    const detailNotes = `${part("detail")} .dt__notes`;
    const openNoiseDetail = async () => {
        await click(`${part("card-open")}[data-card="noise"]`);
        await page.waitFor(`!!${q(detailNotes)}`);
        return read(detailNotes);
    };
    for (const [lang, [sentence, ok, mic, path, low, other]] of Object.entries({
        zh: [
            "四十七，七十四，三十四，四十三。",
            "高频正常",
            "话筒本身",
            "音频路径中被截断",
            "声音偏小",
            "请完整朗读例句",
        ],
        en: [
            "Six spoons of fresh snow peas.",
            "look normal",
            "mic itself",
            "cut off in the audio path",
            "level is too low",
            "Read the whole example sentence",
        ],
        fr: [
            "Ça sent le sucre et le citron.",
            "semblent normales",
            "micro lui-même",
            "coupées dans le trajet audio",
            "niveau est trop faible",
            "Lisez toute la phrase d’exemple",
        ],
    })) {
        await open(lang);
        // 首屏只有说明和“开始”，点了才出大字例句，免得没点就开始读
        run.eq(await read(part("connect-sentence")), null, `${lang}：首屏不预先显示例句`);
        for (const [scene, word] of Object.entries({
            bandwidthOk: ok,
            bandwidthMic: mic,
            bandwidthPath: path,
            bandwidthUnknown: low,
        })) {
            await open(lang, scene);
            const message = await read(line);
            run.check(message?.includes(word), `${lang} ${scene}：连接页最近一次尝试`);
            run.eq(await read(part("connect-sentence")), sentence, `${lang}：还能看到例句`);
            run.eq(await pageLayoutProblems(page, doc, win), [], `${lang} ${scene}：连接页不裁字、不压字`);
        }
        await page.eval(`window.live = ${q(part("connect-bandwidth-live"))};
            ${mock}.mutate(s => { s.connect.bandwidth.unknownReason = "invalid-input"; })`);
        if (await page.eval(`!!${q(line)}`))
            await page.waitFor(`${q(line)}?.textContent.includes(${JSON.stringify(other)})`);
        run.check((await read(line))?.includes(other), `${lang}：未知理由回退`);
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
        run.eq(await read(part("words")), sentence, `${lang}：运行视图显示大字例句`);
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
        run.check((await read(notice))?.includes(mic), `${lang}：报告显示话筒归因`);
        run.eq(await pageLayoutProblems(page, doc, win), [], `${lang}：报告不裁字、不压字`);
        const labels = { zh: "高频缺失", en: "Missing highs", fr: "Aigus manquants" };
        run.eq(await read(pill), labels[lang], `${lang}：电平卡标出高频缺失`);
        const detail = await openNoiseDetail();
        const sentenceSource = { zh: "例句", en: "example sentence", fr: "phrase d’exemple" };
        run.check(detail?.includes(sentenceSource[lang]) && /38[.,]0 dB/.test(detail), `${lang}：人声详情有来源与读数`);
        await click(part("detail-close"));
        await click(part("bandwidth-reread"));
        await page.waitFor(`!!${q(part("connect"))}`);
        run.check(await read(part("connect-sentence")), "报告按钮返回连接页");

        await open(lang, "bandwidthSpeech");
        run.check((await read(part("position-bandwidth")))?.includes(ok), `${lang}：位置步显示朗读结论`);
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

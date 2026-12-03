// SPDX-License-Identifier: GPL-3.0-or-later

import { launchBrowser, findBrowser, NO_BROWSER_HINT } from "./lib/browser.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { startStaticServer } from "./lib/static-server.mjs";

const run = createRun("高频上限（页面）");
if (!findBrowser()) run.skip(NO_BROWSER_HINT);
const server = await startStaticServer(repoRoot());
const browser = await launchBrowser({ width: 1400, height: 1000 });
try {
    const page = await browser.newPage();
    const doc = "document.getElementById('frame').contentDocument";
    const mock = "window.__MICIRI_MOCK__";
    const q = (s) => `${doc}.querySelector(${JSON.stringify(s)})`;
    const read = async (s) => (await page.eval(`${q(s)}?.textContent ?? null`))?.replace(/\s+/g, " ") ?? null;
    const fit = (selector, parent) =>
        page.eval(`(() => {
            const n = ${q(selector)}, p = ${q(parent)};
            if (!n || !p) return false;
            const a = n.getBoundingClientRect(), b = p.getBoundingClientRect();
            return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1
                && n.scrollHeight <= n.clientHeight + 1 && n.scrollWidth <= n.clientWidth + 1;
        })()`);
    for (const [lang, words] of Object.entries({
        zh: ["没有发现高频截断", "底噪太低", "约 8 kHz", "由朗读判断", "这次的高频上限是朗读时判断的，见报告。"],
        en: [
            "No high-frequency cutoff detected",
            "The noise floor is too low",
            "about 8 kHz",
            "detected from speech",
            "The high-frequency limit was determined from speech. See the report.",
        ],
        fr: [
            "Aucune coupure",
            "Le bruit de fond est trop faible",
            "environ 8 kHz",
            "détectée à partir de la lecture",
            "La limite des hautes fréquences a été déterminée pendant la lecture. Consultez le rapport.",
        ],
    })) {
        for (const [state, scene] of Object.entries({
            ok: "bandwidthOk",
            unknown: "bandwidthUnknown",
            cutoff: "bandwidthCutoff",
            speech: "bandwidthSpeech",
        })) {
            await page.goto(`${server.url}/web-preview/index.html?lang=${lang}&scene=${scene}`);
            await page.waitFor(`${doc}?.documentElement.dataset.ready === "1"`);
            if (state === "speech") {
                await page.eval(`${mock}.mutate(s => {
                    s.results.deviceProcessing = { detected: true, longestZeroMs: 120 };
                    s.device.offlineRender = true;
                })`);
            }
            await page.eval(`${q('.step[data-step="quiet"]')}.click()`);
            await page.waitFor(`${q('[data-part="result"]')}?.dataset.step === "quiet"`);
            const section = '[data-part="bandwidth"]';
            const cutoff = state === "cutoff" || state === "speech";
            const curve = state === "ok" || state === "cutoff";
            const messageIndex = { ok: 0, unknown: 1, cutoff: 2, speech: 4 }[state];
            run.check(
                (await read(section))?.toLowerCase().includes(words[messageIndex].toLowerCase()),
                `${lang} ${state}：底噪文案`,
            );
            run.eq(await page.eval(`!!${q(section + " svg polyline")}`), curve, `${lang} ${state}：曲线`);
            run.eq(await page.eval(`!!${q(section + " .bw__mark")}`), state === "cutoff", `${lang} ${state}：截止线`);
            run.eq(await page.eval(`!!${q(section + " small")}`), curve, `${lang} ${state}：示意说明`);
            run.check(await fit(section, '[data-part="result"]'), `${lang} ${state}：曲线区在结果内`);
            run.check(await fit(".pn__cta", '[data-part="result"]'), `${lang} ${state}：底噪按钮在结果内`);
            const pill = '[data-part="bandwidth-pill"]';
            run.eq(await page.eval(`${q(pill)}?.hidden === false`), cutoff, `${lang} ${state}：输入提醒`);
            if (cutoff) {
                run.check(await fit(pill, '[data-part="input-card"]'), `${lang} ${state}：输入提醒未溢出`);
                run.check(
                    await page.eval(`!!${q(pill)}.title && ${q(pill)}.dataset.tone === "amber"`),
                    `${lang} ${state}：输入提醒有琥珀色和悬停说明`,
                );
            }
            await page.eval(`${q('.step[data-step="report"]')}.click()`);
            await page.waitFor(`!!${q('[data-part="report-page"]')}`);
            const notice = '[data-part="bandwidth-notice"]';
            const message = await read(notice);
            run.eq(
                await page.eval(`!!${q(".rp .sc-banner, .rp__banners, .rp[data-banners]")}`),
                false,
                `${lang} ${state}：报告不放横幅`,
            );
            run.eq(!!message, cutoff, `${lang} ${state}：报告提醒`);
            if (cutoff) {
                run.check(message?.includes(state === "cutoff" ? "8 kHz" : "11 kHz"), `${lang} ${state}：报告频率`);
                run.eq(message?.includes(words[3]), state === "speech", `${lang} ${state}：朗读说明`);
                if (state === "speech") {
                    await page.eval(`${mock}.mutate(s => { s.restored = true; })`);
                    await page.waitFor(`!!${q(".rp__restored")}`);
                }
                run.check(await fit(notice, ".rp"), `${lang} ${state}：提醒完整显示在报告内`);
                run.check(
                    await page.eval(`(() => {
                    const report = ${q(".rp")};
                    const line = ${q(notice)};
                    const range = ${doc}.createRange();
                    range.selectNodeContents(line.querySelector("span"));
                    const bounds = report.getBoundingClientRect();
                    const list = [...report.children];
                    return range.getClientRects().length === 1
                        && range.getBoundingClientRect().right <= bounds.right + 1
                        && list.every((n, j) => n.getBoundingClientRect().bottom <= bounds.bottom + 1
                            && (j === 0 || list[j - 1].getBoundingClientRect().bottom <= n.getBoundingClientRect().top + 1));
                })()`),
                    `${lang} ${state}：提醒只占一行，页顶文字和卡片依次排列`,
                );
                run.check(
                    await page.eval(`[...${q(".rp__grid")}.querySelectorAll(".rc")].every(
                    (n) => n.scrollWidth <= n.clientWidth + 1 && n.scrollHeight <= n.clientHeight + 1
                )`),
                    `${lang} ${state}：结果卡内容未溢出`,
                );
                await page.eval(`${q('[data-part="card-open"][data-card="noise"]')}.click()`);
                const details = '[data-part="detail"] .dt__notes';
                await page.waitFor(`!!${q(details)}`);
                const source = {
                    zh: ["底噪", "朗读"],
                    en: ["noise floor", "speech"],
                    fr: ["bruit de fond", "lecture"],
                }[lang][state === "speech" ? 1 : 0];
                const detailText = await read(details);
                run.check(
                    detailText?.includes(state === "speech" ? "11 kHz" : "8 kHz") &&
                        detailText.includes(source) &&
                        /18(?:[.,]0)? dB/.test(detailText),
                    `${lang} ${state}：底噪详情列出频率、来源和余量`,
                );
                await page.eval(`${q('[data-part="detail-close"]')}.click()`);
                await page.eval(`${mock}.mutate(s => { s.results.bandwidth.stale = true; })`);
                await page.waitFor(`${q(pill)}?.dataset.tone === "gray"`);
                run.eq(await read(notice), null, `${lang} ${state}：过期不显示报告提醒`);
            }
        }
    }
} finally {
    await browser.close();
    server.close();
}
run.finish();

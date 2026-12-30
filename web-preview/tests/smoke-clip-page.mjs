// SPDX-License-Identifier: GPL-3.0-or-later
//
// 只用来裁切的盒子滚不动，焦点和脚本都滚不走画面；连带几处按 macOS 上的实测改过的排版（页眉的空隙、数值与短语不从中间断行）。
// 起因与 WebKit 里的重现见 smoke-webkit-paging-page；这里用 Chromium 跑，不靠哪个引擎的行为，每次都跑。
//   ① 每一页、每个状态（翻页动画刚开始时、横幅、报告、录音页、详情、说明、选语言、大字屏）：把每个裁切盒子往右下滚，都滚不动；
//      认 overflow: clip 的和不认的（旧引擎的退路）各走一遍；
//   ② 对新卡片、上下露出的卡片、最后一个按钮 scrollIntoView：窗口、外壳、叠卡不滚，卡片留在原位，焦点在新卡片上；
//   ③ 本来该滚的没弄坏：带横幅的卡片、报告、录音页里，焦点到了看不见的控件上仍滚到它；
//   ④ 页眉：macOS 的 WebKit 给按钮自带 2 px 外边距，照样加上，布局不变，步骤条和两边之间各留 16 px 以上，两边一样，字不折行；
//   ⑤ 窗口比外壳小、缩放又锁在 1 时，body 也滚不走；
//   ⑥ 推荐距离按小句换行，“不大于 30 cm”不拆开；英文的 re-test 不从连字符处断。
//
// 用法：node web-preview/tests/smoke-clip-page.mjs [仓库根]

import { launchBrowser, findBrowser, NO_BROWSER_HINT } from "./lib/browser.mjs";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { scrolledClips, withoutClip } from "./lib/clip.mjs";

const ROOT = repoRoot();
const run = createRun("裁切的盒子滚不动（页面）");
if (!findBrowser()) run.skip(NO_BROWSER_HINT);

const FD = `document.getElementById("frame").contentDocument`;
const q = (sel) => `${FD}.querySelector(${JSON.stringify(sel)})`;
const MOCK = "window.__MICIRI_MOCK__";
const STEPS = ["connect", "direction", "gain", "quiet", "room", "position", "report", "phrase"];
/** 写了 overflow: clip 的盒子（理由见 shell.css 开头）。 */
const CLIPS = ["body", "#shell", ".stk", ".lt__slot"];
const BANNERS = `s.device.offlineRender = true; s.steps.gain.invalidReason = "rate-changed";`;

const server = await startStaticServer(ROOT);
const legacy = await startStaticServer(ROOT, { rewrite: withoutClip });
const browser = await launchBrowser({ width: 1120, height: 700 });
try {
    const page = await browser.newPage();
    const open = (query, url = server.url) => {
        old = url === legacy.url;
        return page.openPreview(`${url}/web-preview/index.html${query}`);
    };
    let old = false;
    // 旧引擎里放行一处：没有声音时电平管的峰值线停在管底下面 2 px，管子能滚这 2 px。里面没有能聚焦的东西，滚不走画面
    const scan = async () =>
        (await page.eval(`(${scrolledClips})(${FD})`)).filter((x) => !old || x !== "div.lt__slot 0×2");
    const still = async (label) => run.eq(await scan(), [], `${label}：裁切的盒子都滚不动`);
    const frames = (n) =>
        page.eval(
            `new Promise((done) => { let n = ${n}; const f = () => (n-- ? requestAnimationFrame(f) : done(true)); f(); })`,
        );
    /** 换到某一步，等新的一页画出来；翻页动画这时刚开始。 */
    const goStep = async (id) => {
        await page.eval(
            `(() => { const b = ${q(`.step[data-step="${id}"]`)}; if (b.getAttribute("aria-current") !== "step") b.click(); })()`,
        );
        await page.waitFor(`${q(".stk")}?.dataset.step === "${id}"`, { label: `到了 ${id}` });
    };
    const settled = () =>
        page.waitFor(
            `${FD}.getAnimations().every((a) => a.playState === "finished" || !a.effect?.target?.matches?.(".stk__track"))`,
            { label: "翻页动画放完" },
        );

    // ---- 判读自测：hidden 滚得动要报出，clip 与 auto 不报 ----
    {
        const got = await page.eval(`(() => {
            const d = document;
            d.body.replaceChildren(...["hidden", "clip", "auto", "visible"].map((overflow) => {
                const box = d.createElement("div");
                box.style.cssText = "width: 50px; height: 50px; overflow: " + overflow;
                box.append(d.createElement("p"));
                box.firstChild.style.cssText = "width: 90px; height: 80px; margin: 0";
                return box;
            }));
            const out = (${scrolledClips})(d);
            d.body.replaceChildren();
            return out;
        })()`);
        run.eq(got, ["div 40×30"], "自测：只报出 overflow: hidden 又放不下的那个");
    }

    // ---- ① 每一页、每个状态 ----
    for (const [name, url] of [
        ["", server.url],
        ["旧引擎的退路，", legacy.url],
    ]) {
        for (const lang of ["zh", "fr"]) {
            const at = `${name}${lang} `;
            await open(`?lang=${lang}`, url);
            run.eq(
                await page.eval(CLIPS.map((sel) => `getComputedStyle(${q(sel)}).overflowY`).join(' + " " + ')),
                CLIPS.map(() => (url === server.url ? "clip" : "hidden")).join(" "),
                `${at}${CLIPS.join("、")} 的裁切方式`,
            );
            for (const id of [...STEPS.slice(1), "connect"]) {
                await goStep(id);
                await still(`${at}${id}，刚翻页`);
                await settled();
                await still(`${at}${id}`);
            }
            // 大字屏：每一步开始时、收音中、一段收完等着下一段时，再到做完
            for (const id of ["direction", "gain", "quiet", "room", "position"]) {
                await open(`?scene=doubtLow&page=${id}&lang=${lang}`, url);
                await page.eval(`${MOCK}.startStep("${id}")`);
                await page.waitFor(`${q("#shell")}.dataset.remote === "1"`, { label: `${id} 的大字屏出现` });
                await still(`${at}${id} 的大字屏`);
                for (let i = 0; i < 12 && (await page.eval(`!!${MOCK}.sim.runningStep()`)); i++) {
                    await page.eval(`${MOCK}.startPhase()`);
                    await page.eval(`${MOCK}.sim.advance(2)`);
                    await frames(2);
                    await still(`${at}${id} 的大字屏，第 ${i + 1} 段收音中`);
                    await page.eval(`${MOCK}.sim.advance(120)`);
                    await page.eval(`${MOCK}.finishPhase()`);
                    await frames(2);
                    await still(`${at}${id} 的大字屏，第 ${i + 1} 段收完`);
                }
                run.eq(await page.eval(`${MOCK}.sim.runningStep()`), null, `${at}${id} 做完了`);
            }

            for (const p of ["gain", "quiet", "room", "position", "report"]) {
                await open(`?scene=doubtLow&page=${p}&lang=${lang}`, url);
                await settled();
                await still(`${at}存疑的 ${p}`);
                if (p !== "report") {
                    await page.eval(`${MOCK}.mutate((s) => { ${BANNERS} })`);
                    await page.waitFor(`!!${q(".stk__track[data-banners]")}`, { label: "横幅出现" });
                    await still(`${at}存疑的 ${p}，有横幅`);
                }
            }
            await page.eval(`${q('[data-part="card-open"]')}.click()`);
            await page.waitFor(`!!${q("#layer-modal .sc-scrim")}`, { label: "详情打开" });
            await still(`${at}详情`);
            for (const [what, query] of [
                ["说明", "?guide=fresh"],
                ["选语言", "?langPick=1"],
                ["警告页", "?scene=gateLow&page=quiet"],
                ["录音页的结果", "?scene=consistent"],
            ]) {
                await open(`${query}&lang=${lang}`, url);
                await still(`${at}${what}`);
            }
        }
    }

    // ---- ② scrollIntoView 与焦点 ----
    const OUTER = `[${FD}.documentElement, ${FD}.body, ${q("#shell")}, ${q("#main")}, ${q(".stk")}]`;
    const outer = () => page.eval(`${OUTER}.map((e) => [e.scrollLeft, e.scrollTop].join("/"))`);
    const ZERO = Array(5).fill("0/0");
    for (const [name, url] of [
        ["", server.url],
        ["旧引擎的退路，", legacy.url],
    ])
        for (const reduce of [false, true]) {
            const at = `${name}${reduce ? "减少动态效果，" : ""}`;
            await page.send("Emulation.setEmulatedMedia", {
                features: [{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }],
            });
            await open("", url);
            for (const id of ["direction", "gain", "quiet", "position", "connect"]) {
                await goStep(id);
                // 动画还没走：新卡片还在下面（或上面），这时叫它滚进来，外面的盒子最容易被滚走
                await page.eval(
                    `[...${FD}.querySelectorAll(".stk__cur, .stk__peek, .stk__cur button")].forEach((e) => e.scrollIntoView({ block: "center" }))`,
                );
                run.eq(await outer(), ZERO, `${at}${id}：scrollIntoView 之后外面的盒子没有滚动`);
                run.check(await page.eval(`${FD}.activeElement === ${q(".stk__cur")}`), `${at}${id}：焦点在新卡片上`);
                await settled();
                await frames(2);
                run.eq(await outer(), ZERO, `${at}${id}：动画放完仍没有滚动`);
                const [stk, cur] = await page.eval(
                    `[".stk", ".stk__cur"].map((s) => ${FD}.querySelector(s).getBoundingClientRect().top)`,
                );
                run.check(cur - stk >= -0.5 && cur - stk < 60, `${at}${id}：卡片在原位（离叠卡顶 ${cur - stk} px）`);
            }
        }
    await page.send("Emulation.setEmulatedMedia", { features: [] });

    // ---- ③ 该滚的还能滚 ----
    for (const [what, query, box, mutate] of [
        ["带横幅的卡片", "?scene=doubtLow&page=quiet", ".stk__track[data-banners] .stk__cur", BANNERS],
        ["报告", "?scene=doubtLow&page=report", ".rp", null],
        ["录音页", "?scene=consistent", ".phr", null],
    ]) {
        await open(query);
        if (mutate) await page.eval(`${MOCK}.mutate((s) => { ${mutate} })`);
        await page.waitFor(`!!${q(box)}`, { label: `${what}在` });
        await settled();
        // 主区压矮，最后一个按钮必在框外；再把焦点放上去
        const got = await page.eval(`(async () => {
            ${q("#main")}.style.bottom = "340px";
            const box = ${q(box)};
            box.scrollTop = 0;
            const last = [...box.querySelectorAll("button:not([disabled])")].filter((b) => b.getClientRects().length).at(-1);
            const seen = () => {
                const [a, b] = [box.getBoundingClientRect(), last.getBoundingClientRect()];
                return b.top >= a.top - 1 && b.bottom <= a.bottom + 1;
            };
            const before = seen();
            last.focus();
            await new Promise((r) => setTimeout(r, 100));
            return [before, seen(), box.scrollTop > 0, getComputedStyle(box).overflowY];
        })()`);
        run.eq(got.slice(0, 3), [false, true, true], `${what}：焦点到了看不见的按钮上，自己滚到它`);
        run.eq(got[3], "auto", `${what}：用滚轮也能滚（hidden 的盒子焦点滚得动，用户自己滚不动）`);
        run.eq(await outer(), ZERO, `${what}：外面的盒子不跟着滚`);
    }

    // ---- ④ 页眉两边的空隙 ----
    for (const lang of ["zh", "en", "fr"]) {
        // 新实例的步骤条最宽（每一步都带着还没测的标记）
        await open(`?lang=${lang}`);
        const header = () =>
            page.eval(`(() => {
                const r = (s) => ${FD}.querySelector(s).getBoundingClientRect();
                const [brand, steps, lang] = [r(".brand"), r(".steps"), r(".lang")];
                const oneLine = [...${FD}.querySelectorAll(".step")].every((b) => {
                    const label = [...b.querySelectorAll("*"), b].flatMap((e) => (e.closest(".sr") ? [] : [...e.childNodes])).filter((n) => n.nodeType === 3);
                    return b.scrollWidth <= b.clientWidth && label.every((n) => {
                        const range = b.ownerDocument.createRange();
                        range.selectNodeContents(n);
                        return new Set([...range.getClientRects()].map((x) => Math.round(x.top))).size <= 1;
                    });
                });
                return { left: steps.left - brand.right, right: lang.left - steps.right, oneLine };
            })()`);
        const plain = await header();
        // 和引擎自带的样式一样，特异度是 0、排在最前：页面自己写了外边距就轮不到它
        await page.eval(`(() => {
            const s = ${FD}.createElement("style");
            s.textContent = ":where(button, input, select) { margin: 2px; }";
            ${FD}.head.prepend(s);
        })()`);
        run.eq(await header(), plain, `${lang} 页眉：按钮自带的外边距不占地方，布局和没有时一样`);
        const gaps = [];
        for (const id of STEPS) {
            await goStep(id);
            gaps.push(await header());
        }
        const least = Math.min(...gaps.flatMap((g) => [g.left, g.right]));
        run.log(`  ${lang} 页眉两边最小的空隙 ${least.toFixed(1)} px`);
        run.check(least >= 16, `${lang} 页眉：步骤条两边至少空 16 px（最小 ${least.toFixed(1)}）`);
        run.check(
            gaps.every((g) => Math.abs(g.left - g.right) <= 1),
            `${lang} 页眉：两边的空隙一样`,
        );
        run.check(
            gaps.every((g) => g.oneLine),
            `${lang} 页眉：步骤名在一行里，没有裁掉`,
        );
    }

    // ---- ⑤ 窗口比外壳小 ----
    // 系统 WebKit 早于 26.4 时缩放锁在 1（见 shell-fit.js）；宿主按存档的小档位开窗，又没有照请求改回 1 档，外壳就比窗口大，
    // 这时裁切它的是 body。做法同 smoke-shell-page 的⑤：让探针量出旧语义，假宿主按 0.8 开窗，locked=1 让它拒绝改窗口。
    // 只看认 overflow: clip 的引擎：旧引擎的退路里 body 只有 hidden，这种窗口下还滚得动，窗口回到 1 档就没有了
    {
        const small = await browser.newPage();
        await small.send("Page.addScriptToEvaluateOnNewDocument", {
            source: `(() => {
                const orig = Element.prototype.getBoundingClientRect;
                Element.prototype.getBoundingClientRect = function () {
                    const r = orig.call(this);
                    if (this.getAttribute("aria-hidden") === "true" && this.style.zoom === "2")
                        return new DOMRect(r.x, r.y, this.offsetWidth, this.offsetHeight);
                    return r;
                };
            })();`,
        });
        await small.openPreview(`${server.url}/web-preview/index.html?scale=0.8&locked=1`);
        run.eq(
            await small.eval(
                `[${q("#shell")}.style.zoom, ${q("#shell")}.offsetWidth, ${FD}.body.clientWidth, ${q("#shell")}.offsetHeight, ${FD}.body.clientHeight]`,
            ),
            ["1", 1120, 896, 700, 560],
            "前提：缩放锁在 1，外壳四边都伸出窗口",
        );
        run.eq(await small.eval(`(${scrolledClips})(${FD})`), [], "窗口比外壳小：裁切的盒子都滚不动");
        // 右下角的按钮在窗口外面：叫它滚进来，再把焦点挨个放一遍
        const far = await small.eval(`(async () => {
            const d = ${FD};
            const buttons = [...d.querySelectorAll("button:not([disabled])")].filter((b) => b.getClientRects().length);
            const { clientWidth: w, clientHeight: h } = d.documentElement;
            const out = buttons.filter((b) => {
                const r = b.getBoundingClientRect();
                return r.left < 0 || r.top < 0 || r.right > w || r.bottom > h;
            }).length;
            let far = 0;
            for (const b of buttons) {
                b.scrollIntoView({ block: "center", inline: "center" });
                b.focus();
                await new Promise((r) => requestAnimationFrame(r));
                for (const e of [d.documentElement, d.body, d.getElementById("shell")])
                    far = Math.max(far, Math.abs(e.scrollLeft), Math.abs(e.scrollTop));
            }
            return [out > 0, far];
        })()`);
        run.eq(far, [true, 0], "窗口比外壳小：焦点到了窗口外面的按钮上，窗口、body、外壳都没有滚动");
        run.eq(small.errors, [], "窗口比外壳小：没有页面异常");
        await small.close();
    }

    // ---- ⑥ 不从中间断行 ----
    // 跨节点取出这一段字，看它落在几行里
    await open("?scene=bandwidthOk&page=position&lang=zh");
    const rows = await page.eval(`(() => {
        const d = ${FD};
        const box = d.querySelector('[data-part="rec-dist"] b');
        const w = d.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (w.nextNode()) nodes.push(w.currentNode);
        const all = nodes.map((n) => n.data).join("");
        return ["推荐距离约 15 cm", "不小于 10 cm", "不大于 30 cm"].map((want) => {
            const from = all.indexOf(want);
            if (from < 0) return want + "：没有这句";
            const at = (i) => {
                let k = 0;
                while (i > nodes[k].length) i -= nodes[k++].length;
                return [nodes[k], i];
            };
            const range = d.createRange();
            range.setStart(...at(from));
            range.setEnd(...at(from + want.length));
            const mids = [...range.getClientRects()].filter((r) => r.width > 0.5).map((r) => (r.top + r.bottom) / 2);
            return Math.max(...mids) - Math.min(...mids) < 8;
        });
    })()`);
    run.eq(rows, [true, true, true], "推荐距离的三个小句（约、不小于、不大于）各自在一行里");
    const loose = `(() => {
        const d = ${FD};
        const w = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
        const out = [];
        let n = 0;
        while (w.nextNode()) {
            const e = w.currentNode.parentElement;
            if (!/re-test/i.test(w.currentNode.data) || e.closest(".sr, .sr-only") || !e.getClientRects().length) continue;
            n++;
            if (d.defaultView.getComputedStyle(e).whiteSpace !== "nowrap") out.push(w.currentNode.data);
        }
        return { n, out };
    })()`;
    let seen = 0;
    for (const [scene, pages] of [
        ["doubtLow", ["gain", "quiet", "room", "position", "report"]],
        ["staleGain", ["quiet", "position", "report"]],
        ["gateHigh", ["quiet"]],
    ])
        for (const p of pages) {
            await open(`?scene=${scene}&page=${p}&lang=en`);
            const got = await page.eval(loose);
            seen += got.n;
            run.eq(got.out, [], `en ${scene} ${p}：re-test 不会从连字符处断行`);
        }
    run.check(seen >= 5, `英文页面里确实有 re-test（${seen} 处）`);
    run.eq(page.errors, [], "没有页面异常");
} finally {
    await browser.close();
    await server.close();
    await legacy.close();
}
run.finish();

// SPDX-License-Identifier: GPL-3.0-or-later
//
// WebKit 里翻页不滑走（Playwright 自带的 WebKit，macOS 上插件用的就是这一家引擎）。
// macOS 上实测过：经辅助功能的“按下”按按钮，新卡片整张滑出画面，只剩底下的按钮。它等于先把焦点放到按钮上、紧接着点：
// WebKit 把“滚到焦点处”推迟到点完以后才做，那时焦点已经在刚换上来、还带着翻页位移的新卡片上，裁切用的盒子就被滚走了。
// 用鼠标点（不先聚焦）和 Chromium 里都不会，所以要在 WebKit 里这样按一遍。
//   ① 前提：同样的按法，在只写 overflow: hidden 的盒子里确实会滚走（证明按得对，测得出来）；
//   ② 步骤条、上下露出的卡片：往后、往前各走一遍；减少动态效果时、旧引擎的退路（不认 overflow: clip）下再走一遍；
//   ③ 各页面主区里的每个按钮（主按钮、“跳过，去增益”“测指向”、警告页的两个按钮、继续、报告里的重测与去测试等）各按一次；
//   ④ 横幅在的时候卡片自己能滚：焦点到了看不见的按钮上，仍要滚到它。
//   每次按完都看：从按下到动画放完，窗口、外壳、叠卡一刻都没有滚动；标题在画面里；翻了页的，焦点在新的一页上。
// 没有配套的 WebKit 时整套跳过（退出码 2），不是通过；MICIRI_REQUIRE_WEBKIT=1 时改判失败。不依赖引擎的那一半在 smoke-clip-page。
//
// 用法：node web-preview/tests/smoke-webkit-paging-page.mjs [仓库根]

import { createRun, repoRoot } from "./lib/harness.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { withoutClip } from "./lib/clip.mjs";
import { findWebKit } from "./lib/webkit.mjs";

const ROOT = repoRoot();
const run = createRun("WebKit 翻页（页面）");
const found = findWebKit();
if (found.missing) {
    if (process.env.MICIRI_REQUIRE_WEBKIT === "1") {
        run.check(false, `MICIRI_REQUIRE_WEBKIT=1 要求 WebKit 必须运行，但${found.missing}`);
        run.finish();
        process.exit(process.exitCode);
    }
    run.skip(`${found.missing}；WebKit 里的翻页没有测`);
}

/** 在页面里跑：先聚焦再点，之后逐帧记下几个裁切盒子滚到过哪里，动画放完再看标题和焦点。 */
const pressIn = async (sel) => {
    const d = document;
    const b = typeof sel === "string" ? d.querySelector(sel) : sel;
    if (!b) return { missing: true };
    const stk = () => d.querySelector(".stk");
    const from = stk()?.dataset.step;
    let far = 0;
    const look = () => {
        for (const e of [d.documentElement, d.body, d.getElementById("shell"), d.getElementById("main"), stk()])
            if (e) far = Math.max(far, Math.abs(e.scrollTop), Math.abs(e.scrollLeft));
    };
    b.focus();
    b.click();
    // 推迟的滚动在点完后的下一个任务里；至少看 0.15 秒，翻页动画（0.5 秒）没放完就接着看，逐帧看到放完
    const paging = () =>
        d.getAnimations().some((a) => a.playState !== "finished" && a.effect?.target?.matches?.(".stk__track"));
    const t0 = performance.now();
    while (performance.now() - t0 < 150 || (paging() && performance.now() - t0 < 3000)) {
        await new Promise((r) => requestAnimationFrame(r));
        look();
    }
    const covered =
        d.getElementById("shell").dataset.remote === "1" || !!d.querySelector("#layer-modal .sc-scrim:not([hidden])");
    const box = d.getElementById("main").getBoundingClientRect();
    const title = stk()?.querySelector("h2")?.getBoundingClientRect();
    const to = stk()?.dataset.step;
    return {
        far,
        to,
        title: covered || (!!title && title.top >= box.top - 0.5 && title.bottom <= box.bottom + 0.5),
        focus: covered || from === to || d.activeElement === stk().querySelector(".stk__cur, .rp, .phr"),
    };
};

const server = await startStaticServer(ROOT);
const legacy = await startStaticServer(ROOT, { rewrite: withoutClip });
const browser = await found.webkit.launch({ executablePath: found.executablePath });
try {
    run.log(`  WebKit ${browser.version()}`);
    const open = async (query, { url = server.url, banners = false, step = null, reduce = false } = {}) => {
        const page = await browser.newPage({ viewport: { width: 1120, height: 700 } });
        page.on("pageerror", (e) => run.check(false, `页面异常（${query || "新实例"}）：${e.message}`));
        if (reduce) await page.emulateMedia({ reducedMotion: "reduce" });
        await page.goto(`${url}/web-preview/index.html${query}`);
        await page.waitForFunction(
            () => document.getElementById("frame")?.contentDocument?.documentElement.dataset.ready === "1",
        );
        const frame = page.frames().find((f) => f !== page.mainFrame());
        if (banners)
            await page.evaluate(() =>
                window.__MICIRI_MOCK__.mutate((s) => {
                    s.device.offlineRender = true;
                    s.steps.gain.invalidReason = "rate-changed";
                }),
            );
        if (step)
            await frame.evaluate((id) => {
                const b = document.querySelector(`.step[data-step="${id}"]`);
                if (b.getAttribute("aria-current") !== "step") b.click();
            }, step);
        // 开页时那次翻页动画放完（叠卡里另有一直循环的动画，不等它们）
        await frame.waitForFunction(() =>
            document
                .getAnimations()
                .every((a) => a.playState === "finished" || !a.effect?.target?.matches?.(".stk__track")),
        );
        return { page, frame };
    };
    /** 几个页面同时开，省时间；每次最多三个。 */
    const pool = async (items, fn) => {
        const rest = [...items];
        const worker = async () => {
            while (rest.length) await fn(rest.shift());
        };
        await Promise.all([worker(), worker(), worker()]);
    };
    const ok = (r, label, to) => {
        if (!run.check(!r.missing, `${label}：按钮在`)) return;
        run.check(r.far === 0, `${label}：裁切的盒子没有滚动（最远滚到 ${r.far} px）`);
        run.check(r.title, `${label}：标题在画面里`);
        run.check(r.focus, `${label}：焦点在新的一页上`);
        if (to) run.eq(r.to, to, `${label}：翻到了 ${to}`);
    };

    // ---- ① 前提：这样按，hidden 的盒子会被滚走，clip 的不会 ----
    // 动画放得长，一直看到它滚或满 1 秒：动画短时，机器在点完以后卡一下，新卡片已经归位，就没有东西可滚了
    {
        const page = await browser.newPage({ viewport: { width: 600, height: 500 } });
        const got = {};
        for (const overflow of ["hidden", "clip"]) {
            await page.setContent(`<style>
                @keyframes up { from { transform: translateY(492px); } to { transform: none; } }
                #box { position: relative; height: 400px; overflow: ${overflow}; }
                #box > div { position: absolute; inset: 0; animation: up 3s both; }
            </style><button>next</button><div id="box"></div>`);
            got[overflow] = await page.evaluate(async () => {
                const box = document.getElementById("box");
                const b = document.querySelector("button");
                b.onclick = () => {
                    const card = document.createElement("div");
                    card.tabIndex = -1;
                    box.replaceChildren(card);
                    card.focus({ preventScroll: true });
                };
                b.focus();
                b.click();
                const t0 = performance.now();
                while (!box.scrollTop && performance.now() - t0 < 1000)
                    await new Promise((r) => requestAnimationFrame(r));
                return box.scrollTop;
            });
        }
        run.check(got.hidden > 100, `前提：先聚焦再点，hidden 的盒子会被滚走（滚了 ${got.hidden} px）`);
        run.eq(got.clip, 0, "前提：clip 的盒子滚不动");
        await page.close();
    }

    // ---- ② 步骤条与上下露出的卡片，往后再往前 ----
    const STEPS = ["connect", "direction", "gain", "quiet", "room", "position", "report", "phrase"];
    const ways = [
        ["", {}],
        ["减少动态效果，", { reduce: true }],
        ["旧引擎的退路，", { url: legacy.url }],
    ];
    await pool(ways, async ([name, o]) => {
        const { page, frame } = await open("", o);
        const clip = await frame.evaluate(() => getComputedStyle(document.querySelector(".stk")).overflowY);
        run.eq(clip, o.url ? "hidden" : "clip", `${name}叠卡的裁切方式`);
        for (const id of [...STEPS.slice(1), ...STEPS.slice(0, -1).reverse()])
            ok(await frame.evaluate(pressIn, `.step[data-step="${id}"]`), `${name}步骤条 → ${id}`, id);
        for (const id of STEPS.slice(1, -1))
            ok(await frame.evaluate(pressIn, '.stk__peek[data-pos="down"]'), `${name}下面露出的卡片 → ${id}`, id);
        // 报告没有露出的卡片：先回到距离页，再从上面那张往回走
        await frame.evaluate(pressIn, '.step[data-step="position"]');
        for (const id of STEPS.slice(0, 5).reverse())
            ok(await frame.evaluate(pressIn, '.stk__peek[data-pos="up"]'), `${name}上面露出的卡片 → ${id}`, id);
        await page.close();
    });

    // ---- ③ 主区里的每个按钮 ----
    const pages = [
        ...["connect", "direction", "gain", "quiet", "report", "phrase"].map((step) => ["", { step }]),
        ...["connect", "gain", "quiet", "room", "position", "report"].map((p) => [`?scene=doubtLow&page=${p}`]),
        ...["quiet", "gain"].map((p) => [`?scene=gateHigh&page=${p}`]),
        ...["connect", "report"].map((p) => [`?scene=bandwidthPhone&page=${p}`]),
        ["?scene=staleGain&page=report"],
        ["?scene=consistent"],
        ["?scene=doubtLow&page=quiet&lang=fr", { banners: true }],
        ["?scene=doubtLow&page=room", { banners: true }],
    ];
    // 先逐页记下有哪些按钮，同名同类的只按一次（报告有九张卡，开详情和重测各按一张就够）；再每个按钮各开一个新页去按
    const buttonsIn = () =>
        [...document.querySelectorAll(".main button:not([disabled])")]
            .filter((b) => b.getClientRects().length && !b.matches(".stk__peek"))
            .map((b) => {
                const part = b.dataset.part || b.className;
                return /^card-/.test(part) ? part : `${part}|${b.textContent.trim()}`;
            });
    const lists = new Map();
    await pool(pages, async (at) => {
        const { page, frame } = await open(...at);
        lists.set(at, await frame.evaluate(buttonsIn));
        await page.close();
    });
    const presses = new Map();
    for (const at of pages)
        lists.get(at).forEach((key, i) => {
            if (!presses.has(key)) presses.set(key, { at, i });
        });
    await pool(presses, async ([key, { at, i }]) => {
        const { page, frame } = await open(...at);
        await frame.evaluate((n) => {
            const all = [...document.querySelectorAll(".main button:not([disabled])")];
            all.filter((b) => b.getClientRects().length && !b.matches(".stk__peek"))[n].dataset.press = "1";
        }, i);
        const [query, o] = at;
        ok(await frame.evaluate(pressIn, '[data-press="1"]'), `${query || "新实例"} ${o?.step ?? ""}：按“${key}”`);
        await page.close();
    });
    for (const part of ["cta", "intro-skip", "intro-go", "gate-fix", "gate-go", "card-open", "card-retest", "dir-go"])
        run.check(
            [...presses.keys()].some((k) => k.split("|")[0] === part),
            `按到了 ${part}`,
        );
    run.log(`  主区里按过 ${presses.size} 个按钮`);

    // ---- ④ 有横幅的卡片放不下时自己能滚：焦点到了看不见的按钮上要滚到它，外面的盒子不动 ----
    {
        const { page, frame } = await open("?scene=doubtLow&page=quiet", { banners: true });
        const got = await frame.evaluate(async () => {
            const d = document;
            d.getElementById("main").style.bottom = "340px";
            const card = d.querySelector(".stk__track[data-banners] .stk__cur");
            const last = [...card.querySelectorAll("button:not([disabled])")].at(-1);
            const seen = () => {
                const [a, b] = [card.getBoundingClientRect(), last.getBoundingClientRect()];
                return b.top >= a.top && b.bottom <= a.bottom;
            };
            const before = seen();
            last.focus();
            await new Promise((r) => setTimeout(r, 200));
            return [
                before,
                seen(),
                card.scrollTop > 0,
                d.querySelector(".stk").scrollTop,
                d.getElementById("shell").scrollTop,
            ];
        });
        run.eq(got, [false, true, true, 0, 0], "有横幅的卡片：焦点在看不见的按钮上，卡片滚到它，叠卡和外壳不动");
        await page.close();
    }
} finally {
    await browser.close();
    await server.close();
    await legacy.close();
}
run.finish();

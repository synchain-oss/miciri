// SPDX-License-Identifier: GPL-3.0-or-later
//
// 报告页面冒烟之结果卡的版面（无头浏览器）：预览页用假桥装载真源页面，端到端核对
//   ⑯ 结果卡的内容不越过卡的内缘：九张卡都带“上次 → 现在”，常见读数、最宽的读数、最长的原因、方向与齿音最长的说明，
//      中英法三种语言、七档窗口缩放（0.5 到 2）、页顶有没有提示行（缺高频的带宽提示、工程里存的上次结果、两行都有）下，
//      卡里每个元素的下沿与右沿都不越过卡的内缘（法语重测后曾被切掉最后一行）；页顶没有提示行的常见场景放得下、不需要整页滚动；
//      中文“上次 → 现在”折行时“现在”两个字不拆开，中文的状态词（“话筒可能指向错误”）占一整行。
// 没有浏览器时整套跳过（退出码 2），不是通过。
//
// 用法：node web-preview/tests/smoke-report-fit-page.mjs [仓库根]

import { createRun, repoRoot } from "./lib/harness.mjs";
import { FD, q, qa, withReportPage } from "./lib/report-page.mjs";

const ROOT = repoRoot();
const run = createRun("报告页卡片版面（页面）");

await withReportPage(ROOT, run, async ({ page, load, SCENES, restoredFrom, withBandwidthNotice }) => {
    // ---- ⑯ 结果卡的内容不越过卡的内缘：三种语言、七档缩放、最长的写法、页顶的提示行 ----
    // 卡是固定高的（整页减去顶上一行，两行卡按 0.93 : 1.07 分）。法语的说明、计数、“上次 → 现在”各占两三行，重测过一次的卡
    // 就比卡高，底下的“可信”被切掉一半；页顶多一行提示时卡更矮。内容放不下时不裁，卡按内容撑高、整页滚动。
    // 每张卡里所有元素的下沿、右沿都不能越过卡的内缘（边框里面）。场景见 report-fixtures.js：九张卡都带“上次 → 现在”，
    // retestedAll 是常见读数，retestedWide 是最宽的读数加最长的说明，retestedWhy 是九张卡都写“再测一次”加最长的原因，
    // retestedDir 是方向卡的词最长、读数是两位整数，retestedDirTie 是方向两次都一样响（方向说明最长），
    // retestedSibNarrow 是齿音退回单频段电平的最长说明。页顶：none 没有提示行，bandwidth 是缺高频的带宽提示，
    // restored 是重开工程时那一行“上次结果”，both 两行都有。
    // 缩放按档位开窗（设计盒不变，只是 CSS zoom），字在不同倍率下折行的位置不一样，所以每档都量：
    // 没有提示行时常见与最宽的读数、最长的原因在默认档量全套，其余六档量最挤的四个场景；有提示行时两行都有的在七档量最挤的，
    // 只有一行的在默认档量。
    const SPILL_ALL = [
        "retestedAll",
        "retestedWide",
        "retestedWhy",
        "retestedDir",
        "retestedDirTie",
        "retestedSibNarrow",
    ];
    const SPILL_TIGHT = ["retestedWide", "retestedDir", "retestedDirTie", "retestedSibNarrow"];
    const SPILL_SCALES = [0.5, 0.65, 0.8, 1, 1.25, 1.5, 2];
    const TOPS = {
        none: (snap) => snap,
        bandwidth: withBandwidthNotice,
        restored: (snap) => restoredFrom(snap),
        both: (snap) => restoredFrom(withBandwidthNotice(snap)),
    };
    const SPILL_MATRIX = [
        ...SPILL_ALL.map((scene) => ["none", 1, scene]),
        ...SPILL_SCALES.filter((f) => f !== 1).flatMap((f) => SPILL_TIGHT.map((scene) => ["none", f, scene])),
        ...SPILL_SCALES.flatMap((f) => SPILL_TIGHT.map((scene) => ["both", f, scene])),
        ...["bandwidth", "restored"].flatMap((top) => SPILL_TIGHT.map((scene) => [top, 1, scene])),
    ];
    const SPILL_TOLERANCE_PX = 1;
    // 每张卡越过内缘多少设计像素；返回 "卡 下 多少 右 多少" 的列表（只列越过的那一边），没有越过的卡不列
    const cardSpill = () =>
        page.eval(`(() => {
            const out = [];
            for (const c of ${qa(".rp .rc")}) {
                const r = c.getBoundingClientRect();
                const z = r.height / c.offsetHeight || 1; // 外壳的 CSS zoom：矩形是放大后的，边框与差值要换回设计像素
                const cs = ${FD}.defaultView.getComputedStyle(c);
                const bottom = r.bottom - parseFloat(cs.borderBottomWidth) * z;
                const right = r.right - parseFloat(cs.borderRightWidth) * z;
                let dy = -Infinity;
                let dx = -Infinity;
                for (const n of c.querySelectorAll("*")) {
                    const b = n.getBoundingClientRect();
                    if (!b.width && !b.height) continue;
                    dy = Math.max(dy, (b.bottom - bottom) / z);
                    dx = Math.max(dx, (b.right - right) / z);
                }
                const over = [];
                if (dy > ${SPILL_TOLERANCE_PX}) over.push("下 " + dy.toFixed(1));
                if (dx > ${SPILL_TOLERANCE_PX}) over.push("右 " + dx.toFixed(1));
                if (over.length) out.push(c.dataset.card + " " + over.join(" "));
            }
            return out;
        })()`);
    // 中文的折行：“上次 … → 现在 …”里“现在”两个字在同一行；状态词（圆点后面的字）整个在一行里。
    // 逐字取矩形：同一行的字，上沿相同
    const zhWraps = (wordOneLine) =>
        page.eval(`(() => {
            const out = [];
            const lines = (node) => {
                const tops = [];
                const w = ${FD}.createTreeWalker(node, NodeFilter.SHOW_TEXT);
                for (let t = w.nextNode(); t; t = w.nextNode()) {
                    for (let i = 0; i < t.data.length; i++) {
                        if (!t.data[i].trim()) continue;
                        const g = ${FD}.createRange();
                        g.setStart(t, i);
                        g.setEnd(t, i + 1);
                        const b = g.getBoundingClientRect();
                        tops.push({ ch: t.data[i], top: Math.round(b.top) });
                    }
                }
                return tops;
            };
            for (const c of ${qa(".rp .rc")}) {
                const prev = c.querySelector(".rc__prev");
                if (prev && !prev.dataset.part) {
                    const t = lines(prev);
                    const i = t.findIndex((x, k) => x.ch === "现" && t[k + 1]?.ch === "在");
                    if (i >= 0 && t[i].top !== t[i + 1].top) out.push(c.dataset.card + " 现在拆成两行");
                }
                const word = c.querySelector(".rc__word > span");
                if (${wordOneLine} && word && new Set(lines(word).map((x) => x.top)).size > 1) out.push(c.dataset.card + " 状态词折成两行");
            }
            return out;
        })()`);
    const spills = [];
    const wraps = [];
    const scrolls = [];
    let spillLoads = 0;
    for (const lang of ["zh", "en", "fr"]) {
        for (const [top, f, scene] of SPILL_MATRIX) {
            await load(`?lang=${lang}&scale=${f}`, () => TOPS[top](SCENES[scene]()));
            await page.eval(`${FD}.fonts.ready.then(() => 1)`);
            spillLoads++;
            if (f === 1 || top !== "none") {
                // 场景要真带着那几行：九张卡各一行“上次 → 现在”（再测一次的卡没有），再测一次的卡可信度行是琥珀的；
                // 页顶的提示行数也要对（带宽提示 1 行、工程里存的上次结果 1 行）
                const prev = await page.eval(`${qa(".rp .rc .rc__prev")}.length`);
                const amber = await page.eval(`${qa('.rp .rc .rc__conf[data-ok="0"]')}.length`);
                const lines = await page.eval(`${qa(".rp__restored, .rp__bandwidth")}.length`);
                run.eq(
                    [prev, amber, lines],
                    [scene === "retestedWhy" ? 0 : 9, scene === "retestedWhy" ? 9 : 0, { none: 0, both: 2 }[top] ?? 1],
                    `${lang} ${top} ${scene}：九张卡都带${scene === "retestedWhy" ? "再测一次" : "上次与现在"}，页顶提示 ${{ none: 0, both: 2 }[top] ?? 1} 行`,
                );
            }
            for (const s of await cardSpill()) spills.push(`${lang} ${top} ×${f} ${scene}：${s}`);
            // 0.5 档放得很小，连原来的排法也把中文的词折成两行，所以词整行的核对从 0.65 档起
            if (lang === "zh") for (const s of await zhWraps(f >= 0.65)) wraps.push(`${top} ×${f} ${scene}：${s}`);
            // 页顶没有提示行的场景，默认档放得下，不靠整页滚动（有提示行或别的档位时，放不下就滚，不裁）
            if (top === "none" && f === 1) {
                const over = await page.eval(
                    `(() => { const r = ${q(".rp")}; return r.scrollHeight - r.clientHeight; })()`,
                );
                if (over > 1) scrolls.push(`${lang} ${scene}：整页要滚 ${over}px`);
            }
        }
    }
    run.eq(
        spills,
        [],
        `结果卡的内容都在卡的内缘里（${spillLoads} 次装载，每张卡的下沿与右沿，容差 ${SPILL_TOLERANCE_PX}px）`,
    );
    run.eq(wraps, [], "中文“上次 → 现在”里“现在”不拆开，状态词整个在一行");
    run.eq(scrolls, [], "页顶没有提示行、默认缩放：结果卡放得下，不需要整页滚动");
});
run.finish();

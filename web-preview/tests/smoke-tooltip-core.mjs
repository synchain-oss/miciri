// SPDX-License-Identifier: GPL-3.0-or-later
//
// 悬停说明的定位（web/shared/tooltip.js 的 placeTip，纯几何，不要浏览器）：
//   ① 默认在目标上方居中，与目标隔 gap，小三角对准目标中心；
//   ② 上方放不下翻到下方；两边都放不下时放在空间大的一边，并夹进窗口；
//   ③ 贴着左右窗口边时框整体往里挪，离窗口边不少于 edge，小三角仍对准目标中心；
//   ④ 目标中心贴得比圆角还近时，小三角停在 inset 处，不跑到圆角上；框比可用宽度还宽时贴左边距；
//   ⑤ 换了缩放倍率（gap、edge、inset 一起乘倍率）结果按比例缩放；
//   ⑥ 给了对准的横坐标（鼠标进入目标时的 x）：框与三角对准它，先夹进目标左右两边之间；
//      贴着窗口边时三角仍停在 inset 处；不给或给的不是数时对准目标中心；上下位置不受它影响。
// 页面里的真实悬停、键盘、缩放见 smoke-tooltip-page。
//
// 用法：node web-preview/tests/smoke-tooltip-core.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";

const ROOT = repoRoot();
const run = createRun("悬停说明定位（纯函数）");
const { placeTip, TIP_GAP_PX, TIP_ARROW_INSET_PX, TIP_DELAY_MS, TIP_SELECTOR } = await import(
    pathToFileURL(path.join(ROOT, "web/shared/tooltip.js")).href
);

const rect = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h });
const view = { w: 1120, h: 700 };
const size = { w: 160, h: 28 };

run.eq(
    [TIP_GAP_PX, TIP_ARROW_INSET_PX, TIP_DELAY_MS, TIP_SELECTOR],
    [8, 18, 300, "[data-tip]"],
    "常数：间距 8、三角内缩 18、延迟 300ms",
);

// ① 中间的目标：上方居中
{
    const a = rect(500, 300, 100, 20);
    const p = placeTip(a, size, view);
    run.eq(p, { left: 470, top: 300 - 8 - 28, side: "top", arrowX: 80 }, "① 默认在上方居中，隔 8px，三角在框正中");
}

// ② 贴着窗口上边：翻到下方
{
    const a = rect(500, 20, 100, 20);
    const p = placeTip(a, size, view);
    run.eq([p.side, p.top], ["bottom", 48], "② 上方放不下：翻到下方，隔 8px");
    // 刚好放得下（框顶正好在 8px）：留在上方
    const b = rect(500, 8 + 28 + 8, 100, 20);
    run.eq(placeTip(b, size, view).side, "top", "② 上方刚好放得下：不翻");
    // 两边都放不下：窗口很矮，目标靠下，上方空间大
    const low = { w: 1120, h: 60 };
    const c = placeTip(rect(500, 40, 100, 10), { w: 160, h: 50 }, low);
    run.eq([c.side, c.top], ["top", 8], "② 两边都放不下：放在空间大的上方，夹进窗口");
    const d = placeTip(rect(500, 5, 100, 10), { w: 160, h: 50 }, low);
    run.eq([d.side, d.top], ["bottom", 8], "② 两边都放不下：放在空间大的下方，夹进窗口");
}

// ③ 贴着右边：框往里挪，离窗口边 8px，三角仍对准目标中心
{
    const a = rect(1060, 300, 40, 20); // 中心 1080
    const p = placeTip(a, size, view);
    run.eq(p.left + size.w, view.w - 8, "③ 贴右边：框右缘离窗口右边 8px");
    run.eq(p.left + p.arrowX, 1080, "③ 贴右边：三角仍对准目标中心");
    const b = rect(4, 300, 20, 20); // 中心 14
    const q = placeTip(b, size, view);
    run.eq(q.left, 8, "③ 贴左边：框左缘离窗口左边 8px");
    run.eq(q.left + q.arrowX, 26, "③ 贴左边：目标中心比圆角还靠外，三角停在内缩 18px 处");
}

// ④ 目标中心离窗口边比 edge + inset 还近：三角夹在 inset；框比可用宽度还宽：贴左边距
{
    const a = rect(1112, 300, 8, 20); // 中心 1116
    const p = placeTip(a, size, view);
    run.eq([p.left, p.arrowX], [view.w - 8 - size.w, size.w - 18], "④ 三角夹在离框右缘 18px 处");
    const wide = placeTip(rect(500, 300, 100, 20), { w: 1200, h: 28 }, view);
    run.eq(wide.left, 8, "④ 框比窗口还宽：贴左边距");
}

// ⑤ 缩放 1.5 倍：所有量一起乘倍率，结果按比例缩放
{
    const f = 1.5;
    const a = rect(1060 * f, 300 * f, 40 * f, 20 * f);
    const p = placeTip(
        a,
        { w: size.w * f, h: size.h * f },
        { w: view.w * f, h: view.h * f },
        { gap: 8 * f, edge: 8 * f, inset: 18 * f },
    );
    const base = placeTip(rect(1060, 300, 40, 20), size, view);
    run.eq(
        [p.left / f, p.top / f, p.arrowX / f, p.side],
        [base.left, base.top, base.arrowX, base.side],
        "⑤ 1.5 倍下的位置是 1 倍的 1.5 倍",
    );
}

// ⑥ 对准鼠标进入时的横坐标
{
    const a = rect(400, 300, 300, 20); // 宽的目标（像标尺），中心 550
    const p = placeTip(a, size, view, { x: 450 });
    run.eq(p, { left: 370, top: 300 - 8 - 28, side: "top", arrowX: 80 }, "⑥ 框以鼠标横坐标为中心，三角对准它");
    run.eq(placeTip(a, size, view, { x: 380 }).left + 80, 400, "⑥ 横坐标在目标左边之外：夹到目标左缘");
    run.eq(placeTip(a, size, view, { x: 720 }).left + 80, 700, "⑥ 横坐标在目标右边之外：夹到目标右缘");
    const center = placeTip(a, size, view);
    for (const x of [null, undefined, NaN])
        run.eq(placeTip(a, size, view, { x }), center, `⑥ 横坐标是 ${x}：对准目标中心`);
    // 鼠标在贴着窗口右边的宽目标的右端：框往里挪，三角停在离框右缘 18px 处
    const b = rect(900, 300, 210, 20);
    const q = placeTip(b, size, view, { x: 1100 });
    run.eq([q.left, q.arrowX], [view.w - 8 - size.w, size.w - 18], "⑥ 贴右边：框往里挪，三角停在内缩处");
    // 上方放不下时照样翻到下方，横坐标只管左右
    const c = placeTip(rect(400, 20, 300, 20), size, view, { x: 450 });
    run.eq([c.side, c.top, c.left + c.arrowX], ["bottom", 48, 450], "⑥ 翻到下方时仍对准鼠标横坐标");
    // 1.5 倍：横坐标同样是视口坐标，结果按比例缩放
    const f = 1.5;
    const big = placeTip(
        rect(400 * f, 300 * f, 300 * f, 20 * f),
        { w: size.w * f, h: size.h * f },
        { w: view.w * f, h: view.h * f },
        { gap: 8 * f, edge: 8 * f, inset: 18 * f, x: 450 * f },
    );
    run.eq([big.left / f, big.top / f, big.arrowX / f], [p.left, p.top, p.arrowX], "⑥ 1.5 倍下按比例缩放");
}

run.finish();

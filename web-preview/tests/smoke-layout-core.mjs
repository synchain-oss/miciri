// SPDX-License-Identifier: GPL-3.0-or-later
//
// 版面判读函数（lib/layout.mjs）的核对，不用浏览器：每一类问题各一个只有它能命中的坏样例，加正例。
// 页面里的采集由法语页面冒烟（smoke-fr-page）在 1120×700 下逐状态跑。
//
// 用法：node web-preview/tests/smoke-layout-core.mjs [仓库根]

import { createRun } from "./lib/harness.mjs";
import { layoutProblems, overlapArea, overlapSize, visibleRect } from "./lib/layout.mjs";

const run = createRun("版面判读（layout）");

const item = (over = {}) => ({
    sig: "p.x",
    text: "texte",
    rect: [10, 10, 100, 30],
    spill: 0,
    inScroll: false,
    clip: null,
    off: false,
    covered: false,
    id: 0,
    anc: [],
    ...over,
});
const got = (items = [], clips = []) => ({ clips, items });

run.eq(layoutProblems(got([item()])), [], "正例：干净的页面没有问题");

run.eq(
    layoutProblems(got([], [{ sig: "div.rc", text: "Gain", size: "120x80>100x60" }])).length,
    1,
    "反例：被裁切的容器应当被查出",
);
run.eq(
    layoutProblems(got([], [{ sig: "div.stk.stk--report[stack]", text: "", size: "923x598>818x598" }])),
    [],
    "正例：叠卡舞台本来就在裁切，不算",
);
run.eq(
    layoutProblems(got([], [{ sig: "div.sc-shell", text: "", size: "1188x808>1118x698" }])),
    [],
    "正例：外壳盒子裁掉窗外的提示层，不算",
);
run.eq(
    layoutProblems(got([], [{ sig: "div.lt__slot", text: "", size: "38x350>38x348" }])),
    [],
    "正例：左栏标记槽切掉管子两端外的标记，不算",
);
run.eq(
    layoutProblems(got([], [{ sig: "div.stk", text: "", size: "1x1>0x0" }]), { intendedClips: [] }).length,
    1,
    "反例：清空豁免表后叠卡舞台也被查出（豁免是显式的）",
);

run.eq(layoutProblems(got([item({ spill: 30 })])).length, 1, "反例：文字溢出自己的盒子应当被查出");
run.eq(layoutProblems(got([item({ spill: 0.5 })])), [], "正例：半个像素的误差不算溢出");
run.eq(layoutProblems(got([item({ off: true })])).length, 1, "反例：文字超出窗口应当被查出");
run.eq(
    layoutProblems(got([item({ off: true, inScroll: true })])),
    [],
    "正例：在可滚动容器里、窗口之外的文字不算（滚动能到）",
);
run.eq(layoutProblems(got([item({ covered: true })])).length, 1, "反例：文字被别的元素盖住应当被查出");

const a = item({ id: 0, rect: [0, 0, 100, 20], sig: "button.a", text: "Démarrer" });
const b = item({ id: 1, rect: [50, 10, 150, 30], sig: "span.b", text: "RAPPORT" });
run.eq(layoutProblems(got([a, b])).length, 1, "反例：两个文字框相交应当被查出");
run.eq(layoutProblems(got([a, { ...b, rect: [0, 25, 100, 45] }])), [], "正例：上下相邻、不相交的两行不算");
run.eq(layoutProblems(got([a, { ...b, anc: [0] }])), [], "正例：嵌套的文字元素（父元素的文字框包着子元素）不算相交");
run.eq(layoutProblems(got([a, { ...b, rect: [0, 19, 100, 39] }])), [], "正例：紧挨着的两行蹭到 1 px 不算");
run.eq(
    layoutProblems(got([item({ covered: true })]), { ignoreCovered: true }),
    [],
    "正例：弹出的菜单盖在别的字上是有意的（ignoreCovered）",
);
run.eq(
    layoutProblems(got([a, b]), { ignoreOverlap: true }),
    [],
    "正例：弹出层盖在背景上，字框相交是有意的（ignoreOverlap）",
);
// 滚动容器里的字：滚出可视区的部分被裁掉，不会压到容器外的字（页脚）；仍在可视区里的部分照常判
const footer = item({ id: 2, rect: [50, 105, 150, 125], sig: "button.ver", text: "Synchain 0.1.0" });
const scrolled = item({ id: 3, rect: [60, 108, 140, 124], sig: "span.v", text: "+1,4 dB", inScroll: true });
run.eq(
    layoutProblems(got([footer, { ...scrolled, clip: [0, 0, 200, 100] }])),
    [],
    "正例：滚出可视区下缘的字与容器外的页脚字框重叠，看不见，不算相交",
);
run.eq(layoutProblems(got([footer, scrolled])).length, 1, "反例：同样的位置不在滚动容器里（没有 clip）就算相交");
run.eq(
    layoutProblems(got([footer, { ...scrolled, clip: [0, 0, 200, 116] }])).length,
    1,
    "反例：滚动容器的可视区盖到页脚时，看得见的那一截相交照样查出",
);
run.eq(
    layoutProblems(got([a, { ...b, inScroll: true, clip: [0, 0, 200, 200] }])).length,
    1,
    "反例：都在可视区里的两个字框相交照样查出",
);
run.eq(
    visibleRect(item({ rect: [0, 90, 50, 120], clip: [0, 0, 100, 100] })),
    [0, 90, 50, 100],
    "可视部分：裁到容器下缘",
);
run.eq(visibleRect(item({ rect: [0, 90, 50, 120], clip: null })), [0, 90, 50, 120], "可视部分：不在滚动容器里不裁");
run.eq(overlapSize([0, 0, 10, 10], [5, 5, 15, 15]), [5, 5], "相交尺寸：5×5");
run.eq(overlapSize([0, 0, 10, 10], [20, 0, 30, 10]), [0, 0], "相交尺寸：不相交是 0×0");
run.eq(overlapArea([0, 0, 10, 10], [5, 5, 15, 15]), 25, "相交面积：5×5");
run.eq(overlapArea([0, 0, 10, 10], [10, 0, 20, 10]), 0, "相交面积：只挨着边不算");

run.finish();

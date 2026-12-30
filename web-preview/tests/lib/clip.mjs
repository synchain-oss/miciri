// SPDX-License-Identifier: GPL-3.0-or-later
//
// 页面冒烟共用：只用来裁切的盒子滚不动。
// overflow: hidden 的盒子没有滚动条，但脚本、焦点和辅助功能照样能把里面的内容滚走，用户自己滚不回来（理由见 web/app/shell/shell.css 开头）。
// 判据不靠某个引擎的行为：直接把每个裁切盒子往右下滚，读回来不是 0 就是能被滚走。

/**
 * 在页面里跑（传源码过去，参数是目标 document）：试着滚每一个只裁切、不该滚的盒子，返回滚得动的，每个一行“是谁 横×纵”。
 * 试完滚回原位；试之前就已经滚走的也算。本来就该滚的（overflow 是 auto 或 scroll）不看；
 * 只给读屏的 1 px 小盒（.sr、.sr-only）不看：里面没有能聚焦的东西，滚了也看不见。
 */
export function scrolledClips(d) {
    const out = [];
    for (const e of [d.documentElement, d.body, ...d.body.querySelectorAll("*")]) {
        if (e.closest(".sr, .sr-only, svg, script, style")) continue;
        const cs = d.defaultView.getComputedStyle(e);
        const both = `${cs.overflowX} ${cs.overflowY}`;
        if (/auto|scroll/.test(both) || (both === "visible visible" && e !== d.documentElement)) continue;
        const was = [e.scrollLeft, e.scrollTop];
        e.scrollLeft = 1e5;
        e.scrollTop = 1e5;
        const got = [e.scrollLeft, e.scrollTop];
        [e.scrollLeft, e.scrollTop] = was;
        if (![...was, ...got].some((v) => v !== 0)) continue;
        const name = e.tagName.toLowerCase() + (e.id ? `#${e.id}` : "") + [...e.classList].map((c) => `.${c}`).join("");
        out.push(`${name} ${got.map(Math.round).join("×")}${was.some((v) => v !== 0) ? "（已经滚走）" : ""}`);
    }
    return out;
}

/**
 * 给 startStaticServer 的 rewrite：把 overflow: clip 换成谁都不认的值，声明作废，@supports not (overflow: clip) 成立，
 * 页面就走旧引擎（Safari 16 之前）那条退路。
 */
export const withoutClip = (rel, body) =>
    rel.endsWith(".css") ? body.toString("utf8").replaceAll("overflow: clip", "overflow: no-such-value") : body;

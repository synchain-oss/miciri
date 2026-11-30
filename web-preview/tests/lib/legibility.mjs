// SPDX-License-Identifier: GPL-3.0-or-later
//
// 页面冒烟共用：浅玻璃面上的小字不能发虚。两条判据：
//   ① 计算字号 11.5px 及以下的可见文字，计算字重不得低于 --fw-ui。内嵌的 Noto Sans SC 没有 hinting，
//      100% 缩放下 400 的小号汉字笔画画不到标称颜色；新组件写小字时漏了字重，这里会列出它。
//      深色面（.dk：模态、详情面板、提示条、引导说明框、展开菜单、电平表的悬停提示）不在此列：浅色字在深底上已经够深。
//      什么算深色面只认 .dk 这一个标记，和 CSS 里把 --fw-ui 设回 400 的是同一个；新加深色面时挂上 dk 即可。
//      步骤条是 12.5px，不归这条管（它的字重由 smoke-flow-page 单独核对）。
//   ② 状态药丸的字色等于它的语气墨 --tn-ink，底色垫着 --slate-bg。base.css 按语气写的规则特异度更高，
//      曾经把这两样一起盖掉，绿药丸的字在玻璃上只剩约 2.4:1。
// 判读函数是纯函数（smoke-legibility-core 用坏样例与正例核对），页面里的采集只读计算样式，不改页面。

/** 小字的上限（px）：计算字号不大于它的文字要用 --fw-ui。 */
export const SMALL_TEXT_MAX_PX = 11.5;
/** 不受小字字重约束的深色面。 */
export const DARK_SURFACES = ".dk";

/**
 * 在页面里收集：可见、带直接文字子节点、不在深色面里的元素的字号与字重，以及页面根上的 --fw-ui。
 * 读屏专用的隐藏文字（.sr、.sr-only）、[hidden] 里的、visibility 不是 visible 的、没有排版框的都不算。
 * @param {{ eval: (js: string) => Promise<any> }} page 无头页面
 * @param {string} docExpr 取得目标 document 的表达式
 * @returns {Promise<{ token: string, items: { sig: string, text: string, size: number, weight: number }[] }>}
 */
export function readSmallText(page, docExpr) {
    return page.eval(`(() => {
        const d = ${docExpr};
        const w = d.defaultView;
        const token = w.getComputedStyle(d.documentElement).getPropertyValue("--fw-ui").trim();
        const sigOf = (el) => el.tagName.toLowerCase() + [...el.classList].map((c) => "." + c).join("") +
            (el.dataset.part ? '[data-part="' + el.dataset.part + '"]' : "");
        const items = [];
        const range = d.createRange();
        for (const el of d.body.querySelectorAll("*")) {
            if (el.closest(${JSON.stringify(DARK_SURFACES)} + ", .sr, .sr-only, [hidden], script, style, svg")) continue;
            const texts = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
            if (!texts.length) continue;
            const cs = w.getComputedStyle(el);
            if (cs.display === "none" || cs.visibility !== "visible") continue;
            const boxed = texts.some((t) => {
                range.selectNodeContents(t);
                return [...range.getClientRects()].some((r) => r.width > 0 && r.height > 0);
            });
            if (!boxed) continue;
            const p = el.parentElement;
            items.push({
                sig: (p ? sigOf(p) + " > " : "") + sigOf(el),
                text: texts.map((t) => t.textContent.trim()).join(" ").slice(0, 24),
                size: parseFloat(cs.fontSize),
                weight: parseFloat(cs.fontWeight),
            });
        }
        return { token, items };
    })()`);
}

/**
 * 判读①：字号不大于 maxPx 而字重低于 --fw-ui 的条目，每条一行；--fw-ui 读不出一个 400 以上的数也算问题。
 * @param {{ token: string, items: { sig: string, text: string, size: number, weight: number }[] }} got readSmallText 的结果
 */
export function smallTextProblems(got, maxPx = SMALL_TEXT_MAX_PX) {
    const token = Number(got.token);
    if (!got.token || !(token >= 400)) return [`--fw-ui 应是 400 以上的字重，实际 ${JSON.stringify(got.token)}`];
    return got.items
        .filter((it) => it.size <= maxPx + 0.01 && it.weight < token)
        .map((it) => `${it.sig} ${JSON.stringify(it.text)}：${it.size}px，字重 ${it.weight} < --fw-ui ${token}`);
}

/**
 * 在页面里收集每个可见、不在深色面里的状态药丸：实际的字色与底色，以及按它自己的 --tn-ink 与 --slate-bg 解析出的应有值。
 * 解析用一个不可见的探针挂在 body 上，读完立即移除。
 * @returns {Promise<{ tone: string, text: string, color: string, ink: string, bg: string, slate: string }[]>}
 */
export function readPills(page, docExpr) {
    return page.eval(`(() => {
        const d = ${docExpr};
        const w = d.defaultView;
        const probe = d.createElement("i");
        probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
        d.body.append(probe);
        const resolve = (prop, value) => {
            probe.style.setProperty(prop, value);
            return w.getComputedStyle(probe).getPropertyValue(prop);
        };
        const out = [];
        for (const el of d.querySelectorAll(".sc-pill")) {
            if (el.closest(${JSON.stringify(DARK_SURFACES)} + ", [hidden]") || !el.getClientRects().length) continue;
            const cs = w.getComputedStyle(el);
            if (cs.visibility !== "visible") continue;
            out.push({
                tone: el.dataset.tone || "",
                text: el.textContent.trim().slice(0, 24),
                color: cs.color,
                ink: resolve("color", cs.getPropertyValue("--tn-ink").trim()),
                bg: cs.backgroundColor,
                slate: resolve("background-color", "var(--slate-bg)"),
            });
        }
        probe.remove();
        return out;
    })()`);
}

/** 判读②：字色不是语气墨、或者底色没垫 --slate-bg 的药丸，每条一行。 */
export function pillProblems(pills) {
    const out = [];
    for (const p of pills) {
        const at = `药丸 ${JSON.stringify(p.text)}（${p.tone || "无语气"}）`;
        if (p.color !== p.ink) out.push(`${at}：字色 ${p.color}，应为 --tn-ink ${p.ink}`);
        if (p.bg !== p.slate) out.push(`${at}：底色 ${p.bg}，应垫 --slate-bg ${p.slate}`);
    }
    return out;
}

/** 两条判据一起跑，结果记进 run。label 写进断言说明，便于区分是哪个页面、哪个状态。 */
export async function checkLegibility(run, page, docExpr, label) {
    const small = await readSmallText(page, docExpr);
    run.check(small.items.length > 0, `${label}：应采集到浅玻璃面上的文字`);
    run.eq(smallTextProblems(small), [], `${label}：浅玻璃面上 ${SMALL_TEXT_MAX_PX}px 及以下的字不低于 --fw-ui`);
    run.eq(pillProblems(await readPills(page, docExpr)), [], `${label}：状态药丸用语气墨、垫 --slate-bg`);
}

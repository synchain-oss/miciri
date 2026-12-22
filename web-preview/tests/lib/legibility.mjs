// SPDX-License-Identifier: GPL-3.0-or-later
//
// 页面冒烟共用：浅玻璃面上的小字不能发虚。四条判据：
//   ① 计算字号 11.5px 及以下的可见文字，计算字重不得低于 --fw-ui。内嵌的 Noto Sans SC 没有 hinting，
//      100% 缩放下 400 的小号汉字笔画画不到标称颜色；新组件写小字时漏了字重，这里会列出它。
//      深色面（.dk：模态、详情面板、提示条、引导说明框、展开菜单、电平表的悬停提示）不在此列：浅色字在深底上已经够深。
//      什么算深色面只认 .dk 这一个标记，和 CSS 里把 --fw-ui 设回 400 的是同一个；新加深色面时挂上 dk 即可。
//      步骤条是 12.5px，不归这条管（它的字重由 smoke-flow-page 单独核对）。
//   ② 状态药丸的字色等于它的语气墨 --tn-ink，底色垫着 --slate-bg。base.css 按语气写的规则特异度更高，
//      曾经把这两样一起盖掉，绿药丸的字在玻璃上只剩约 2.4:1。
//   ③ 英文等宽小字真的画成 500：①只看计算字重，Miciri Mono 没有 500 的字面时（@font-face 被删，或 Regular 的声明区间盖住 500）
//      计算字重照样是 500，画出来却是 400，所以另外用画布按 --ff-mono 这条字体栈画同一行拉丁字，500 的墨量要比 400 多出一截。
//      DM Mono 的 Medium 比 Regular 约多 19%（10px 时实测 1.188；换字体前的等宽字体是 1.164），没有 500 的字面时两者逐像素相同。只比 400 与 500：
//      画布不认 font-synthesis:none，600 以上会合成粗体，那个数没有意义。
//   ④ 读数里的 .num 与所在元素协调（fontRoleProblems）：字号恒等；中文下字重与字体族也恒等（.num 在中文里没有任何视觉差别）；
//      英法下是等宽，字重等于所在面的 --fw-ui（浅玻璃面 500，深色面 400）。后代选择器误伤嵌套的 .num 会在这里变红。
// 判读函数是纯函数（smoke-legibility-core 用坏样例与正例核对），页面里的采集只读计算样式，不改页面。

/** 小字的上限（px）：计算字号不大于它的文字要用 --fw-ui。 */
export const SMALL_TEXT_MAX_PX = 11.5;
/** 等宽字体画 500 与 400 的墨量比的下限：真的有 500 字面时约 1.19（DM Mono，10px），没有时恰为 1。 */
export const MONO_MEDIUM_MIN_RATIO = 1.06;
/** 画布探针画的行：只用拉丁字母与数字，保证全部由 Miciri Mono 画，不会回退到 Noto Sans SC。 */
const MONO_INK_TEXT = "INPUT MIC TYPE TRUE PEAK 48 kHz 0123";
/** 画布探针的字号（px）：取小字的实际字号，小字号下的差别才是界面上看到的差别。 */
const MONO_INK_PX = 10;
/** 不受小字字重约束的深色面。 */
export const DARK_SURFACES = ".dk";

/**
 * 在页面里收集：可见、带直接文字子节点、不在深色面里的元素的字号与字重，以及页面根上的 --fw-ui。
 * 读屏专用的隐藏文字（.sr、.sr-only）、[hidden] 里的、visibility 不是 visible 的、没有排版框的都不算。
 * @param {{ eval: (js: string) => Promise<any> }} page 无头页面
 * @param {string} docExpr 取得目标 document 的表达式
 * @returns {Promise<{ token: string, items: { sig: string, text: string, family: string, size: number, weight: number }[] }>}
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
                family: cs.fontFamily.split(",")[0].replace(/["']/g, "").trim(),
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

/**
 * 在页面里按 --ff-mono 这条字体栈，用画布把同一行拉丁字分别画成 400 与 500，数各自的墨量（不透明度之和）。
 * 先按两个字重各加载一次字面，没加载好画出来的是回退字体，那样两个字重也会相同，判读时会报成「500 没有字面」。
 * @returns {Promise<{ stack: string, ink400: number, ink500: number }>}
 */
export function readMonoInk(page, docExpr) {
    return page.eval(`(async () => {
        const d = ${docExpr};
        const stack = d.defaultView.getComputedStyle(d.documentElement).getPropertyValue("--ff-mono").trim();
        const text = ${JSON.stringify(MONO_INK_TEXT)};
        for (const w of [400, 500]) await d.fonts.load(w + " 16px " + stack, text).catch(() => {});
        await d.fonts.ready;
        const ink = (weight) => {
            const c = d.createElement("canvas");
            c.width = 420;
            c.height = 40;
            const x = c.getContext("2d");
            x.font = weight + " ${MONO_INK_PX}px " + stack;
            x.textBaseline = "top";
            x.fillStyle = "#000";
            x.fillText(text, 2, 4);
            const px = x.getImageData(0, 0, c.width, c.height).data;
            let sum = 0;
            for (let i = 3; i < px.length; i += 4) sum += px[i];
            return sum;
        };
        return { stack, ink400: ink(400), ink500: ink(500) };
    })()`);
}

/**
 * 判读③：Miciri Mono 画 500 的墨量要比 400 多出 minRatio 倍；读不到字体栈、画不出东西、两者相同都算问题。
 * @param {{ stack: string, ink400: number, ink500: number }} got readMonoInk 的结果
 */
export function monoWeightProblems(got, minRatio = MONO_MEDIUM_MIN_RATIO) {
    if (!got.stack || !got.stack.includes("Miciri Mono")) {
        return [`--ff-mono 应以 Miciri Mono 打头，实际 ${JSON.stringify(got.stack)}`];
    }
    if (!(got.ink400 > 0) || !(got.ink500 > 0)) return ["画布没画出等宽字（字体没加载好，或探针坏了）"];
    const ratio = got.ink500 / got.ink400;
    if (ratio < minRatio) {
        return [
            `Miciri Mono 画 500 的墨量只有 400 的 ${ratio.toFixed(3)} 倍，应不小于 ${minRatio}：500 的字面没起作用` +
                "（Medium 的 @font-face 被删，或 Regular 的字重声明盖住了 500），英文等宽小字实际仍是 400",
        ];
    }
    return [];
}

// 按直接文字节点判定，深色面和 SVG 也检查。以下是允许保留原字体的来源。
const PLAIN_TEXT = [
    ".sc-tip", // 共用浮层显示的是纯文本 data-tip，触发器的正文仍检查。
    ".mc-copy__text", // 手动复制框里的文本需要原样复制，textarea 无法用子节点分段。
    "[data-part='about-copyright']", // 法定版权年份属于署名。
    "[data-part='about-contact']", // 联系邮箱作为完整地址显示。
    ".dg__title > .sc-chip", // 诊断里的宿主名称可能含版本号。
].join(", ");
// 大数字沿用 Space Grotesk，只豁免承载数字的元素。
const LARGE_NUMBER = ".readout__val, .rm__num, .rc__num > b, .dt__num > b";
const DIGIT = /\p{Decimal_Number}/u;
// 数字（或占位的 —）与紧跟的单位之间的空格，规则与 web/shared/dom.js 的 unitGap 相同。
const UNIT_SPACE = /[\d∞—][ \u00a0\u202f](?=\p{L}|[%°×]|\/\p{L})/u;
// 两边都是数字的小数点或小数逗号，规则同上。
const DECIMAL_MARK = /\d[.,]\d/;

/**
 * 读数与词语、小标的字体分工。条目来自 checkFontRoles 的页面采集；带 .num 的条目还带 parent（所在元素的计算样式）
 * 与 fwUi（该元素处生效的 --fw-ui）：
 *   所有语言：.num 的字号必须等于所在元素，否则整句里的数字会比整句大或小（后代选择器误伤嵌套的 .num 就是这个症状）。
 *   中文：.num 没有任何样式，字重与字体族也必须等于所在元素。
 *   英法：字体族是等宽（上面已查），字重必须等于 --fw-ui：浅玻璃面 500，深色面 400，不得写死。
 * 英法读数里数字与单位之间的空格（gap 条目是 .num__gap，text 就是那个空格）用正文字体画：等宽字里的空格和数字一样宽，
 * 看着像两个空格。所以 .num__gap 必须是正文字体 Miciri Sans，等宽文字节点里也不得留着“数字 空格 单位”。
 * 小数点和小数逗号同理，也包在 .num__gap 里；只查 .num（句中的读数），电平表标签这类单独的等宽数字不查。
 * 所有语言：.num__gap 的父元素不得是 flex 或 grid 容器（flexItem）：数字、空格、单位会各成一个弹性项，
 * 容器的 gap 加在空格两边，空格本身折叠成 0 宽，中文也受影响。
 */
export function fontRoleProblems(items) {
    const problems = [];
    for (const {
        text,
        lang,
        family,
        stack,
        size,
        eyebrow,
        units,
        number,
        weight,
        tracking,
        transform,
        plain,
        large,
        parent,
        fwUi,
        gap,
        flexItem,
    } of items) {
        const latin = lang === "en" || lang === "fr";
        if (latin && gap && family !== "Miciri Sans")
            problems.push(`读数里单位前的空格或小数点没用正文字体（${family}）：${JSON.stringify(text)}`);
        if (gap && flexItem)
            problems.push(`读数里单位前的空格或小数点成了弹性项，父元素是 flex/grid：${JSON.stringify(text)}`);
        if (latin && !plain && family === "Miciri Mono" && UNIT_SPACE.test(text))
            problems.push("等宽读数里数字与单位之间的空格没有改用正文字体：" + text);
        if (latin && number && DECIMAL_MARK.test(text)) problems.push("句中读数的小数点没有改用正文字体：" + text);
        if (number && parent) {
            if (!(Math.abs(size - parent.size) <= 0.01))
                problems.push(`数字字号 ${size}px 与所在元素 ${parent.size}px 不同：${text}`);
            if (latin) {
                if (weight !== fwUi) problems.push(`英法数字字重 ${weight} 应等于 --fw-ui ${fwUi}：${text}`);
            } else {
                if (weight !== parent.weight)
                    problems.push(`数字字重 ${weight} 应与所在元素 ${parent.weight} 相同：${text}`);
                if (stack !== parent.stack) problems.push(`数字字体族应与所在元素相同：${text}`);
            }
        }
        if (latin && family === "Miciri Mono") {
            const rest = text
                .replace(
                    /(?:demi-tons|semitones|dBFS\(A\)|dB\(A\)|dBFS|dBTP|dB|kHz|Hz|\/min|cm|ms|[skm])(?!\p{L})/gu,
                    "",
                )
                .replace(/[\d\s.,:…+−–—±%×°≈≤≥<>\/()-]/g, "");
            if (rest) problems.push("等宽文字含非读数：" + text);
        }
        // T20 是术语。拼写出的单位词（seconds、samples 等）留在正文，前面的数字仍须单独检查。
        if (
            latin &&
            family !== "Miciri Mono" &&
            (number || (!plain && !(large && family === "Space Grotesk") && DIGIT.test(text.replace(/\bT20\b/g, ""))))
        )
            problems.push("读数未用等宽字体：" + text);
        if (!eyebrow) continue;
        if (latin && (family !== "Miciri Sans" || weight !== 600)) problems.push("小标应为 Miciri Sans 600：" + text);
        if (Math.abs(tracking - (latin ? 0.025 : 0.22)) > 0.001 || !Number.isFinite(tracking))
            problems.push("小标字距异常：" + text);
        if (transform !== (latin || units ? "none" : "uppercase")) problems.push("小标大小写异常：" + text);
    }
    return problems;
}

export async function checkFontRoles(run, page, docExpr, label) {
    const items = await page.eval(`(()=>{
        const d=${docExpr}, w=d.defaultView, range=d.createRange(), out=[];
        for(const el of d.body.querySelectorAll("*")){
            if(el.closest(".sr, .sr-only, [hidden], script, style"))continue;
            const eyebrow=el.matches(".sc-eyebrow,.rm__eb");
            const number=el.matches(".num");
            const gap=el.matches(".num__gap");
            const cs=w.getComputedStyle(el);
            const flexItem=gap&&!!el.parentElement&&/flex|grid/.test(w.getComputedStyle(el.parentElement).display||"");
            if(cs.visibility!=="visible"||!el.getClientRects().length&&!flexItem)continue;
            const family=cs.fontFamily.split(",")[0].replace(/["']/g,"").trim();
            const ps=number&&el.parentElement?w.getComputedStyle(el.parentElement):null;
            const parent=ps&&{size:parseFloat(ps.fontSize),weight:Number(ps.fontWeight),stack:ps.fontFamily};
            const texts=[...el.childNodes].filter(n=>{
                if(n.nodeType!==3||!(gap?n.data:n.data.trim()))return false;
                if(!gap&&!eyebrow&&!number&&family!=="Miciri Mono"&&!${DIGIT}.test(n.data))return false;
                if(gap)return true;
                range.selectNodeContents(n);
                return range.getBoundingClientRect().width>0;
            }).map(n=>n.data);
            if(!eyebrow&&!texts.length)continue;
            if(eyebrow&&!texts.length)texts.push("");
            const lang=el.closest("[lang]")?.getAttribute("lang").toLowerCase().split("-")[0];
            for(const text of texts)out.push({text,lang,family,stack:cs.fontFamily,size:parseFloat(cs.fontSize),eyebrow,number,
                parent,fwUi:Number(cs.getPropertyValue("--fw-ui")),
                plain:!!el.closest(${JSON.stringify(PLAIN_TEXT)}),large:el.matches(${JSON.stringify(LARGE_NUMBER)}),
                units:el.matches(".sc-eyebrow--units"),gap,flexItem,weight:Number(cs.fontWeight),
                tracking:parseFloat(cs.letterSpacing)/parseFloat(cs.fontSize),transform:cs.textTransform});
        }
        return out;
    })()`);
    run.eq(fontRoleProblems(items), [], label + "：读数、词语与小标的字体分工");
}

/**
 * 三条判据一起跑，结果记进 run。label 写进断言说明，便于区分是哪个页面、哪个状态。
 * monoText 为 false 时不要求页面上有等宽小字：整屏只有大字和按钮的状态（远程模式的收尾屏）没有电平刻度那类读数，
 * 判据③的“有东西可管”在那里不成立；500 与 400 的墨量对比是画布探针，与页面内容无关，照常判。
 */
export async function checkLegibility(run, page, docExpr, label, { monoText = true } = {}) {
    await checkFontRoles(run, page, docExpr, label);
    const small = await readSmallText(page, docExpr);
    run.check(small.items.length > 0, `${label}：应采集到浅玻璃面上的文字`);
    run.eq(smallTextProblems(small), [], `${label}：浅玻璃面上 ${SMALL_TEXT_MAX_PX}px 及以下的字不低于 --fw-ui`);
    if (monoText)
        run.check(
            small.items.some(
                (it) => it.family === "Miciri Mono" && it.size <= SMALL_TEXT_MAX_PX && it.weight >= Number(small.token),
            ),
            `${label}：应采集到至少一处 ${SMALL_TEXT_MAX_PX}px 及以下、字重不低于 --fw-ui 的等宽小字（判据③有东西可管）`,
        );
    run.eq(pillProblems(await readPills(page, docExpr)), [], `${label}：状态药丸用语气墨、垫 --slate-bg`);
    run.eq(monoWeightProblems(await readMonoInk(page, docExpr)), [], `${label}：等宽小字的 500 真的画得比 400 深`);
}

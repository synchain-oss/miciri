// SPDX-License-Identifier: GPL-3.0-or-later
//
// 页面冒烟共用：版面不裁字。文案换了语言（法语比英文长）之后，下面几类问题会冒出来，这里统一在页面里量：
//   ① 被裁切的容器：overflow 不是 visible 而内容比盒子大（字被切掉）；
//   ② 文字溢出自己的盒子（不换行的字比盒子宽，压到邻居上）；
//   ③ 文字超出窗口，且不在可滚动的容器里；
//   ④ 文字被别的元素盖住（中心点命中的不是它自己、祖先或后代，例如按钮压在下一张卡的标签上）；
//   ⑤ 两个互不嵌套的文字元素的文字框相交（可滚动容器里的字只算容器可视区以内的部分：滚出去的字看不见，压不到容器外的字）。
// 打开着模态窗（aria-modal）时只量最上面那一层：背景被它盖住、被 inert，被盖住是有意的。
// 只读计算样式与几何，不改页面。窗口按设计盒大小（1120×700）开，量到的就是设计坐标。
// 判读函数 layoutProblems 是纯函数（smoke-layout-core 用坏样例与正例核对）：采集给原始记录，这里挑问题。

/**
 * 本来就在裁切的容器，不是字被切：叠卡舞台靠 overflow 把上下翻出去的卡藏起来；外壳盒子把挪到窗外的提示层与模态层裁掉；
 * 左栏电平管的标记槽把超出管子两端的标记切掉。
 */
export const INTENDED_CLIPS = [/^div\.stk\b/, /^div\.sc-shell\b/, /^div\.lt__slot\b/];

/**
 * 在页面里采集原始记录：被裁切的容器，以及每个可见文字元素的文字框。
 * @param {{ eval: (js: string) => Promise<any> }} page
 * @param {string} docExpr 取得目标 document 的表达式
 * @param {{ width: number, height: number }} win 窗口（设计盒）大小
 */
export function readLayout(page, docExpr, win) {
    return page.eval(`(() => {
        const d = ${docExpr};
        const w = d.defaultView;
        const W = ${win.width}, H = ${win.height};
        const sigOf = (el) => el.tagName.toLowerCase() + [...el.classList].map((c) => "." + c).join("") +
            (el.dataset.part ? "[" + el.dataset.part + "]" : "");
        // 打开着模态窗（aria-modal）时只量最上面那一层：背景被它盖住、被 inert，被盖住是有意的
        const modals = [...d.querySelectorAll('[aria-modal="true"]')].filter((m) => {
            const c = w.getComputedStyle(m);
            return c.display !== "none" && c.visibility === "visible" && !m.closest("[hidden]");
        });
        const scope = modals.length ? modals[modals.length - 1] : null;
        const clips = [];
        for (const el of d.body.querySelectorAll("*")) {
            if (el.closest(".sr, .sr-only, [hidden], script, style, svg")) continue;
            if (scope && !scope.contains(el)) continue;
            const cs = w.getComputedStyle(el);
            if (cs.display === "none" || cs.visibility !== "visible") continue;
            const clipX = cs.overflowX !== "visible";
            const clipY = cs.overflowY !== "visible";
            const scrolls = cs.overflowY === "auto" || cs.overflowY === "scroll";
            if ((clipX && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) ||
                (clipY && !scrolls && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0))
                clips.push({ sig: sigOf(el), text: (el.textContent || "").trim().slice(0, 24),
                    size: el.scrollWidth + "x" + el.scrollHeight + ">" + el.clientWidth + "x" + el.clientHeight });
        }
        const items = [];
        const ids = new Map();
        const range = d.createRange();
        const walker = d.createTreeWalker(d.body, NodeFilter.SHOW_ELEMENT);
        for (let el = walker.currentNode; el; el = walker.nextNode()) {
            const texts = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
            if (!texts.length) continue;
            if (el.closest(".sr, .sr-only, script, style, svg")) continue;
            if (scope && !scope.contains(el)) continue;
            let hidden = false;
            for (let a = el; a; a = a.parentElement) {
                const c = w.getComputedStyle(a);
                if (c.display === "none" || a.hidden || c.visibility === "hidden" || parseFloat(c.opacity) === 0) { hidden = true; break; }
            }
            if (hidden) continue;
            let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
            for (const t of texts) {
                range.selectNodeContents(t);
                for (const r of range.getClientRects()) {
                    if (r.width < 1 || r.height < 1) continue;
                    x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
                }
            }
            if (x1 <= x0 || y1 <= y0) continue;
            let inScroll = false;
            let clip = null;
            for (let a = el.parentElement; a; a = a.parentElement) {
                const c = w.getComputedStyle(a);
                if ((c.overflowY === "auto" || c.overflowY === "scroll") && a.scrollHeight > a.clientHeight + 1) {
                    inScroll = true;
                    // 滚动容器的可视区（内边框以内、滚动条以外）：滚出去的字被它裁掉，看不见
                    const r = a.getBoundingClientRect();
                    const l = r.left + a.clientLeft, t = r.top + a.clientTop;
                    clip = [l, t, l + a.clientWidth, t + a.clientHeight];
                    break;
                }
            }
            const box = el.getBoundingClientRect();
            const inside = x1 <= W && y1 <= H && x0 >= 0 && y0 >= 0;
            const hit = inside ? d.elementFromPoint((x0 + x1) / 2, (y0 + y1) / 2) : null;
            items.push({
                sig: sigOf(el),
                text: texts.map((t) => t.textContent.trim()).join(" ").slice(0, 40),
                rect: [x0, y0, x1, y1],
                spill: Math.max(0, box.left - x0, x1 - box.right),
                inScroll,
                clip,
                off: x1 > W + 1 || y1 > H + 1 || x0 < -1 || y0 < -1,
                // 盖住它的得是另一块有字的元素：整张卡上的透明点击层、没有文字的装饰层不算
                covered: !!hit && !(hit === el || el.contains(hit) || hit.contains(el)) && hit.textContent.trim() !== "",
                // 嵌套关系只在页面里能判：记下每个文字元素的序号与它的祖先里有文字的元素的序号
                id: items.length,
                anc: (() => { const out = []; for (let a = el.parentElement; a; a = a.parentElement) if (ids.has(a)) out.push(ids.get(a)); return out; })(),
            });
            ids.set(el, items.length - 1);
        }
        return { clips, items };
    })()`);
}

/** 两个文字框相交的宽与高（px），不相交是 [0, 0]。 */
export function overlapSize(a, b) {
    const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    return w > 0 && h > 0 ? [w, h] : [0, 0];
}

/** 两个文字框相交的面积（px²）。 */
export function overlapArea(a, b) {
    const [w, h] = overlapSize(a, b);
    return w * h;
}

/**
 * 文字框里看得见的那一块：在可滚动容器里的字只算容器可视区以内的部分（clip 是那块可视区，不在滚动容器里为 null）。
 * 滚出可视区的字被容器裁掉，在画面上不可能压到容器外的字（例如页脚）；仍在可视区里的部分照常参与相交判断。
 */
export function visibleRect(item) {
    const [x0, y0, x1, y1] = item.rect;
    if (!item.clip) return item.rect;
    const [l, t, r, b] = item.clip;
    return [Math.max(x0, l), Math.max(y0, t), Math.min(x1, r), Math.min(y1, b)];
}

/**
 * 判读：原始记录里的问题，每条一行；没有问题返回空表。
 * @param {{ clips: any[], items: any[] }} got readLayout 的结果
 * @param {{ intendedClips?: RegExp[], spillMax?: number, overlapMin?: number, ignoreCovered?: boolean, ignoreOverlap?: boolean }} [opt]
 *   overlapMin：文字框相交的宽和高都超过它才算（紧挨着的两行，字框常常互相蹭到一两个像素）；
 *   ignoreCovered：弹出的菜单与悬停提示本来就盖在别的字上，这类状态不判“被盖住”；
 *   ignoreOverlap：同理，弹出层的文字框与背景的文字框相交也是有意的
 */
export function layoutProblems(got, opt = {}) {
    const intended = opt.intendedClips ?? INTENDED_CLIPS;
    const spillMax = opt.spillMax ?? 1;
    const overlapMin = opt.overlapMin ?? 3;
    const out = [];
    for (const c of got.clips) {
        if (intended.some((re) => re.test(c.sig))) continue;
        out.push(`被裁切：${c.sig} ${c.size} ${JSON.stringify(c.text)}`);
    }
    for (const it of got.items) {
        if (it.off && !it.inScroll) out.push(`超出窗口：${it.sig} ${JSON.stringify(it.text)}`);
        if (it.spill > spillMax && !it.inScroll)
            out.push(`溢出自己的盒子 ${Math.round(it.spill)}px：${it.sig} ${JSON.stringify(it.text)}`);
        if (it.covered && !it.inScroll && !opt.ignoreCovered)
            out.push(`被别的元素盖住：${it.sig} ${JSON.stringify(it.text)}`);
    }
    for (let i = 0; i < got.items.length; i++) {
        for (let j = i + 1; j < got.items.length; j++) {
            const a = got.items[i];
            const b = got.items[j];
            if (opt.ignoreOverlap) continue;
            if (a.anc.includes(b.id) || b.anc.includes(a.id)) continue;
            const [w, h] = overlapSize(visibleRect(a), visibleRect(b));
            if (w > overlapMin && h > overlapMin)
                out.push(`文字相交：${a.sig} ${JSON.stringify(a.text)} 与 ${b.sig} ${JSON.stringify(b.text)}`);
        }
    }
    return out;
}

/** 在页面里量并判读一步。 */
export async function pageLayoutProblems(page, docExpr, win, opt) {
    return layoutProblems(await readLayout(page, docExpr, win), opt);
}

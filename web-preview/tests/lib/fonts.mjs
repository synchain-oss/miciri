// SPDX-License-Identifier: GPL-3.0-or-later
//
// 页面冒烟共用：核对离线字体在页面里真的加载成功。
// 字体文件缺失或文件名写错时，浏览器只在控制台报一条 404，页面会悄悄回退到系统字体、看起来照常，
// 所以不能只靠「没有页面错误」；这里直接问 document.fonts，每个族都要有字面且状态是 loaded。
// Miciri Mono 是两个静态文件（400 与 500）：`weights` 列出它必须各有一个、且字重声明恰好是这一档的字面，
// 500 的 @font-face 被删、或 Regular 的声明又写回 400 到 500，这里都会报。

/** 页面里应当存在的字族，以及一段能触发它加载的样本文字（汉字族要用汉字）。weights 是必须各有一个字面的字重（FontFace.weight 的写法）。 */
export const FONT_SAMPLES = Object.freeze([
    { family: "Space Grotesk", sample: "Aa0" },
    { family: "Miciri Sans", sample: "Aa0" },
    { family: "Miciri Mono", sample: "Aa0", weights: Object.freeze(["400", "500"]) },
    { family: "Noto Sans SC", sample: "汉" },
]);

/**
 * 在页面里逐族触发加载并读回 document.fonts 里每个字面的族名、字重声明与状态。
 * @param {{ eval: (js: string) => Promise<any> }} page 无头页面
 * @param {string} docExpr 取得目标 document 的表达式，例如 "document" 或框架里的 contentDocument
 * @returns {Promise<{ family: string, weight: string, status: string }[]>}
 */
export function readFontFaces(page, docExpr) {
    const samples = JSON.stringify(FONT_SAMPLES);
    return page.eval(`(async () => {
        const d = ${docExpr};
        for (const { family, sample, weights } of ${samples}) {
            // 加载失败时 load() 会拒绝；失败的事实由下面读到的 status 给出，这里不让它中断整个读取
            for (const weight of weights ?? ["400"]) await d.fonts.load(weight + ' 16px "' + family + '"', sample).catch(() => {});
        }
        await d.fonts.ready; // 还有字面在加载时先等它落定，再读状态
        return [...d.fonts].map((f) => ({ family: f.family.replace(/^["']|["']$/g, ""), weight: String(f.weight), status: f.status }));
    })()`);
}

/**
 * 判读：每个应有的族都至少有一个字面，且它的所有字面都是 loaded；有 weights 的族还要每一档各有一个 loaded 的字面。
 * 返回问题列表，空表示全部正常。
 * @param {{ family: string, weight?: string, status: string }[]} faces readFontFaces 的结果
 * @param {{ family: string, weights?: readonly string[] }[]} [samples] 应有的族，缺省取 FONT_SAMPLES
 */
export function fontProblems(faces, samples = FONT_SAMPLES) {
    const problems = [];
    for (const { family, weights } of samples) {
        const mine = faces.filter((f) => f.family === family);
        if (mine.length === 0) {
            problems.push(`${family}：页面里没有这个字面（@font-face 缺失或族名不对）`);
            continue;
        }
        for (const f of mine) if (f.status !== "loaded") problems.push(`${family}：状态是 ${f.status}，不是 loaded`);
        for (const w of weights ?? []) {
            if (!mine.some((f) => f.weight === w && f.status === "loaded")) {
                const have = mine.map((f) => f.weight).join("、");
                problems.push(`${family}：没有声明为字重 ${w} 的已加载字面（页面里的字重声明：${have}）`);
            }
        }
    }
    return problems;
}

/** 在页面里核对离线字体都已加载，结果记进 run。label 写进断言说明，便于区分是哪个页面。 */
export async function checkFontsLoaded(run, page, docExpr, label) {
    const faces = await readFontFaces(page, docExpr);
    run.eq(
        fontProblems(faces),
        [],
        `${label}：离线字体（含 Miciri Mono 的 400 与 500 两个字面）都应已加载（document.fonts）`,
    );
}

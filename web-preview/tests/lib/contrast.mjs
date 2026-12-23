// SPDX-License-Identifier: GPL-3.0-or-later
//
// 从截图里量颜色：文字的颜色、它身后的底色、两者的对比度（WCAG 的算法）。
// 界面的底是几层半透明叠出来的，从计算样式算不出实际颜色，所以截取这块画面，取其中最多的颜色当底色。

/**
 * 一个元素的字色与实际画出来的底色。docExpr 是外壳文档的表达式（预览页 iframe 里的 contentDocument）。
 * @returns {Promise<{fg: number[], bg: number[]}>} 两个 [r, g, b]，0 到 255；底色按 4 级一档归并
 */
export async function paintedColours(page, docExpr, sel) {
    const { color, ...clip } = await page.eval(`(() => {
        const f = document.getElementById("frame").getBoundingClientRect();
        const e = ${docExpr}.querySelector(${JSON.stringify(sel)});
        const r = e.getBoundingClientRect();
        return { x: f.x + r.x + 4, y: f.y + r.y + 4, width: r.width - 8, height: r.height - 8, color: getComputedStyle(e).color };
    })()`);
    const shot = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
    return page.eval(`(async () => {
        const img = new Image();
        img.src = "data:image/png;base64,${shot.data}";
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width; c.height = img.height;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        const px = g.getImageData(0, 0, c.width, c.height).data;
        const count = new Map();
        for (let i = 0; i < px.length; i += 4) {
            const k = [px[i] >> 2, px[i + 1] >> 2, px[i + 2] >> 2].join();
            count.set(k, (count.get(k) || 0) + 1);
        }
        const bg = [...count].sort((a, b) => b[1] - a[1])[0][0].split(",").map((v) => v * 4 + 2);
        g.clearRect(0, 0, 1, 1); g.fillStyle = ${JSON.stringify(color)}; g.fillRect(0, 0, 1, 1);
        return { fg: [...g.getImageData(0, 0, 1, 1).data].slice(0, 3), bg };
    })()`);
}

const luminance = (rgb) =>
    rgb
        .map((v) => v / 255)
        .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
        .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);

/** 两个颜色的对比度，1 到 21。 */
export function contrastRatio({ fg, bg }) {
    const [light, dark] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
    return (light + 0.05) / (dark + 0.05);
}

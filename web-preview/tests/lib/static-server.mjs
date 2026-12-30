// SPDX-License-Identifier: GPL-3.0-or-later
// Derived from synchain-oss/rinne; see upstream/web.json
//
// 冒烟用的最小静态服务器：站点根是仓库根，只监听 127.0.0.1 的临时端口，no-store，挡目录穿越。
// web-preview/serve.mjs 是给人用的（固定端口），这里是给自动化用的：缺省每次由系统分配临时端口，
// 可以并行起多个，固定端口被谁占着都不影响冒烟。

import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".png": "image/png",
};

/**
 * 浏览器拒绝打开的端口里大于 1023 的那些（Chromium 报 net::ERR_UNSAFE_PORT）。
 * 有的 Windows 机器临时端口从 1024 起分配，会抽到它们，页面就打不开。
 */
const UNSAFE_PORTS = new Set([
    1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);
export const isUnsafePort = (port) => UNSAFE_PORTS.has(port);

/**
 * 启动服务器，返回 { url, close() }。port 缺省 0（系统分配临时端口，避开浏览器禁用的）；指定端口被占用时抛错。
 * rewrite(路径, 文件内容) 可以改发出去的内容（例如 lib/clip.mjs 用它演不认 overflow: clip 的旧引擎），磁盘上的文件不动。
 */
export async function startStaticServer(root, { port: wanted = 0, rewrite = null } = {}) {
    const base = path.resolve(root);
    const server = http.createServer((req, res) => {
        let rel;
        try {
            rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
        } catch {
            res.writeHead(400).end();
            return;
        }
        if (rel === "/favicon.ico") {
            res.writeHead(204).end(); // 浏览器自己会要，不让它在控制台留 404
            return;
        }
        // 只放行 /web/ 与 /web-preview/，以点开头的路径段一律 404
        if (!/^\/(web|web-preview)\//.test(rel) || rel.split(/[/\\]/).some((seg) => seg.startsWith("."))) {
            res.writeHead(404).end("404");
            return;
        }
        let file = path.resolve(base, "." + rel);
        if (file !== base && !file.startsWith(base + path.sep)) {
            res.writeHead(404).end("404");
            return;
        }
        try {
            if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
            const raw = fs.readFileSync(file);
            const body = rewrite ? rewrite(rel, raw) : raw;
            res.writeHead(200, {
                "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
                "Cache-Control": "no-store",
            });
            res.end(req.method === "HEAD" ? undefined : body);
        } catch {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404");
        }
    });
    const listen = () =>
        new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen(wanted, "127.0.0.1", () => {
                server.off("error", reject);
                resolve();
            });
        });
    await listen();
    while (!wanted && isUnsafePort(server.address().port)) {
        await new Promise((resolve) => server.close(resolve));
        await listen();
    }
    const { port } = server.address();
    return {
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

// SPDX-License-Identifier: GPL-3.0-or-later
//
// 流程页面冒烟（无头浏览器）：预览页用假桥装载真源页面，端到端核对
//   ① 接通页：接通观察自己开、一轮接一轮、听到声音后变成信号正常且不挪焦点，信号不正常时离开接通页也接着观察，开别的步骤时先取消它；首次接通、信号正常、无信号的红色诊断（开始按钮不可用）、立体声一路无声（可点的药丸与声道提示窗）；
//   ② 叠卡：翻页（点上下露出的卡、PageDown/PageUp、滚轮）、耳机麦没有方向步、步骤条按状态着图标；
//   ③ 测试中：整窗远距离模式，指令 ≥ 48 px、念的字 ≥ 64 px，倒计时与拍手槽位随模拟推进，取消回到准备页；
//      手动分段：收够之前“结束”不可用并写明还差什么，够了用键盘结束，之后每段等“开始”、待开始时不倒数也不推进，
//      重来时退回待开始；房间与轻拍的大字是“有效 n / 总数”、不倒数，差一下时说“采集到足够的素材后会自动结束（继续）”，
//      轻拍逐下给判定、凑够自己往下走，到上限不够时请用户重新测量；方向步的第一个方向也等“开始”、不写累计角度；
//      自动推进（phases=auto）时没有这两个按钮；
//   ④ 成功屏与结果页：绿色成功屏之后落在这一步的结果页，数字与档位词来自快照，重测显示准备页；
//   ⑤ 左栏：结果标记与悬停提示、峰值读数；
//   ⑥ 关窗再开：全零做完一轮后仍落在关窗前停的那一页，步骤条与折叠摘要跟着信号判断；信号恢复后左栏药丸在别的页上也自己转绿；
//      无信号时别的步骤的“开始”也锁住，写原因，给回接通页的按钮；报告里的“重测”不开始测量；
//   ⑥b 重开窗口回到上次的页面：停在哪页重开还在哪页，处理器给了坏值（未知页面、不是对象）回接通页，旧的原生端没有 nav 照旧按结果挑首屏，
//      报告页上没有信号时仍回报告、各步“开始”照常锁住；
//   ⑦ 英文下同样成立，没有占位符残留，没有页面异常。
// 没有浏览器时整套跳过（退出码 2），不是通过。
//
// 用法：node web-preview/tests/smoke-flow-page.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { NO_BROWSER_HINT, findBrowser, launchBrowser } from "./lib/browser.mjs";
import { startStaticServer } from "./lib/static-server.mjs";
import { checkFontsLoaded } from "./lib/fonts.mjs";
import { checkFontRoles, checkLegibility } from "./lib/legibility.mjs";
import { pageLayoutProblems } from "./lib/layout.mjs";
import { DESIGN } from "../../web/shared/design-box.js";

const ROOT = repoRoot();
const run = createRun("流程页（页面）");
if (!findBrowser()) run.skip(NO_BROWSER_HINT);
const { default: FLOW_STRINGS } = await import(pathToFileURL(path.join(ROOT, "web/app/flow/flow-strings.js")).href);

const FD = "document.getElementById('frame').contentDocument";
const M = "window.__MICIRI_MOCK__";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = await startStaticServer(ROOT);
const browser = await launchBrowser({ width: 1400, height: 1000 });
try {
    const page = await browser.newPage();
    await page.send("Emulation.setDeviceMetricsOverride", {
        width: 1400,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: 1400,
        screenHeight: 1000,
    });
    const q = (sel) => `${FD}.querySelector(${JSON.stringify(sel)})`;
    const exists = (sel) => page.eval(`!!${q(sel)}`);
    const text = (sel) => page.eval(`${q(sel)}?.textContent ?? null`);
    const click = (sel) => page.eval(`${q(sel)}.click()`);
    const call = (js) => page.eval(`${M}.${js}`);
    const stackStep = () => page.eval(`${q(".stk")}?.dataset.step ?? null`);
    const mode = () => page.eval(`${FD}.getElementById("shell").dataset.remote`);
    const fontPx = (sel) => page.eval(`parseFloat(getComputedStyle(${q(sel)}).fontSize)`);
    const prepStart = '[data-part="prep"] .pn__cta .sc-btn--cta';
    // 准备页的“开始”就是通用主按钮的样子：和准备页之外同类名的探针按钮逐项比计算样式，准备页另加醒目样式就会不同。
    const checkPlainStart = async (disabled, label) => {
        const [actual, plain, base, arrow] = await page.eval(`(() => {
            const start = ${q(prepStart)};
            const panel = ${FD}.createElement("div");
            panel.className = "panel sc-glass";
            const probe = ${FD}.createElement("button");
            probe.className = start.className;
            probe.disabled = ${disabled};
            panel.append(probe);
            const token = ${FD}.createElement("i");
            token.style.backgroundColor = "var(--acc-cta)";
            panel.append(token);
            ${q("#main")}.append(panel);
            const look = (n) => {
                const s = getComputedStyle(n);
                return ["animationName", "backgroundImage", "backgroundColor", "color", "borderColor", "boxShadow", "filter",
                    "opacity", "fontSize", "letterSpacing", "padding", "minWidth", "minHeight"].map((k) => k + "=" + s[k]);
            };
            const got = [look(start), look(probe),
                getComputedStyle(start).backgroundColor === getComputedStyle(token).backgroundColor,
                getComputedStyle(start, "::before").content];
            panel.remove();
            return got;
        })()`);
        run.eq(actual, plain, `${label}：和通用主按钮一样，没有另加的渐变、光环、呼吸或尺寸`);
        run.eq([base, arrow], [true, "none"], `${label}：浅紫纯色底，前面没有三角`);
    };
    // 大字屏等“开始”和正在录是同一块底、同一套深字，“开始”不呼吸；红、绿屏各有自己的底，字也是深的。
    // 返回底色，调用处拿来和正在录的那一屏比。
    const checkRemoteTone = async (tone, label) => {
        const [actual, background] = await page.eval(`(() => {
            const rm = ${q(".rm")};
            const probe = ${FD}.createElement("i");
            probe.style.color = "var(--txt-1)";
            ${q("#shell")}.append(probe);
            const ink = getComputedStyle(probe).color;
            probe.remove();
            const words = [...rm.querySelectorAll(".rm__cmd, .rm__words, .rm__sub, .rm__need, .rm__aux, .rm__num, .rm__cancel")];
            const go = rm.querySelector(".rm__go");
            const style = getComputedStyle(rm);
            return [[rm.dataset.rtone, words.length > 0 && words.every((e) => getComputedStyle(e).color === ink),
                go ? getComputedStyle(go).animationName : "none"], style.backgroundImage + " " + style.borderColor];
        })()`);
        run.eq(actual, [tone, true, "none"], label);
        return background;
    };
    const focused = () => page.eval(`${FD}.activeElement?.dataset.part ?? null`);
    // 自然念的整段用 --fs-remote-passage，整窗横向、纵向都不溢出（改文案、改字号时会变红）
    const passageFits = async (lang) => {
        const r = await page.eval(`(() => {
            const w = ${q(".rm__words--passage")};
            const rm = ${q(".rm")};
            if (!w || !rm) return null;
            const probe = ${FD}.createElement("span");
            probe.style.fontSize = "var(--fs-remote-passage)";
            rm.append(probe);
            const want = getComputedStyle(probe).fontSize;
            probe.remove();
            return [getComputedStyle(w).fontSize === want, rm.scrollWidth <= rm.clientWidth + 1, rm.scrollHeight <= rm.clientHeight + 1];
        })()`);
        run.eq(r, [true, true, true], `${lang}：自然念的整段用小一号的字，整窗不溢出`);
    };
    // 页面级位置的上报（setNav）夹在别的调用之间，查调用顺序时不算
    const notNav = (name) => name !== "setNav";
    const phaseCalls = async () =>
        (await page.eval(`${M}.calls.map((c) => c.name)`)).filter((n) => n === "startPhase" || n === "endPhase");
    // 真的按键（经浏览器的输入管线），落在页面里有焦点的元素上：按钮按 Enter 会触发 click
    const pressEnter = async () => {
        const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
        await page.send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...key });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    };
    // 步骤条是 12.5px，不归小字判据（11.5px 及以下）管，这里单独核对：每一步的字重不低于 --fw-ui（当前步是 600），
    // “进阶”角标不单写字重，跟所在的步骤一样重
    const stepWeightProblems = () =>
        page.eval(`(() => {
            const w = ${FD}.defaultView;
            const token = Number(w.getComputedStyle(${FD}.documentElement).getPropertyValue("--fw-ui"));
            if (!(token >= 400)) return ["--fw-ui 读不出 400 以上的字重"];
            const fw = (e) => Number(w.getComputedStyle(e).fontWeight);
            const out = [];
            for (const b of ${FD}.querySelectorAll(".step")) {
                if (fw(b) < token) out.push(b.dataset.step + "：字重 " + fw(b) + " < --fw-ui " + token);
                const adv = b.querySelector(".step__adv");
                if (adv && fw(adv) !== fw(b)) out.push(b.dataset.step + " 的进阶角标：字重 " + fw(adv) + "，所在步骤是 " + fw(b));
            }
            return out;
        })()`);
    const goStep = async (id) => {
        await click(`.step[data-step="${id}"]`);
        await page.waitFor(`${q(".stk")}?.dataset.step === ${JSON.stringify(id)}`, { label: `翻到 ${id}` });
    };
    // 这个实例第一次进指向：先是说明可选的提示卡（见 smoke-dir-intro-page），按“测指向”才到准备页
    const goDirPrep = async () => {
        await goStep("direction");
        await click('[data-part="intro-go"]');
        await page.waitFor(`${q('[data-part="prep"]')}?.dataset.step === "direction"`, { label: "指向的准备页" });
    };
    const loadPage = async (query = "") => {
        await page.openPreview(`${server.url}/web-preview/index.html${query}`, { allowBootError: true });
        run.eq(await page.eval(`${FD}.documentElement.dataset.bootError ?? null`), null, "不应有启动错误");
    };

    // ---- ① 连接页 ----
    await loadPage();
    await checkFontsLoaded(run, page, FD, "流程页");
    run.eq(await stackStep(), "connect", "没有结果时落在连接页");
    run.eq(await page.eval(`${q('[data-part="connect"]')}.dataset.mode`), "first", "首次连接页");
    await checkLegibility(run, page, FD, "连接页（首次）");
    const connectStarts = () =>
        page.eval(`${M}.calls.filter((c) => c.name === "startStep" && c.args[0] === "connect").length`);
    await sleep(250);
    run.eq(await page.eval(`${M}.sim.runningStep()`), null, "打开后连接页不自动开始");
    run.eq(await connectStarts(), 0, "打开后不自动调用 startStep(connect)");
    run.eq(await text('[data-part="cta"]'), "开始", "首次连接页主按钮是“开始”");
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), false, "首次连接页“开始”按钮可点");
    // 开始之前的提醒同在一条灰色横幅里：戴耳机、先开监听、调好增益后别再动位置
    run.eq(
        await page.eval(
            `[...${FD}.querySelectorAll('[data-part="connect-notes"] [data-note]')].map((n) => n.dataset.note)`,
        ),
        ["flow.cn.phones", "flow.cn.monitor", "flow.pp.stay"],
        "首次连接页：一条横幅里依次是耳机、监听、别动位置",
    );
    run.eq(
        await text('[data-note="flow.cn.monitor"]'),
        "请在宿主中打开这条轨道的监听开关（输入监听）。",
        "首次连接页：点“开始”之前先提醒打开宿主里这条轨道的监听开关",
    );
    const stay =
        "增益调好以后，话筒、支架和增益旋钮在测试过程中尽量保持一致；并且一直留在平时录音的位置。我们测试的正是这个位置是否合理。";
    run.eq(await text('[data-note="flow.pp.stay"]'), stay, "首次连接页：保持平常的录音位置");
    // 未听过时去其他步骤：开始不可点，原因引导回连接页点“开始”，并提供返回连接按钮
    await goStep("gain");
    run.eq(
        [
            await text('[data-part="prep-note"][data-note="flow.pp.stay"]'),
            await text('[data-part="prep"] .pn__steps li:nth-child(2) > div'),
            (await text('[data-part="prep"]')).includes("哇哈哈"),
        ],
        [stay, "尽可能大声地发声", false],
        "增益准备页：右栏提醒保持录音位置，怎么做里没有例子",
    );
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), true, "没听过时其他步骤的开始不可用");
    await checkPlainStart(true, "准备页不能开始时的按钮");
    run.check(
        (await text("#pp-why")).includes("连接") && (await text("#pp-why")).includes("开始"),
        "没听过时原因引导回连接页点“开始”",
    );
    await click(".pn__cta .sc-btn:not(.sc-btn--cta)");
    await page.waitFor(`${q(".stk")}?.dataset.step === "connect"`, { label: "点返回连接回到连接页" });
    // 点“开始”立刻切到大字朗读视图，显示“请朗读”、大字例句、倒计时和取消
    await click('[data-part="cta"]');
    run.eq(await mode(), "1", "点“开始”后立刻进入运行视图");
    await page.waitFor(`${M}.sim.runningStep() === "connect"`, { label: "桥收到 startStep(connect)" });
    run.eq(await page.eval(`${q(".rm")}?.dataset.step`), "connect", "运行视图是连接步");
    run.eq(await text('[data-part="cmd"]'), "请朗读", "大字指令是“请朗读”");
    run.eq(await text('[data-part="words"]'), "四十七，七十四，三十四，四十三。", "大字显示例句");
    run.check((await fontPx(".rm__words")) >= 64, "例句字号 ≥ 64 px");
    run.eq(await text(".rm__num"), "6", "倒计时按连接步计划时长显示");
    await call(`sim.advance(2)`);
    await page.waitFor(`${q(".rm__num")}?.textContent === "4"`, { label: "连接步倒计时随进度减少" });
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消连接步回到连接页" });
    run.eq(await page.eval(`${q('[data-part="connect"]')}.dataset.mode`), "first", "取消后仍停在首次连接页");
    run.eq(await page.eval(`${M}.sim.runningStep()`), null, "取消后不再自动重启");
    // 完整跑完一轮：直接回到结果显示，不插成功屏
    await call(`sim.setInput("ok")`);
    await click('[data-part="cta"]');
    await page.waitFor(`${M}.sim.runningStep() === "connect"`, { label: "再次点开始" });
    await call(`sim.advance(6)`);
    await page.waitFor(
        `${FD}.getElementById("shell").dataset.remote === "0" && ${q('[data-part="connect"]')}?.dataset.mode === "ok"`,
        { label: "一轮结束后直接显示信号正常结果" },
    );
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), false, "信号正常：下一步按钮可点");
    run.eq(await page.eval(`${M}.sim.runningStep()`), null, "信号正常后没有在跑的步骤");
    // 点“请再读一遍”立刻切到运行视图，取消回到结果页
    await click('[data-part="connect-reread"]');
    run.eq(await mode(), "1", "点“请再读一遍”后立刻进入运行视图");
    await page.waitFor(`${M}.sim.runningStep() === "connect"`, { label: "“请再读一遍”启动连接步" });
    run.eq(await text('[data-part="words"]'), "四十七，七十四，三十四，四十三。", "再读一遍显示大字例句");
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消再读一遍回到结果" });
    await call(`sim.setInput(null)`);
    await checkLegibility(run, page, FD, "连接页（信号正常）");
    // zh / en / fr 下连接准备页与运行视图版面检查
    const winBox = { width: DESIGN.shell.w, height: DESIGN.shell.h };
    for (const lang of ["zh", "en", "fr"]) {
        await loadPage(`?lang=${lang}`);
        run.eq(await pageLayoutProblems(page, FD, winBox), [], `${lang}：连接准备页不裁字、不压字`);
        await click('[data-part="cta"]');
        await page.waitFor(`${q(".rm")}?.dataset.step === "connect"`, { label: `${lang}：进入连接运行视图` });
        run.eq(await pageLayoutProblems(page, FD, winBox), [], `${lang}：连接运行视图不裁字、不压字`);
        await click('[data-part="cancel"]');
        await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, {
            label: `${lang}：退出连接运行视图`,
        });
        // 几乎没有声音的正文是诊断里较长的一段：三种语言都放得下，按钮和不能往下走的原因都在面板里
        await call(`mutate((s) => { s.connect.signalState = "near-silence"; })`);
        await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "near"`, {
            label: `${lang}：near-silence`,
        });
        run.eq(await pageLayoutProblems(page, FD, winBox), [], `${lang}：连接页（几乎没有声音）不裁字、不压字`);
        run.eq(
            await page.eval(`(() => {
                const card = ${q(".stk__cur")};
                const box = ${q('[data-part="connect"]')}.getBoundingClientRect();
                const inside = [...card.querySelectorAll(".pn__cta .sc-btn, #dg-why, .pn__lead")].every((n) => {
                    const r = n.getBoundingClientRect();
                    return r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right;
                });
                return [inside, card.scrollHeight - card.clientHeight];
            })()`),
            [true, 0],
            `${lang}：连接页（几乎没有声音）的正文与按钮都在面板里，不用滚动`,
        );
    }
    await loadPage();
    await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "ok"`, { label: "信号正常后连接页应换成 ok" });
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), false, "信号正常后下一步按钮可用");
    await call(`mutate((s) => { s.connect.signalState = "no-callback"; s.connect.callbackAgeSec = 3; })`);
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "nocb"`, { label: "没收到音频的诊断" });
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), true, "没收到音频：下一步按钮不可用");
    run.eq(await page.eval(`${q(".dg__ic")}.dataset.tone`), "red", "没收到音频：红色图标");
    await checkLegibility(run, page, FD, "连接页（没收到音频）");
    run.check((await text(".pn__lead")).includes("3"), "没收到音频：说明里带秒数（来自快照）");
    run.eq(
        await page.eval(`!!${q("#dg-why")} && ${q('[data-part="cta"]')}.getAttribute("aria-describedby") === "dg-why"`),
        true,
        "不可用的按钮指向原因",
    );
    // 上次检测没有信号，电平表上又有了声音：红色页换成“请重新检测”，药丸不再写无信号；仍要测过才能往下走
    await call(`emitMeters({ peakDbfsL: -11.4, levelDbfsL: -24 })`);
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "back"`, { label: "又有声音了的提示" });
    run.eq(await page.eval(`${q(".dg__ic")}.dataset.tone`), "amber", "又有声音了：琥珀色图标");
    run.check((await text('[data-part="signal-pill"]')).includes("检测到信号"), "又有声音了：药丸不再写没有信号");
    run.eq(
        await page.eval(
            `[${q('[data-part="cta"]')}.disabled, ${q('[data-part="connect-retry"]')}.classList.contains("sc-btn--cta")]`,
        ),
        [true, true],
        "又有声音了：下一步仍锁着，重新检测是主按钮",
    );
    await checkLegibility(run, page, FD, "连接页（又有声音了）");
    run.eq(await pageLayoutProblems(page, FD, winBox), [], "连接页（又有声音了）不裁字、不压字");
    await call(`mutate((s) => { s.connect.signalState = "all-zero-after-signal"; })`);
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "zero2"`, {
        label: "换了结论：之前听到的不算数",
    });
    await call(`emitMeters({ peakDbfsL: -80, levelDbfsL: -80 })`);
    // 几乎没有声音：标题与药丸同全零，下一步锁着；空输入的峰值不算声音，说了话才换成“请重新检测”
    await call(`mutate((s) => { s.connect.signalState = "near-silence"; })`);
    await call(`emitMeters({ peakDbfsL: -69, levelDbfsL: -82 })`);
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "near"`, { label: "几乎没有声音的诊断" });
    run.eq(
        [
            await text(".dg__title"),
            await page.eval(`${q(".dg__ic")}.dataset.tone`),
            await text(".pn__lead"),
            await page.eval(`[...${FD}.querySelectorAll(".pn__viz .pn__row")].map((r) => r.innerText.split(/\\s+/))`),
        ],
        [
            "没有检测到信号",
            "red",
            FLOW_STRINGS.zh["flow.dg.near.b"],
            [
                ["音频流", "正常"],
                ["电平", "没有信号"],
            ],
        ],
        "几乎没有声音：红色，标题、正文与检测结果",
    );
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), true, "几乎没有声音：下一步按钮不可用");
    run.check((await text('[data-part="signal-pill"]')).includes("无信号"), "几乎没有声音：药丸写无信号");
    await checkLegibility(run, page, FD, "连接页（几乎没有声音）");
    // 声卡带着 −60 dBFS 的直流：电平表停在那里，但不是声音，原因说明不能被“已检测到声音”换掉
    await call(`emitMeters({ peakDbfsL: -59.7, levelDbfsL: -60 })`);
    await sleep(300);
    run.eq(
        [
            await page.eval(`${q('[data-part="connect"]')}.dataset.mode`),
            await text(".pn__lead"),
            (await text('[data-part="signal-pill"]')).includes("无信号"),
        ],
        ["near", FLOW_STRINGS.zh["flow.dg.near.b"], true],
        "几乎没有声音：声卡的直流偏移不算又有了声音",
    );
    await call(`emitMeters({ peakDbfsL: -11.4, levelDbfsL: -24 })`);
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "back"`, {
        label: "几乎没有声音之后又有声音的提示",
    });
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), true, "又有声音了：重新检测之前仍锁着");
    await call(`emitMeters({ peakDbfsL: -80, levelDbfsL: -80 })`);
    await call(
        `mutate((s) => { s.connect.signalState = "ok"; s.device.layout = "stereo"; s.connect.channelStatusL = "signal"; s.connect.channelStatusR = "silent"; s.connect.channelPrompt = "one-silent"; })`,
    );
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "st1"`, { label: "一路无声的诊断" });
    await checkLegibility(run, page, FD, "连接页（一路无声）");
    run.eq(await page.eval(`${q('[data-part="pill-action"]')}.hidden`), false, "左栏药丸出现可点的声道提示");
    await click('[data-part="pill-action"]');
    run.eq(await exists('[data-part="channel-prompt"]'), true, "点药丸打开声道提示窗");
    run.eq(await page.eval(`!${q('[data-part="channel-prompt"]')}.closest("[hidden]")`), true, "声道提示窗可见");
    await click('[data-part="chp-close"]');
    run.eq(
        await page.eval(`${q('[data-part="channel-prompt"]')}.closest("[hidden]") !== null`),
        true,
        "关闭声道提示窗",
    );
    await call(`mutate((s) => { s.connect.channelPrompt = "identical"; })`);
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "same"`, { label: "两路相同的诊断" });
    await click('[data-part="dismiss"]');
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "ok"`, { label: "不再提醒后回到正常页" });
    run.check((await page.eval(`${M}.calls.map((c) => c.name)`)).includes("dismissChannelPrompt"), "“不再提醒”走桥");
    await call(`mutate((s) => { s.device.layout = "mono"; s.connect.channelPrompt = "none"; })`);

    // ---- ② 叠卡与步骤条 ----
    // 整张卡的焦点框只在用键盘时画，画在卡片里面（外面有裁切）。脚本移过去的焦点，:focus-visible 一律成立
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    const cardRing = () =>
        page.eval(`(() => {
            const n = ${q(".stk__cur")};
            document.getElementById("frame").contentWindow.focus();
            n.blur();
            n.focus({ focusVisible: true });
            const s = getComputedStyle(n);
            return [n.matches(":focus-visible"), s.outlineStyle, parseFloat(s.outlineOffset) < 0];
        })()`);
    const press = (type, key) =>
        page.eval(
            `(${FD}.body.dispatchEvent(new (document.getElementById("frame").contentWindow).${type}("${key}", { bubbles: true, key: "Shift" })), true)`,
        );
    await press("PointerEvent", "pointerdown");
    run.eq((await cardRing()).slice(0, 2), [true, "none"], "用鼠标翻页：整张卡不画焦点框");
    await press("KeyboardEvent", "keydown");
    run.eq(await cardRing(), [true, "solid", true], "用键盘时：整张卡画焦点框，画在里面");
    await press("PointerEvent", "pointerdown");
    run.eq((await cardRing()).slice(0, 2), [true, "none"], "又用鼠标：焦点框收起");
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    const names = await page.eval(`[...${FD}.querySelectorAll(".step")].map((b) => b.dataset.step)`);
    run.eq(
        names,
        ["connect", "direction", "gain", "quiet", "room", "position", "report", "phrase"],
        "步骤条：6 步加报告与录音，指向（可选）在连接后面",
    );
    run.eq(
        await page.eval(`${q(".step[data-step='connect']")}.getAttribute("aria-current")`),
        "step",
        "当前步有 aria-current",
    );
    run.eq(await stepWeightProblems(), [], "步骤条字重不低于 --fw-ui，“可选”角标跟所在步骤一样重");
    await goStep("phrase");
    run.eq(await exists('[data-part="phrase-page"]'), true, "点步骤条“录音”进参考句页");
    run.eq(
        await page.eval(`${q(".step[data-step='phrase']")}.getAttribute("aria-current")`),
        "step",
        "录音页标为当前页",
    );
    await goStep("connect");
    await click('.stk__peek[data-pos="down"]');
    await page.waitFor(`${q(".stk")}?.dataset.step === "direction"`, { label: "点下面露出的卡翻到指向（可选）" });
    run.eq(await exists('[data-part="intro"]'), true, "第一次进指向：先是说明这一步可选的提示卡");
    run.eq(await page.eval(`${q(".stk__peek[data-pos='up']")}?.dataset.step`), "connect", "上面露出上一步");
    run.eq(await page.eval(`${q(".stk__peek[data-pos='down']")}?.dataset.step`), "gain", "指向的下面露出增益");
    await page.eval(
        `${FD}.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }))`,
    );
    await page.waitFor(`${q(".stk")}?.dataset.step === "gain"`, { label: "PageDown 从指向翻到增益" });
    await page.eval(
        `${FD}.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }))`,
    );
    await page.waitFor(`${q(".stk")}?.dataset.step === "quiet"`, { label: "PageDown 翻到安静" });
    await page.eval(
        `${FD}.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }))`,
    );
    await page.waitFor(`${q(".stk")}?.dataset.step === "gain"`, { label: "PageUp 回到增益" });
    await page.eval(`${q("#main")}.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true }))`);
    await page.waitFor(`${q(".stk")}?.dataset.step === "quiet"`, { label: "滚轮向下翻一页" });
    await sleep(500);
    await page.eval(`${q("#main")}.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }))`);
    await page.waitFor(`${q(".stk")}?.dataset.step === "gain"`, { label: "滚轮向上翻一页" });
    await goStep("connect");
    await call(`mutate((s) => { s.micType = "headset"; })`);
    await page.waitFor(`!${q(".step[data-step='direction']")}`, { label: "耳机麦：步骤条没有方向步" });
    await call(`mutate((s) => { s.micType = "unknown"; })`);
    await page.waitFor(`!!${q(".step[data-step='direction']")}`, { label: "换回别的话筒，方向步回来" });

    // 几乎没有声音（红色诊断）：和全零一样，别的步骤的开始也锁着
    await call(`mutate((s) => { s.connect.signalState = "near-silence"; })`);
    await goStep("gain");
    run.eq(
        [await page.eval(`${q('[data-part="cta"]')}.disabled`), await text("#pp-why")],
        [true, FLOW_STRINGS.zh["flow.pp.blocked"]],
        "几乎没有声音：准备页的开始不可用，写着原因",
    );
    await goStep("connect");

    // 信号偏低（琥珀诊断，不挡按钮）：不会自动开连接步，去增益页可以直接点“开始”
    await call(`mutate((s) => { s.connect.signalState = "very-low-noise"; })`);
    await goStep("gain");
    await sleep(200);
    run.eq(await page.eval(`${M}.sim.runningStep()`), null, "离开连接页不自动开连接步");
    run.eq(await stackStep(), "gain", "停在增益页");
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), false, "信号偏低：准备页的开始可点");
    await checkPlainStart(false, "准备页的开始按钮");
    run.eq(await exists("#pp-why"), false, "信号偏低：准备页不写不能开始的原因");
    await click('[data-part="cta"]');
    await page.waitFor(`${M}.sim.runningStep() === "gain"`, { label: "准备页直接开始增益" });
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "1"`, { label: "增益进入远距离模式" });
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消增益" });
    await goStep("connect");
    // 有指向步时，连接页的按钮是“下一步：指向（可选）”：翻到指向（上面看过提示卡了，直接是准备页），不开始任何测试
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), false, "信号偏低：下一步可点");
    run.eq(await text('[data-part="cta"]'), "下一步：指向（可选）", "连接页的按钮写下一步：指向（可选）");
    await click('[data-part="cta"]');
    await page.waitFor(`${q(".stk")}?.dataset.step === "direction"`, { label: "连接页的按钮翻到指向" });
    run.eq(await page.eval(`${M}.sim.runningStep()`), null, "只是翻页，不自动启动测试");
    run.eq(
        await text(".pn__viz .pn__sub"),
        "这一步是可选步骤；请适当控制音量以减少测试误差。",
        "指向的准备页说明可选、声音大小会影响",
    );
    // 耳机麦没有指向步：连接页的按钮直接开始增益
    await call(`mutate((s) => { s.micType = "headset"; })`);
    await goStep("connect");
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), false, "信号偏低：开始增益测试可点");
    run.eq(await text('[data-part="cta"]'), "开始增益测试", "耳机麦：连接页的按钮是开始增益测试");
    await click('[data-part="cta"]');
    await page.waitFor(`${M}.sim.runningStep() === "gain"`, { label: "耳机麦直接开始增益" });
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "1"`, { label: "增益进入远距离模式" });
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消增益" });
    await call(`mutate((s) => { s.micType = "unknown"; s.connect.signalState = "ok"; })`);

    // ---- ③ 测试中：远距离模式 ----
    await goStep("gain");
    await click('[data-part="cta"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "1"`, { label: "开始测试后进入远距离模式" });
    run.check(
        (await page.eval(`${M}.calls.map((c) => c.name + ":" + JSON.stringify(c.args))`)).includes(
            'startStep:["gain"]',
        ),
        "开始按钮走桥 startStep(gain)",
    );
    run.eq(await page.eval(`getComputedStyle(${q("#hdr")}).visibility`), "hidden", "远距离模式下外壳本体不可见");
    run.eq(await page.eval(`${q(".rm")}.dataset.rtone`), "violet", "进行中是紫色");
    run.eq(
        [await text('[data-part="words"]'), await text('[data-part="keep"]'), await text('[data-part="sub"]')],
        ["哇哈哈哈哈哈哈哈", "也可以唱或者读你自己的内容", "用录音时最大的力度发声，随后等待结果。"],
        "增益大字页：大字例子、下面一行小字、再下面是原来的说明",
    );
    run.check((await fontPx(".rm__words")) >= 64, "增益的例子和方向的“一 二 三 四 五”同一套大字，字号 ≥ 64 px");
    await checkLegibility(run, page, FD, "远距离模式（增益）");
    // 均方根很低（−45）、真峰值很高（−9）：全宽条的液面按峰值画（刻度 −60..0 上约 85%），不跟均方根（约 25%）
    await call(`emitMeters({ levelDbfsL: -45, peakDbfsL: -9 })`);
    await page.waitFor(`parseFloat(${q(".rm__liq")}.style.getPropertyValue("--lv")) > 80`, {
        label: "全宽电平表的液面跟真峰值走",
    });
    run.check((await fontPx(".rm__cmd")) >= 48, "指令字号 ≥ 48 px（1.5 米可读）");
    run.eq(await page.eval(`!!${q(".rm__zone")}`), true, "增益测试时电平表上有目标区间");
    run.eq(await text(".rm__num"), "8", "倒计时是总时长（来自快照）");
    await call(`sim.advance(3)`);
    await page.waitFor(`${q(".rm__num")}?.textContent === "5"`, { label: "倒计时随进度减少" });

    await page.eval(`(() => { window.__cmd = ${q(".rm__cmd")}; return true; })()`);
    await call(`sim.advance(1)`);
    await page.waitFor(`${q(".rm__num")}?.textContent === "4"`, { label: "倒计时继续减少" });
    run.eq(await page.eval(`window.__cmd === ${q(".rm__cmd")}`), true, "只改文字不重建节点（aria-live 不重复念）");

    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消后离开远距离模式" });
    run.check((await page.eval(`${M}.calls.map((c) => c.name)`)).includes("cancelStep"), "取消走桥 cancelStep");
    run.eq(await exists('[data-part="prep"]'), true, "取消后回到准备页");

    // 底噪、房混、距离要先有合适的增益，否则先看到的是警告页（见 smoke-gain-gate-page）：增益做完再往后走
    await call(`sim.complete(["gain"])`);

    // 房间步：拍手槽位随模拟推进，判定来自快照；字号 ≥ 64 的“念的字”在位置步
    await goStep("room");
    await click('[data-part="cta"]');
    await page.waitFor(`${q(".rm")}?.dataset.step === "room"`, { label: "房间步进入远距离模式" });
    await call(`sim.advance(8)`);
    await page.waitFor(`${FD}.querySelectorAll(".rm__slots .slot").length === 8`, {
        label: "房间步有 8 个槽位（总数来自快照）",
    });
    run.eq(
        await page.eval(`[...${FD}.querySelectorAll(".rm__slots .slot")].map((s) => s.dataset.s)`),
        ["valid", "soft", "valid", "noisy", "wait", "wait", "wait", "wait"],
        "每一下拍手有自己的判定",
    );
    run.eq(
        [await text(".rm__num"), await text(".rm__unit"), await exists('[data-part="need"]')],
        ["2 / 4", "有效", false],
        "房间步的大字是有效几下 / 凑够几下自动结束，不倒数秒",
    );
    await call(`sim.advance(2)`);
    await page.waitFor(`${q('[data-part="end"]')}?.getAttribute("aria-disabled") === "false"`, {
        label: "第 3 下有效：“结束”可以按",
    });
    run.eq(
        [await text('[data-part="cmd"]'), await text('[data-part="sub"]'), await text(".rm__num")],
        ["采集到足够的素材后会自动结束", "我们已经有了需要的素材，点击“结束”提前退出。", "3 / 4"],
        "第 3 下有效：主句说采集够了会自动结束，下面说已经有了需要的素材、可以点“结束”提前退出，不说“够了”",
    );
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消房间步" });

    // 手动分段：准备页的“开始”直接开始第一段（轻拍）；轻拍一直听、每一下都有反馈，凑够三下有效自己进字表
    const slots = () => page.eval(`[...${FD}.querySelectorAll(".rm__slots .slot")].map((s) => s.dataset.s)`);
    await goStep("position");
    await click('[data-part="cta"]');
    await page.waitFor(`${q(".rm")}?.dataset.step === "position"`, { label: "位置步进入远距离模式" });
    run.eq(await exists('[data-part="start"]'), false, "第一段随准备页的“开始”直接开始，不用再点");
    run.eq(await page.eval(`${q('[data-part="end"]')}?.getAttribute("aria-disabled")`), "true", "收够之前“结束”不可用");
    run.eq(await focused(), "end", "焦点在“结束”上（键盘可操作）");
    run.eq(await slots(), ["wait", "wait", "wait"], "轻拍先画出要凑的三下");
    run.eq(
        [await text(".rm__num"), await text(".rm__unit")],
        ["0 / 3", "有效"],
        "轻拍的大字是有效 0 / 3，不倒数这一部分的上限",
    );
    run.eq(await page.eval(`${FD}.querySelectorAll(".rm__dot").length`), 0, "手动分段时轻拍是一段，不画遍数的点");
    run.check((await fontPx('[data-part="end"]')) >= 36, "“结束”的字号 ≥ 36 px（1.5 米外看得清）");
    await click('[data-part="end"]');
    await sleep(200);
    run.eq(await phaseCalls(), [], "不可用时点“结束”不走桥");
    await call(`sim.advance(2)`);
    await page.waitFor(`${FD}.querySelectorAll(".rm__slots .slot").length === 4`, { label: "听到第一下" });
    run.eq(await slots(), ["clip", "wait", "wait", "wait"], "削波的一下当场写“拍轻一点”，不算数");
    run.check((await text(".rm__slots")).includes("拍轻一点"), "槽位上写“拍轻一点”");
    await call(`sim.advance(6)`);
    await page.waitFor(`${q('[data-part="end"]')}?.getAttribute("aria-disabled") === "false"`, {
        label: "收够两下有效“结束”可用",
    });
    run.eq(await slots(), ["clip", "valid", "miss", "valid", "wait"], "有效、没量出各有判定");
    run.eq(
        [await text('[data-part="cmd"]'), await text('[data-part="sub"]'), await text(".rm__num")],
        ["测量完成后会自动继续", "我们已经有了需要的素材，点击“结束”提前退出。", "2 / 3"],
        "收够两下：测量完成后会自动继续，也可以现在点“结束”提前退出，不说“够了”",
    );
    await call(`sim.advance(2)`);
    await page.waitFor(`${q(".rm")}?.dataset.struct === "position:plosive:wait"`, {
        label: "凑够三下有效自己进爆破音字表",
    });
    run.eq(await phaseCalls(), [], "凑够了自己往下走，不用点“结束”");
    run.eq(await focused(), "start", "焦点移到“开始”");
    run.eq(await exists(".rm__num"), false, "待开始时不倒数");
    run.eq(await exists('[data-part="end"]'), false, "待开始时没有“结束”");
    run.check((await fontPx(".rm__words")) >= 64, "待开始时先给出念的字，字号 ≥ 64 px（1.5 米可读）");
    run.check((await fontPx('[data-part="start"]')) >= 36, "“开始”的字号 ≥ 36 px");
    await call(`sim.advance(30)`);
    await sleep(200);
    run.eq(await exists('[data-part="start"]'), true, "等多久都还在等：待开始没有超时，也不推进");
    await pressEnter();
    await page.waitFor(`${q(".rm")}?.dataset.struct === "position:plosive"`, { label: "按 Enter 开始字表" });
    run.eq(await phaseCalls(), ["startPhase"], "开始走桥 startPhase");
    run.eq(await text(".rm__num"), "20", "字表两遍合成一段：倒计时是这一段的上限");
    run.eq(await focused(), "end", "开始后焦点在“结束”上");
    run.check((await text('[data-part="need"]')).includes("6"), "字表写明还差几个字");
    // 字表可以提前结束：念够 6 个字就能结束，不用等满 20 秒；字表不会自己结束，所以写“够了”
    await call(`sim.advance(7)`);
    await page.waitFor(`${q('[data-part="end"]')}?.getAttribute("aria-disabled") === "false"`, {
        label: "字表念够就能提前结束",
    });
    run.check((await text('[data-part="need"]')).includes("已采集到足够的素材"), "收够之后写已采集到足够的素材");
    run.eq(await focused(), "end", "只改属性不重建：焦点还在“结束”上");
    await pressEnter();
    await page.waitFor(`${q(".rm")}?.dataset.struct === "position:sibilant:wait"`, { label: "提前结束后到齿音字表" });
    run.eq(await phaseCalls(), ["startPhase", "endPhase"], "按 Enter 结束走桥 endPhase");
    run.eq(await focused(), "start", "焦点移到“开始”");
    // 到上限照样自动结束：齿音字表不按“结束”，念满 20 秒自己结束
    await click('[data-part="start"]');
    await page.waitFor(`${q(".rm")}?.dataset.struct === "position:sibilant"`, { label: "开始齿音字表" });
    await call(`sim.advance(20)`);
    await page.waitFor(`${q(".rm")}?.dataset.struct === "position:natural:wait"`, { label: "到上限自动结束" });
    await passageFits("zh");
    // 重来：退回待开始，不倒数，提示留到再点“开始”
    await call(`mutate((s) => { s.live.notice = "too-quiet"; s.live.noticeSec = 0; })`);
    await page.waitFor(`${q(".rm")}?.dataset.rtone === "red"`, { label: "声音太轻：整窗换成红色重来" });
    run.eq(await exists('[data-part="start"]'), true, "重来时有“开始”");
    run.eq(await exists(".rm__num"), false, "手动分段的重来不倒数");
    run.check(!(await text(".rm")).includes("秒后自动"), "不写“几秒后自动重新开始”");
    await click('[data-part="start"]');
    await page.waitFor(`${q(".rm")}?.dataset.rtone === "violet"`, { label: "再点开始，提示清掉" });
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消位置步" });

    // 轻拍到上限有效的不够：退回待开始，请用户再拍一组，等“开始”
    await call(`sim.setTaps(["valid"])`);
    await click('[data-part="cta"]');
    await page.waitFor(`${q(".rm")}?.dataset.step === "position"`, { label: "再开始位置步" });
    await call(`sim.advance(20)`);
    await page.waitFor(`${q(".rm")}?.dataset.struct === "notice:redo:wait"`, { label: "轻拍到上限不够：重拍" });
    await checkRemoteTone("red", "等重做的红屏：深字，开始不呼吸");
    run.check((await text(".rm__cmd")).includes("重新测量"), "请用户重新测量");
    run.check((await text(".rm")).includes("时间到了"), "说明是时间到了、有效的不够");
    run.eq(await exists('[data-part="start"]'), true, "重拍等用户点“开始”");
    await click('[data-part="start"]');
    await page.waitFor(`${q(".rm")}?.dataset.struct === "position:soft-clap"`, { label: "重新开始轻拍" });
    await call(`sim.setTaps(["clipped", "valid", "unmeasured", "valid", "valid"])`);
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消位置步" });

    // 方向：四个方向各自开始、结束；第一个方向也等“开始”（点完准备页的“开始”要先坐好、摆好话筒）
    await goStep("direction");
    await click('[data-part="cta"]');
    await page.waitFor(`${q(".rm")}?.dataset.step === "direction"`, { label: "方向步进入远距离模式" });
    const struct = (v, label) => page.waitFor(`${q(".rm")}?.dataset.struct === "${v}"`, { label });
    const fits = () =>
        page.eval(
            `(() => { const rm = ${q(".rm")}; return [rm.scrollWidth <= rm.clientWidth + 1, rm.scrollHeight <= rm.clientHeight + 1]; })()`,
        );
    // 点开始、念够、点结束
    const sayOne = async (running, label) => {
        await click('[data-part="start"]');
        await struct(running, `${label} 开始`);
        // 正在录时不写不用担心倒计时：底栏左边要写还差几秒，中间只有确认那一对的说明
        run.eq(
            [(await text(".rm")).includes("不用担心倒计时"), await text('[data-part="sub"]')],
            [false, running.startsWith("direction:confirm") ? "疑似话筒指向摆放错误，二次确认中。" : null],
            `${label}：录音时没有不用担心倒计时，中间栏只在确认时有说明`,
        );
        await call(`sim.advance(2.5)`);
        await page.waitFor(`${q('[data-part="end"]')}?.getAttribute("aria-disabled") === "false"`, {
            label: `${label} 收够`,
        });
        await click('[data-part="end"]');
    };
    for (let d = 1; d <= 4; d++) {
        await struct("direction:direction:wait", `方向 ${d} 等用户开始`);
        run.check((await text(".rm__aux")).includes(String(d)), `方向 ${d}：待开始时就写明是第几个方向`);
        const cmd = await text('[data-part="cmd"]');
        run.check(
            !/°/.test(cmd) && cmd.includes(d === 1 ? "正面" : "四分之一圈"),
            `方向 ${d}：按哪一面朝你说、每次再转四分之一圈，不写累计角度`,
        );
        const keep = await text('[data-part="keep"]');
        run.check(
            keep.includes("音量") && keep.includes(d === 1 ? "记住" : "一致性"),
            `方向 ${d}：提醒离嘴的距离和说话的音量保持一样`,
        );
        run.eq(await exists('[data-part="back"]'), d > 1, `方向 ${d}：${d > 1 ? "有" : "没有"}“回到上一个”`);
        run.eq(
            await text('[data-part="need"]'),
            "不用担心倒计时，按正常的速度读，读不完也没关系。",
            `方向 ${d}：待开始时底栏写不用担心倒计时、读不完也没关系`,
        );
        if (d === 2) {
            const waiting = await checkRemoteTone("violet", "方向步等开始：深字，开始不呼吸");
            const go = await page.eval(`(() => {
                const s = getComputedStyle(${q(".rm__go")});
                const probe = ${FD}.createElement("i");
                probe.style.backgroundColor = "var(--txt-1)";
                ${q("#shell")}.append(probe);
                const ink = getComputedStyle(probe).backgroundColor;
                probe.remove();
                return [s.backgroundImage, s.backgroundColor === ink, s.borderColor === ink];
            })()`);
            run.eq(go, ["none", true, true], "方向步等开始：“开始”是深色实心按钮，没有渐变");
            run.eq(await fits(), [true, true], "方向 2 待开始（提醒与回到上一个都在）：整窗不溢出");
            // 录到一半回到上一个：正在录的和上一个方向都丢掉，回到第一个方向等“开始”
            await click('[data-part="start"]');
            await struct("direction:direction", "方向 2 开始");
            run.eq(
                await checkRemoteTone("violet", "同一方向开始录音：深字"),
                waiting,
                "等开始和正在录是同一块浅底，等开始时不压暗",
            );
            run.eq(await exists('[data-part="back"]'), true, "录音中也有“回到上一个”");
            await call(`sim.advance(1)`);
            await click('[data-part="back"]');
            await struct("direction:direction:back:wait", "回到第一个方向等开始");
            const back = await text('[data-part="cmd"]');
            run.check(
                back.includes("重测上一项") && back.includes("正面朝向你") && !back.includes("转"),
                "重测上一项：只说哪一面朝向你，不说怎么转",
            );
            run.check((await text(".rm__aux")).includes("1"), "回到第 1 个方向");
            await sayOne("direction:direction:back", "重念方向 1");
            await struct("direction:direction:wait", "重念之后回到方向 2");
        }
        await sayOne("direction:direction", `方向 ${d}`);
    }
    // 第 4 个方向念完先停住：主按钮“完成”，旁边“重测最后一个”
    await struct("direction:direction:held", "四个方向之后先停住");
    run.check((await text('[data-part="cmd"]')).includes("四个方向都朗读完了"), "停住页：四个方向都朗读完了");
    run.eq(
        [
            await exists('[data-part="finish"]'),
            await exists('[data-part="redo"]'),
            await exists('[data-part="back"]'),
            await exists('[data-part="start"]'),
        ],
        [true, true, false, false],
        "停住页：只有完成与重测最后一个",
    );
    run.eq(await fits(), [true, true], "停住页：整窗不溢出");
    await click('[data-part="redo"]');
    await struct("direction:direction:redo:wait", "重测最后一个：回到第 4 个方向等开始");
    const redo = await text('[data-part="cmd"]');
    run.check(redo.includes("重测最后一项") && redo.includes("另一侧朝向你"), "重测最后一项：说哪一面朝向你");
    await sayOne("direction:direction:redo", "重测方向 4");
    await struct("direction:direction:held", "重测之后再停住");
    await click('[data-part="finish"]');
    await struct("direction:confirm:wait", "完成之后是确认");
    run.check((await text('[data-part="keep"]')).includes("一致性"), "确认的那一对也提醒距离和音量");
    const cf1 = await text('[data-part="cmd"]');
    run.check(
        cf1.includes("第 1 遍") && cf1.includes("正面朝向你") && cf1.includes("朗读\u00a03\u00a0秒"),
        "确认第 1 遍：写明第几遍、哪一面朝你，数和单位不拆开",
    );
    run.eq(
        (await text(".rm")).includes("不用担心倒计时"),
        false,
        "确认那一对的等开始屏不写不用担心倒计时（它不是读五个字）",
    );
    run.eq(await exists('[data-part="back"]'), false, "确认的第 1 遍不回到四个方向");
    await sayOne("direction:confirm", "确认第 1 遍");
    await struct("direction:confirm:wait", "确认第 2 遍等开始");
    const cf2 = await text('[data-part="cmd"]');
    run.check(cf2.includes("第 2 遍") && cf2.includes("转到"), "确认第 2 遍：写明第几遍，要转过去");
    run.eq(await exists('[data-part="back"]'), true, "确认第 2 遍可以回到第 1 遍");
    run.eq(await fits(), [true, true], "确认第 2 遍待开始：整窗不溢出");
    await click('[data-part="back"]');
    await struct("direction:confirm:back:wait", "回到确认的第 1 遍");
    run.check((await text('[data-part="cmd"]')).includes("正面朝向你"), "回到确认的第 1 遍：让正面朝向你");
    await sayOne("direction:confirm:back", "重念确认第 1 遍");
    await struct("direction:confirm:wait", "又到确认第 2 遍");
    await sayOne("direction:confirm", "确认第 2 遍");
    await struct("direction:confirm:held", "确认两遍念完先停住");
    run.check((await text('[data-part="cmd"]')).includes("测量结束"), "确认停住：测量结束");
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消方向步" });

    // ---- ④ 成功屏与结果页 ----
    // 增益回到没测过，从准备页走一遍
    await call(
        `mutate((s) => { delete s.results.gain; Object.assign(s.steps.gain, { status: "idle", progressSec: 0, runs: 0, doneAtMs: 0 }); })`,
    );
    await goStep("gain");
    await click('[data-part="cta"]');
    await page.waitFor(`${q(".rm")}?.dataset.step === "gain"`, { label: "重新开始增益" });
    await call(`sim.advance(8)`);
    await page.waitFor(`${q(".rm")}?.dataset.rtone === "green"`, { label: "完成后先显示绿色成功屏" });
    await checkRemoteTone("green", "成功绿屏：深字");
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, {
        label: "成功屏之后回到主界面",
        timeout: 5000,
    });
    run.eq(await stackStep(), "gain", "完成后落在这一步的结果页");
    run.eq(await exists('[data-part="result"]'), true, "显示结果页");
    run.eq(await text(".rc__word"), "良好", "档位词来自快照里的档位（good → 良好）");
    run.check((await text(".rc__num b")).includes("8.4"), "读数来自快照");
    run.eq(await page.eval(`${FD}.querySelectorAll(".bands__seg").length`), 6, "增益区间条：6 段");
    await checkLegibility(run, page, FD, "增益结果页");
    run.check(
        (await text(".pn__lead")).includes("−12") || (await text(".pn__lead")).includes("-12"),
        "说明里的目标区间数字来自 bands",
    );
    run.eq(
        await page.eval(
            `${FD}.querySelector(".stk").textContent.includes("null") || ${FD}.querySelector(".stk").textContent.includes("{")`,
        ),
        false,
        "没有 null 或占位符残留",
    );
    // 过期：改了增益，结果卡变灰
    await call(`reportChange("gain")`);
    await page.waitFor(`${q(".rc")}?.dataset.st === "stale"`, { label: "改了增益后结果卡变成过期" });

    // 全部做完，逐页看结果
    await call(`sim.complete(["gain", "quiet", "room", "position", "direction"])`);
    await goStep("quiet");
    run.eq(await page.eval(`${FD}.querySelectorAll(".rc").length`), 2, "安静：两张结果卡");
    await checkLegibility(run, page, FD, "安静结果页");
    const noiseNums = await text('[data-card="noise"] .rc__nums');
    const noiseWord = await text('[data-card="noise"] .rc__word');
    // 卡底部的可信度：增益合适写“可信”（绿），增益偏低写“存疑”加原因（灰）；卡顶照常写结论
    const noiseConf = async () => [
        await text('[data-card="noise"] .rc__conf'),
        await page.eval(`${q('[data-card="noise"] .rc__conf .sc-dot')}.dataset.tone`),
    ];
    run.eq(await noiseConf(), ["可信", "green"], "增益合适：底噪卡底部写可信、绿色");
    await call(`mutate((s) => { s.results.gain.band = "quiet"; })`);
    const warning = '[data-part="gain-doubt"]';
    await page.waitFor(`!!${q(warning)}`, { label: "增益偏低显示警告" });
    run.check(
        await exists(
            `${warning}.sc-banner.sc-banner--red[data-tone="red"][role="note"][aria-label="警告"] svg.sc-banner__icon`,
        ),
        "带图标和读屏名称的静态红色警告卡",
    );
    run.eq(
        [await text('[data-card="noise"][data-tone="gray"] .rc__word'), await text('[data-card="noise"] .rc__nums')],
        [noiseWord, noiseNums],
        "底噪卡变灰，结论词和读数不变",
    );
    run.eq(await noiseConf(), ["存疑：增益偏低", "gray"], "增益偏低：底噪卡底部写存疑和原因、灰色");
    run.check((await text(".res .pn__cta")).includes("重测增益和底噪"), "警告配有重测增益和底噪按钮");
    await call(`mutate((s) => { s.results.gain.band = "good"; })`);
    await page.waitFor(`!${q(warning)}`, { label: "增益正常后没有警告" });
    run.eq(await noiseConf(), ["可信", "green"], "增益调好以后：底噪卡底部回到可信、绿色");
    await goStep("room");
    await checkLegibility(run, page, FD, "房间结果页");
    // 房间步要再测：结果页里是拍手槽位的小图（.slots-mini），槽位下的字也是浅玻璃上的小字。看完换回原样
    await call(
        `mutate((s) => { s.results.reverb.reliability = "retest"; s.live.claps = ["valid", "too-soft", "valid", "noisy"]; })`,
    );
    await page.waitFor(`${FD}.querySelectorAll(".slots-mini .slot").length === 4`, {
        label: "房间要再测：结果页出现拍手槽位",
    });
    await checkLegibility(run, page, FD, "房间结果页（要再测）");
    await call(`mutate((s) => { s.results.reverb.reliability = "trusted"; s.live.claps = []; })`);
    await page.waitFor(`!${q(".slots-mini")}`, { label: "房间结果换回可信" });
    await goStep("position");
    run.eq(await page.eval(`${FD}.querySelectorAll(".rc").length`), 4, "位置：四张结果卡");
    await checkLegibility(run, page, FD, "位置结果页");
    await goStep("direction");
    run.eq(await page.eval(`${FD}.querySelectorAll(".radar__lb").length`), 4, "方向：雷达四个标签");
    run.eq(await page.eval(`${FD}.querySelectorAll(".rd__pt").length`), 4, "方向：雷达四个点");
    run.eq(await page.eval(`${q(".rd__pt[data-max='1']")} !== null`), true, "方向：最响的点高亮");
    await checkLegibility(run, page, FD, "方向结果页");
    run.eq(await stepWeightProblems(), [], "方向是当前步：步骤条字重不低于 --fw-ui，“进阶”角标跟当前步一样是 600");
    // 重测：显示准备页，开始才走桥
    await click(".pn__cta .sc-btn:not(.sc-btn--cta)");
    await page.waitFor(`!!${q('[data-part="prep"]')}`, { label: "点重测显示准备页" });
    await goStep("report");
    run.eq(await exists(`[data-part="report-page"]`), true, "报告页是整页（没有叠卡的上下露出）");

    // ---- ⑤ 左栏：结果标记与悬停提示 ----
    await goStep("quiet");
    const marks = await page.eval(`${FD}.querySelectorAll(".lt-bd, .lt-mk").length`);
    run.check(marks > 0, "测完后电平管上有结果标记");
    await page.eval(
        `(() => { const b = ${q(".lt-bd")}; b.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })); })()`,
    );
    await page.waitFor(`!${q(".lt-tip")}.hidden`, { label: "悬停标记出现提示" });
    run.check((await text(".lt-tip")).length > 0, "提示里有读数");
    await checkLegibility(run, page, FD, "左栏结果标记");

    // ---- ⑤a 管外的圆点：口水音、喷麦、齿音各自最响一次的峰值 ----
    const dotKeys = () => page.eval(`[...${FD}.querySelectorAll(".lt-mk")].map((e) => e.dataset.k)`);
    run.eq(await dotKeys(), ["mouth", "plosive", "sibilance"], "位置步做完：管外有口水音、喷麦、齿音三个圆点");
    const hoverDot = async (k) => {
        await page.eval(
            `(() => { ${q(`.lt-mk[data-k="${k}"]`)}.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })); })()`,
        );
        await page.waitFor(`!${q(".lt-tip")}.hidden && ${q(".lt-tip")}.textContent.includes("dBFS")`, {
            label: `悬停 ${k} 圆点出现提示`,
        });
        return text(".lt-tip");
    };
    run.check((await hoverDot("plosive")).includes("最响的喷麦"), "悬停喷麦圆点：写“最响的喷麦”和读数");
    run.check((await hoverDot("sibilance")).includes("最响的齿音"), "悬停齿音圆点：写“最响的齿音”和读数");
    run.check((await hoverDot("mouth")).includes("最响的口水音"), "悬停口水音圆点：仍是“最响的口水音”");
    const meterAria = () => page.eval(`${q('[data-part="meter"]')}.getAttribute("aria-label")`);
    run.check(
        /喷麦 −?\d/.test(await meterAria()) && /齿音 −?\d/.test(await meterAria()),
        "读屏文字的结果标记带上喷麦和齿音",
    );
    // 三个峰值挤在一起：标签按现有的错开逻辑往上排，互不压住
    await call(
        `mutate((s) => { s.results.click.loudestDbfs = -20; s.results.plosive.loudestDbfs = -20.4; s.results.sibilance.loudestDbfs = -20.8; })`,
    );
    await page.waitFor(`${q('.lt-mk__lb[data-k="plosive"]')}?.textContent.includes("20.4")`, {
        label: "改成挨得很近的三个峰值",
    });
    const overlaps = await page.eval(`(() => {
        const r = [...${FD}.querySelectorAll(".lt-mk__lb")].map((e) => e.getBoundingClientRect()).sort((a, b) => a.top - b.top);
        let n = 0;
        for (let i = 1; i < r.length; i++) if (r[i].top < r[i - 1].bottom - 0.5) n++;
        return n;
    })()`);
    run.eq(overlaps, 0, "三个圆点电平很接近：标签互相错开，不压住");
    // 三个都紧挨在目标电平下面：“目标电平”那两行字和下面第一个标签之间，比标签彼此之间空得更开，看得出是两组
    await call(
        `mutate((s) => { s.results.click.loudestDbfs = -15.1; s.results.plosive.loudestDbfs = -15.5; s.results.sibilance.loudestDbfs = -15.1; })`,
    );
    await page.waitFor(`${q('.lt-mk__lb[data-k="plosive"]')}?.textContent.includes("15.5")`, {
        label: "三个峰值都紧挨在目标电平下面",
    });
    const zoneGaps = await page.eval(`(() => {
        const zone = Math.max(...[...${FD}.querySelectorAll(".lt-zonelbl > span")].map((e) => e.getBoundingClientRect().bottom));
        const r = [...${FD}.querySelectorAll(".lt-mk__lb")].map((e) => e.getBoundingClientRect()).sort((a, b) => a.top - b.top);
        return [r[0].top - zone, r[1].top - r[0].bottom, r[2].top - r[1].bottom];
    })()`);
    run.check(
        zoneGaps[0] >= 4 && zoneGaps[0] - zoneGaps[1] >= 3 && zoneGaps[1] > 0 && zoneGaps[2] > 0,
        `目标电平与下面的标签、标签之间都有空隙（${zoneGaps.map((g) => g.toFixed(1)).join("、")} px）`,
    );
    // 离得远、不用错开时，标签和自己的圆点同高（管高的留边曾被扣两次，越靠近满刻度标签越低）
    await call(
        `mutate((s) => { s.results.click.loudestDbfs = -44; s.results.plosive.loudestDbfs = -2; s.results.sibilance.loudestDbfs = -18; })`,
    );
    await page.waitFor(`${q('.lt-mk__lb[data-k="sibilance"]')}?.textContent.includes("18.0")`, {
        label: "改成离得很远的三个峰值",
    });
    const offDot = await page.eval(`["mouth", "sibilance"].map((k) => {
        const mid = (s) => { const r = ${FD}.querySelector(s + '[data-k="' + k + '"]').getBoundingClientRect(); return r.top + r.height / 2; };
        return Math.round(Math.abs(mid(".lt-mk") - mid(".lt-mk__lb")));
    })`);
    run.check(
        offDot.every((d) => d <= 1),
        `标签和圆点同高（差 ${offDot.join("、")} px）`,
    );
    run.check(
        await page.eval(
            `${q('.lt-mk__lb[data-k="plosive"]')}.getBoundingClientRect().bottom <= ${q(".lt-zonelbl > span")}.getBoundingClientRect().top + 0.5`,
        ),
        "比目标区响的喷麦：标签在“目标电平”上面",
    );
    // 圆点落在目标区里：和“目标电平 −12..−6”同高，也不压住那两行字（负号最靠左，最容易被压）
    await call(`mutate((s) => { s.results.plosive.loudestDbfs = -9.6; })`);
    await page.waitFor(`${q('.lt-mk__lb[data-k="plosive"]')}?.textContent.includes("9.6")`, {
        label: "喷麦峰值落在目标区里",
    });
    const onTarget = await page.eval(`(() => {
        const dot = ${q('.lt-mk[data-k="plosive"]')}.getBoundingClientRect();
        const label = ${q(".lt-zonelbl > span")}.getBoundingClientRect();
        return { sameHeight: dot.bottom > label.top && dot.top < label.bottom, gap: label.left - dot.right };
    })()`);
    run.check(onTarget.sameHeight, "喷麦圆点和目标电平的字同高（不同高就测不到压字）");
    run.check(onTarget.gap >= 1, `圆点不压住目标电平的字，间距 ${onTarget.gap.toFixed(1)}px`);
    // 过期：三个圆点都是位置步那一次的绝对电平。调增益前都不过期；报告页“我调了增益”走桥之后三个都变虚线灰，
    // 悬停与读屏都写“已过期”，喷麦、口水音的卡片不跟着过期；重测位置步后恢复
    const dotStates = () =>
        page.eval(`[...${FD}.querySelectorAll(".lt-mk")].map((e) => e.dataset.k + ":" + e.dataset.st)`);
    const cardStates = () =>
        page.eval(`["dr", "plosive", "mouth", "sib"].map((k) => {
            const c = ${FD}.querySelector('.rc[data-card="' + k + '"]');
            return k + ":" + c?.dataset.st + ":" + c?.dataset.tone;
        })`);
    run.eq(await dotStates(), ["mouth:fresh", "plosive:fresh", "sibilance:fresh"], "调增益前：三个圆点都不过期");
    run.check(!(await meterAria()).includes("已过期"), "调增益前：读屏文字里没有“已过期”");
    await goStep("position");
    const cardsBefore = await cardStates();
    await call(`reportChange("gain")`);
    await page.waitFor(`${q('.lt-mk[data-k="plosive"]')}?.dataset.st === "stale"`, { label: "调过增益：喷麦圆点过期" });
    run.eq(
        await dotStates(),
        ["mouth:stale", "plosive:stale", "sibilance:stale"],
        "调过增益：口水音、喷麦、齿音三个圆点都过期",
    );
    run.eq(
        await page.eval(`[...${FD}.querySelectorAll(".lt-mk, .lt-mk__lb")].every((e) => e.dataset.tone === "gray")`),
        true,
        "调过增益：三个圆点和标签都画成灰色（和齿音过期的样子一样）",
    );
    run.check((await hoverDot("plosive")).includes("已过期"), "调过增益：悬停喷麦圆点写“已过期”");
    run.check((await hoverDot("mouth")).includes("已过期"), "调过增益：悬停口水音圆点写“已过期”");
    run.check(
        /口水音 −?[\d.]+ 已过期/.test(await meterAria()) && /喷麦 −?[\d.]+ 已过期/.test(await meterAria()),
        "调过增益：读屏文字里口水音、喷麦也带“已过期”",
    );
    const cardsAfter = await cardStates();
    run.check(
        cardsBefore[3].startsWith("sib:fresh:") && cardsAfter[3].startsWith("sib:stale:"),
        "调过增益：齿音卡片过期",
    );
    run.eq(cardsAfter.slice(1, 3), cardsBefore.slice(1, 3), "调过增益：喷麦、口水音的卡片不过期，颜色（档位）不变");
    run.eq(
        [cardsAfter[0], await text('.rc[data-card="dr"] .rc__word'), await text('.rc[data-card="dr"] .rc__conf')],
        ["dr:fresh:gray", "优秀", "存疑：增益需要重测"],
        "调过增益：直混比的卡片不过期，照常写结论；增益还没重测，卡变灰，卡底写存疑和原因",
    );
    run.check(
        cardsBefore.slice(0, 3).every((c) => /^\w+:fresh:/.test(c)),
        "前提：调增益前这三张卡片都在、都不过期",
    );
    await call(`sim.complete(["position"])`);
    await page.waitFor(`${q('.lt-mk[data-k="plosive"]')}?.dataset.st === "fresh"`, { label: "重测位置步" });
    run.eq(
        await dotStates(),
        ["mouth:fresh", "plosive:fresh", "sibilance:fresh"],
        "调增益后重测位置步：三个圆点恢复不过期",
    );
    // 只改齿音区段的 stale（位置步仍是 done）：三个圆点照样一起过期
    await call(`mutate((s) => { s.results.sibilance.stale = true; })`);
    await page.waitFor(`${q('.lt-mk[data-k="sibilance"]')}?.dataset.st === "stale"`, { label: "齿音过期" });
    run.eq(await dotStates(), ["mouth:stale", "plosive:stale", "sibilance:stale"], "齿音区段过期：三个圆点都过期");
    // 0 次（原生留的 0 不是测量值）与旧工程读回的 null：不画
    await call(`mutate((s) => { s.results.plosive.events = 0; s.results.plosive.loudestDbfs = 0; })`);
    await page.waitFor(`!${q('.lt-mk[data-k="plosive"]')}`, { label: "喷麦 0 次：圆点消失" });
    await call(`mutate((s) => { s.results.sibilance.loudestDbfs = null; })`);
    await page.waitFor(`!${q('.lt-mk[data-k="sibilance"]')}`, { label: "齿音没有最响一次：圆点消失" });
    run.eq(await dotKeys(), ["mouth"], "喷麦 0 次、齿音读回为 null：只剩口水音");
    await call(
        `mutate((s) => { s.results.plosive.events = 6; s.results.plosive.loudestDbfs = -9.6; s.results.sibilance.loudestDbfs = -24.8; s.results.sibilance.stale = false; s.results.click.loudestDbfs = -32.4; })`,
    );
    await page.waitFor(`${FD}.querySelectorAll(".lt-mk").length === 3`, { label: "换回原样" });

    // ---- ⑤b 自动推进：各段首尾相接，没有“开始”“结束”（宿主测试的探针就是这样） ----
    await loadPage("?phases=auto");
    await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
    await call(`sim.complete(["gain"])`);
    await goStep("position");
    await click('[data-part="cta"]');
    await page.waitFor(`${q(".rm")}?.dataset.step === "position"`, { label: "自动推进：位置步进入远距离模式" });
    run.eq(
        (await exists('[data-part="end"]')) || (await exists('[data-part="start"]')),
        false,
        "自动推进：没有开始、结束",
    );
    run.eq(await page.eval(`${FD}.querySelectorAll(".rm__dot").length`), 3, "自动推进：轻拍三个点，个数来自快照");
    await call(`sim.advance(8)`);
    await page.waitFor(`${q(".rm")}?.dataset.struct === "position:plosive"`, { label: "自动推进：轻拍完接着念字表" });
    run.eq(await exists('[data-part="start"]'), false, "自动推进：段与段之间不等开始");
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "自动推进：取消" });

    // 等开始屏底栏左边的“不用担心倒计时”在三种语言下最长（法语折两行）：不能溢出、不压步骤名；
    // 开始以后（以及自动推进的方向录音）不写它，底栏左边换回还差几秒。
    for (const lang of ["zh", "en", "fr"]) {
        const relax = FLOW_STRINGS[lang]["flow.rm.dir.relax"];
        for (const auto of [false, true]) {
            await loadPage(`?lang=${lang}${auto ? "&phases=auto" : ""}`);
            await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
            await goDirPrep();
            await click('[data-part="cta"]');
            for (let d = 1; d <= 4; d++) {
                const label = `${lang} ${auto ? "自动" : "手动"}方向 ${d}`;
                if (!auto) {
                    await struct("direction:direction:wait", label);
                    await page.eval(`${FD}.fonts.ready.then(() => 1)`);
                    run.eq(await text('[data-part="need"]'), relax, `${label} 等开始：底栏左边写不用担心倒计时`);
                    run.eq(
                        await pageLayoutProblems(page, FD, winBox),
                        [],
                        `${label} 等开始：不用担心倒计时不溢出、不压步骤名`,
                    );
                    await click('[data-part="start"]');
                }
                await struct("direction:direction", label);
                await page.waitFor(`${q(".rm__aux")}?.textContent.includes("${d}")`, { label });
                await page.eval(`${FD}.fonts.ready.then(() => 1)`);
                run.eq(
                    [(await text(".rm")).includes(relax), await exists('[data-part="sub"]')],
                    [false, false],
                    `${label}：录音时不写不用担心倒计时，中间栏没有提示`,
                );
                run.eq(await pageLayoutProblems(page, FD, winBox), [], `${label}：录音时不溢出、不压步骤名`);
                if (auto) await call(`sim.advance(3)`);
                else {
                    await call(`sim.advance(2.5)`);
                    await page.waitFor(`${q('[data-part="end"]')}?.getAttribute("aria-disabled") === "false"`, {
                        label,
                    });
                    await click('[data-part="end"]');
                }
            }
        }
    }

    // 五个准备页在三种语言、能不能开始的几种情形下，左栏都放得下，原因整句留在面板里，不压到下面那张卡。
    // 最挤的是两页：指向页按钮最多（开始、返回连接、跳过），距离页多一行推荐距离，还有两条步骤带字表；
    // 距离页和法语的指向页写着原因时收紧版式。
    // 能开始时中文和英文不收紧：各页段间距一样，距离页的字表在那一步的下一行；法语只有距离页要收紧段间距才放得下。
    // 最后两种是几条横幅叠在一起：测试中途换采样率、宿主又在离线渲染，底噪页还多一条设备处理。面板被横幅压矮，
    // 左栏可以占一点面板的下边距（法语的指向页会占），但原因离底边仍有 12px，也不用滚动。
    const PREP_STATES = [
        // [说法, 离线渲染, 信号, 原因, 横幅叠在一起]；相邻两种情形的原因不同，等到新的原因出现就是换好了
        ["没有声音", false, "all-zero-from-start", "flow.pp.blocked"],
        ["还没听过声音", false, "waiting", "flow.cn.blocked"],
        ["没有回调", false, "no-callback", "flow.pp.blocked"],
        ["宿主离线渲染", true, "ok", "flow.bn.offline"],
        ["能开始", false, "ok", null],
        ["离线渲染，采样率也变过", true, "ok", "flow.bn.offline", true],
        ["采样率变过，离线渲染时没有声音", true, "all-zero-from-start", "flow.pp.blocked", true],
    ];
    // over：左栏最后一块（按钮，连同下面的原因）的底边超出左栏多少；whyRoom：原因离面板底边多远；
    // scroll：有横幅时这一页放不下会出现滚动，要滚多少
    const prepFit = () =>
        page.eval(`(() => {
            const panel = ${q('[data-part="prep"]')};
            const col = panel.querySelector(".pn__col");
            const box = col.getBoundingClientRect();
            const why = panel.querySelector("#pp-why");
            const steps = panel.querySelector(".pn__steps").getBoundingClientRect();
            const card = panel.closest(".stk__cur");
            return {
                banners: ${FD}.querySelectorAll(".stk__banner .sc-banner").length,
                scroll: card.scrollHeight - card.clientHeight,
                over: col.lastElementChild.getBoundingClientRect().bottom - box.bottom,
                whyRoom: why && panel.getBoundingClientRect().bottom - why.getBoundingClientRect().bottom,
                gap: getComputedStyle(col).rowGap,
                stepsExtra: Math.round(steps.right - box.right),
                wordsBelow: [...col.querySelectorAll(".pn__words")].map(
                    (w) => w.getBoundingClientRect().top >= w.previousElementSibling.getBoundingClientRect().bottom),
            };
        })()`);
    for (const lang of ["zh", "en", "fr"]) {
        await loadPage(`?lang=${lang}`);
        const usualGap = await page.eval(`(() => {
            const probe = ${FD}.createElement("div");
            probe.className = "pn__col";
            ${q("#main")}.append(probe);
            const gap = getComputedStyle(probe).rowGap;
            probe.remove();
            return gap;
        })()`);
        for (const step of ["direction", "gain", "quiet", "room", "position"]) {
            // 后面三步要先有合格的增益结果，否则先到增益警告页（那一页由 smoke-gain-gate-page 管）
            if (step === "quiet") await call(`sim.complete(["gain"])`);
            if (step === "direction") await goDirPrep();
            else await goStep(step);
            const crowded = step === "direction" || step === "position";
            for (const [what, offline, signal, key, stacked = false] of PREP_STATES) {
                await call(`mutate((s) => {
                    s.device.offlineRender = ${offline};
                    s.connect.signalState = ${JSON.stringify(signal)};
                    s.steps.connect.invalidReason = ${JSON.stringify(stacked ? "rate-changed" : "none")};
                    s.results.deviceProcessing = ${stacked ? "{ detected: true, longestZeroMs: 120 }" : "null"};
                })`);
                const label = `${lang} 准备页 ${step}（${what}）`;
                await page.waitFor(
                    `(${q("#pp-why")}?.textContent ?? null) === ${JSON.stringify(key && FLOW_STRINGS[lang][key])}`,
                    { label },
                );
                await page.eval(`${FD}.fonts.ready.then(() => 1)`);
                run.eq(await page.eval(`${q(prepStart)}.disabled`), !!key, `${label}：开始${key ? "不" : ""}可用`);
                run.eq(await pageLayoutProblems(page, FD, winBox), [], `${label}：不裁字、不压字`);
                const fit = await prepFit();
                const banners = !stacked ? Number(offline) : step === "quiet" ? 3 : 2;
                run.eq(fit.banners, banners, `${label}：横幅 ${banners} 条`);
                run.eq(fit.scroll, 0, `${label}：整页放得下，不用滚动`);
                if (!stacked) run.check(fit.over <= 0.1, `${label}：左栏内容不超出（超出 ${fit.over.toFixed(1)}px）`);
                if (key) {
                    run.check(
                        fit.whyRoom >= 12,
                        `${label}：原因离面板底边至少 12px（实得 ${fit.whyRoom.toFixed(1)}px）`,
                    );
                    // 有的平台把字宽取整，一行会多出几像素：法语这两页的步骤有几行差一点就排满，要多占一点两栏间的空当
                    if (lang === "fr" && crowded) run.eq(fit.stepsExtra, 12, `${label}：步骤多占 12px，不多折一行`);
                } else {
                    if (lang !== "fr" || step !== "position")
                        run.eq(fit.gap, usualGap, `${label}：段间距和别的页一样，不收紧`);
                    if (step === "position") run.eq(fit.wordsBelow, [true, true], `${label}：两条字表在那一步的下一行`);
                }
            }
        }
    }

    // ---- ⑥ 关窗再开 ----
    // 插件的编辑器析构时取消接通观察，快照和结果留在处理器里：预览里让假后端“关窗”，再重新装载页面
    const reopen = async (label) => {
        await page.eval(`(${FD}.documentElement.dataset.closed = "1", true)`);
        await call(`closeEditor()`);
        await page.eval(`(document.getElementById("frame").contentWindow.location.reload(), true)`);
        await page.waitFor(
            `(() => { const d = ${FD}?.documentElement; return !!d && d.dataset.closed !== "1" && d.dataset.ready === "1"; })()`,
            { label },
        );
    };
    const pillTone = () => page.eval(`${q('[data-part="signal-pill"]')}.dataset.tone`);
    const connectStep = () => page.eval(`${q(".step[data-step='connect']")}.dataset.st`);
    const connectPeek = () => text(".stk__peek[data-step='connect']");
    const measuredStarts = () =>
        page.eval(`${M}.calls.filter((c) => c.name === "startStep" && c.args[0] !== "connect").length`);
    await loadPage();
    await call(`sim.setInput("all-zero-from-start")`);
    await click('[data-part="cta"]');
    await page.waitFor(`${M}.sim.runningStep() === "connect"`, { label: "点开始跑一轮连接检测" });
    await call(`sim.advance(6)`);
    await page.waitFor(
        `${FD}.getElementById("shell").dataset.remote === "0" && ${q('[data-part="connect"]')}?.dataset.mode === "zero"`,
        { label: "一轮做完：没有检测到信号" },
    );
    run.eq(await pillTone(), "red", "全零：左栏药丸是红色");
    await reopen("全零做完一轮后关窗再开");
    run.eq(await stackStep(), "connect", "全零做完一轮后再开窗：落在连接页，不跳到增益");
    run.eq(await page.eval(`${q('[data-part="connect"]')}.dataset.mode`), "zero", "再开窗：连接页仍写没有检测到信号");
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), true, "再开窗：下一步按钮仍不可用");
    // 无信号时别的步骤也不能开始：写原因，给回连接页的按钮；步骤条和折叠摘要不说“信号正常”
    await goDirPrep();
    run.eq(await connectStep(), "fail", "全零：步骤条上的连接是失败，不打勾");
    run.check((await connectPeek()).includes("没有检测到信号"), "全零：折叠的连接摘要写诊断");
    run.check(!(await connectPeek()).includes("信号正常"), "全零：折叠的连接摘要不写信号正常");
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), true, "全零：指向准备页的开始不可用");
    run.eq(
        await page.eval(`!!${q("#pp-why")} && ${q('[data-part="cta"]')}.getAttribute("aria-describedby") === "pp-why"`),
        true,
        "不可用的开始指向原因",
    );
    run.check((await text("#pp-why")).includes("没有声音"), "原因写现在没有声音进来");
    await click(".pn__cta .sc-btn:not(.sc-btn--cta)");
    await page.waitFor(`${q(".stk")}?.dataset.step === "connect"`, { label: "点“返回连接”翻到连接页" });
    // 回连接页重新检测：听到声音后药丸转绿，指向页的开始可点
    await call(`sim.setInput("ok")`);
    await click(".pn__cta .sc-btn:not(.sc-btn--cta)");
    await page.waitFor(`${M}.sim.runningStep() === "connect"`, { label: "点重新检测开始连接步" });
    await call(`sim.advance(6)`);
    await page.waitFor(
        `${FD}.getElementById("shell").dataset.remote === "0" && ${q('[data-part="signal-pill"]')}?.dataset.tone === "green"`,
        { label: "信号恢复：左栏药丸转绿" },
    );
    await goStep("direction");
    run.eq(await connectStep(), "done", "信号恢复：步骤条上的连接打勾");
    run.check((await connectPeek()).includes("信号正常"), "信号恢复：折叠的连接摘要写信号正常");
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), false, "信号恢复：指向的开始可点");
    run.eq(await exists("#pp-why"), false, "信号恢复：不再写不能开始的原因");
    await sleep(200);
    run.eq(await page.eval(`${M}.sim.runningStep()`), null, "信号正常后没有在跑的步骤");
    // 做过增益、信号正常时再开窗：落在关窗前停的那一页（上面翻到了指向），不挑“第一个没做完的步骤”
    await call(`sim.complete(["gain"])`);
    await reopen("信号正常时关窗再开");
    run.eq(await stackStep(), "direction", "信号正常再开窗：落在关窗前停的那一页");
    // 先有后零：再开窗仍是关窗前那一页，不被拽回接通页；那一页的开始是锁着的，写原因、给回接通页的按钮。
    // 报告里的“重测”开不了时翻到接通页，不开始测量
    await call(`mutate((s) => { s.connect.signalState = "all-zero-after-signal"; })`);
    await reopen("先有后零时关窗再开");
    run.eq(await stackStep(), "direction", "先有后零再开窗：仍落在关窗前停的那一页");
    await goStep("quiet");
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), true, "先有后零再开窗：别的步骤的开始仍锁着");
    run.check(await exists("#pp-why"), "先有后零再开窗：那一页写着不能开始的原因");
    await call(`sim.complete(["quiet", "room", "position"])`);
    await goStep("report");
    // “我调了增益”之后顶部是“重测这几项”
    await click(".chg .sc-btn:nth-of-type(1)");
    await page.waitFor(`${q(".fix")}?.dataset.tone === "gray"`, { label: "调了增益后顶部是重测这几项" });
    const before = await measuredStarts();
    await click(".fix__btns .sc-btn--cta");
    await page.waitFor(`${q(".stk")}?.dataset.step === "connect"`, { label: "无信号：报告的“重测”翻到接通页" });
    run.eq(await measuredStarts(), before, "无信号：报告的“重测”不开始测量");

    // ---- ⑥b 重开窗口回到上次的页面（页面级位置存在“处理器”里，关窗不丢） ----
    const navNow = () => call(`currentNav()`);
    const settleNav = async () => {
        // 页面级位置的上报在渲染之后发出，等它到
        await page.waitFor(`${M}.calls.some((c) => c.name === "setNav")`, { label: "页面上报了位置" });
    };
    for (const lang of ["zh", "en"]) {
        await loadPage(lang === "en" ? "?lang=en" : "");
        run.eq(await stackStep(), "connect", `${lang}：新实例（从没开过窗）从接通页开始`);
        await settleNav();
        run.eq(
            await navNow(),
            { page: "connect", retest: false, queue: [], armed: false, gainAck: null, dirSeen: false },
            `${lang}：新实例上报的是接通页，没有重测`,
        );
        await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
        await call(`sim.complete(["gain", "quiet", "room", "position", "direction"])`);
        for (const id of ["room", "direction", "report", "gain", "connect"]) {
            await goStep(id);
            await page.waitFor(`${M}.currentNav().page === "${id}"`, { label: `${lang}：上报了停在 ${id}` });
            await reopen(`${lang}：停在 ${id} 时关窗再开`);
            run.eq(await stackStep(), id, `${lang}：停在 ${id} 再开窗：首屏就是 ${id}`);
        }
        await goStep("room");
        await reopen(`${lang}：停在房间结果页时关窗再开`);
        run.eq(
            await page.eval(`${q('[data-part="result"]')}?.dataset.step ?? null`),
            "room",
            `${lang}：停在房间结果页再开窗：画的是房间的结果页，不是准备页`,
        );
        run.eq(await page.eval(`${FD}.documentElement.dataset.bootError ?? null`), null, `${lang}：重开没有启动错误`);
    }
    // 从步骤页开始的增益在跑时关窗再开：首屏是测试中，不是从报告发起的，处理器没有记“回报告”
    await loadPage();
    await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
    await goStep("gain");
    await click('[data-part="cta"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "1"`, { label: "增益进入远距离模式" });
    await reopen("增益进行中关窗再开");
    run.eq(await page.eval(`${q(".rm")}?.dataset.step ?? null`), "gain", "增益进行中再开窗：首屏是这一步的测试中视图");
    run.eq((await navNow()).retest, false, "从步骤页开始的增益：没有“做完回报告”");
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "取消增益" });
    // 旧的原生端（快照里没有 nav）：照旧按结果挑首屏
    await loadPage();
    await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
    await call(`sim.complete(["gain"])`);
    await call(`setNavRaw(undefined)`);
    await reopen("快照里没有 nav 时关窗再开");
    run.eq(await stackStep(), "quiet", "快照里没有 nav：落在第一个没做完的步骤");
    // 处理器给了坏值：回到接通页
    await call(`setNavRaw({ page: "nowhere" })`);
    await reopen("处理器给了未知页面");
    run.eq(await stackStep(), "connect", "未知的页面 id：回到接通页");

    // 停在报告时关窗、再开时没有信号：仍落在报告，不自动开连接步，各步的“开始”照常锁住
    await loadPage();
    await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
    await call(`sim.complete(["gain"])`);
    await goStep("report");
    await page.waitFor(`${M}.currentNav().page === "report"`, { label: "上报了停在报告" });
    await call(`mutate((s) => { s.connect.signalState = "all-zero-after-signal"; })`);
    await reopen("停在报告、再开时没有信号");
    run.eq(await stackStep(), "report", "再开窗时没有信号：仍落在报告，不被拽去连接页");
    await sleep(200);
    run.eq(await page.eval(`${M}.sim.runningStep()`), null, "停在报告页不自动开连接步");
    run.eq(await pillTone(), "red", "左栏信号药丸仍是红色");
    await goStep("quiet");
    run.eq(await page.eval(`${q('[data-part="cta"]')}.disabled`), true, "没有信号：别的步骤的开始照常锁住");
    run.check(await exists("#pp-why"), "没有信号：写着不能开始的原因");

    // 报告里重测增益时信号没了
    await loadPage();
    await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
    await call(`sim.complete(["connect", "direction", "gain", "quiet", "room", "position"])`);
    await goStep("report");
    const levelCard = '.rp .rc[data-card="level"]';
    const oldGain = (await call("requestInitialState()")).steps.gain;
    run.check((await text(levelCard)).includes("−8.4"), "重测前增益卡有原来的真峰值");
    await call(`sim.setInput("all-zero-after-signal")`);
    await click('[data-part="card-retest"][data-card="level"]');
    await page.waitFor(`${M}.sim.runningStep() === "gain"`, { label: "从报告开始重测增益" });
    await call("sim.advance(8)");
    const zero2 = `${q('[data-part="connect"]')}?.dataset.mode === "zero2"`;
    await page.waitFor(zero2, { label: "增益重测遇到全零：连接页显示信号已结束传输" });
    run.eq(await stackStep(), "connect", "重测断信号回到连接页");
    run.eq(await text(".dg__title h2"), "信号已结束传输", "显示断信号的诊断标题");
    run.eq(await pillTone(), "red", "重测断信号后药丸变红");
    run.eq(await text('[data-part="signal-pill"] span'), "无信号", "药丸写无信号");
    const keptGain = (await call("requestInitialState()")).steps.gain;
    run.eq([keptGain.status, keptGain.runs], ["done", oldGain.runs], "增益仍是做完的，次数没增加");
    await goStep("report");
    run.check((await text(levelCard)).includes("−8.4"), "增益卡保留原来的真峰值");
    run.check(!/−300|291 dB/.test(await text(".rp")), "报告没有全零的峰值或加增益的建议");
    run.eq(await text(".fix__head"), "没有收到音频：先检查话筒和输入", "顶部卡优先提示无信号");
    run.eq(await page.eval(`!!${q('[data-part="report-phrase"]')}`), false, "收不到声音时不给“下一步：录音”");
    await goStep("connect");
    await call(`sim.setInput("ok")`);
    await click(".pn__cta .sc-btn:not(.sc-btn--cta)");
    await page.waitFor(`${M}.sim.runningStep() === "connect"`, { label: "断信号后重新检测" });
    await call("sim.advance(6)");
    await page.waitFor(`${q('[data-part="connect"]')}?.dataset.mode === "ok"`, { label: "信号恢复" });
    const recovered = await call("requestInitialState()");
    run.check(!recovered.connect.allZero && !recovered.fixes.includes("no-signal"), "恢复后清除全零与无信号建议");

    // 正常流程从安静准备页开始也一样
    await loadPage();
    await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
    await call(`sim.complete(["gain"])`);
    await goStep("quiet");
    await call(`sim.setInput("all-zero-after-signal")`);
    await click(prepStart);
    await page.waitFor(`${M}.sim.runningStep() === "quiet"`, { label: "从准备页开始测安静" });
    await call("sim.advance(8)");
    await page.waitFor(zero2, { label: "安静步遇到全零：回到连接页显示信号已结束传输" });
    run.eq(await stackStep(), "connect", "安静步断信号回到连接页");

    // ---- ⑦ 英文 ----
    await loadPage("?lang=en");
    run.eq(await page.eval(`${FD}.documentElement.lang`), "en", "英文开窗");
    await call(`mutate((s) => { s.connect.signalState = "ok"; })`);
    await page.waitFor(`${q('[data-part="chip-buffer"]')}?.textContent === "Buffer 512"`);
    await checkFontRoles(run, page, FD, "英文接通页");
    // 英文走到自然念的待开始，看整段放不放得下
    await call(`sim.setTaps(["valid", "valid", "valid"])`);
    await call(`sim.complete(["gain"])`);
    await goStep("position");
    await click('[data-part="cta"]');
    const atPlosive = `${q(".rm")}?.dataset.struct === "position:plosive:wait"`;
    for (let i = 0; i < 20 && !(await page.eval(atPlosive)); i++) await call(`sim.advance(1)`);
    await page.waitFor(atPlosive, { label: "英文：轻拍凑够进字表" });
    for (const list of ["plosive", "sibilant"]) {
        await page.waitFor(`${q(".rm")}?.dataset.struct === "position:${list}:wait"`, {
            label: `英文：${list} 待开始`,
        });
        await click('[data-part="start"]');
        await call(`sim.advance(20)`);
    }
    await page.waitFor(`${q(".rm")}?.dataset.struct === "position:natural:wait"`, { label: "英文：自然念待开始" });
    await passageFits("en");
    await click('[data-part="cancel"]');
    await page.waitFor(`${FD}.getElementById("shell").dataset.remote === "0"`, { label: "英文：取消" });
    await call(`sim.complete(["gain", "quiet", "room", "position", "direction"])`);
    for (const id of ["gain", "quiet", "room", "position", "direction"]) {
        await goStep(id);
        const body = await page.eval(`${q(".stk__cur")}.textContent + ${q(".stk__track")}.textContent`);
        run.check(!/[{}]|null|undefined|\bflow\.|\bmeter\./.test(body), `英文 ${id}：没有占位符或键名残留`);
        run.check(!/[一-鿿]/.test(body), `英文 ${id}：没有汉字`);
        await checkLegibility(run, page, FD, `英文 ${id}`);
    }
    run.eq(page.errors, [], "不应有页面异常或 console.error");
} finally {
    await browser.close();
    await server.close();
}
run.finish();

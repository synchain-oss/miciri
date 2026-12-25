// SPDX-License-Identifier: GPL-3.0-or-later
//
// 流程页入口：外壳就绪后把左栏输入卡、页眉步骤条、主区叠卡和远距离模式挂上去，并接上滚轮与 PageUp/PageDown 翻页。
//
// 数据流：页面只由快照驱动。快照到了就重算“该显示哪一页”，用户的操作经桥回到原生，结果再随快照回来；
// 界面自己记的只有这几样：当前翻到哪一页、哪些步骤被点了“重测”（临时显示准备页）、刚完成的步骤（成功屏的计时）、
// 从报告发起的重测还剩哪几步（做完一步先停在这一步的结果页，由页上的继续按钮去下一步或回报告），
// 以及正在跑的这一轮开始时的 runs 和界面有没有为它发过“取消”（停下来时据此分清做完与取消）。
// 其中页面级的两样（停在哪一页、从报告发起的重测去哪）每次变化都经 setNav 报给处理器，窗口关了也留着；
// 重开窗口时从首份快照的 nav 取回（restoreNav），首屏就是上次停的页面，停在结果页等继续的也接得上。
// 增益没过关时后面三步的开始先过警告页（stepGate）；用户按过“仍要继续”也随 nav 报上去，重开窗口还算数。
// 第一次进指向时准备页之前先过一张“这一步可选”的提示卡（dirIntro）；看过没有同样随 nav 报上去。
// 测试进行中整窗换成远距离模式，主区不重绘，结束后一次补画。
// 连接步同样由用户点按钮开始，进行中切到远距离大字朗读视图，结束后直接回到连接页看结果（不插成功屏）。
//
// 本文件须排在 shell-main.js 之前加载：外壳就绪的事件只派发一次。

import { el } from "../../shared/dom.js";
import { installDicts } from "../../shared/i18n.js";
import { createModal } from "../../shared/modal.js";
import commonStrings from "../../shared/strings-common.js";
import { createMeterCard } from "../meter/meter-ui.js";
import meterStrings from "../meter/meter-strings.js";
import shellStrings from "../shell/shell-strings.js";
import {
    afterRetest,
    connectModel,
    dirIntro,
    gainIdentity,
    gainMark,
    initialView,
    navPayload,
    PHRASE,
    REPORT,
    remoteModel,
    restoreNav,
    runEnd,
    STEP_IDS,
    stepGate,
    stoppedView,
    visibleSteps,
} from "./flow-core.js";
import { bandwidthNoteText, renderStack, renderSteps } from "./flow-ui.js";
import flowStrings from "./flow-strings.js";
import { createRemote } from "./remote-ui.js";
import { createCopier } from "../report/report-copy.js";
import { createDetail } from "../detail/detail-ui.js";
import detailStrings from "../detail/detail-strings.js";
import { changeSteps, reportHasFixes } from "../report/report-core.js";
import { createChangeDialog } from "../report/report-change.js";
import { renderReport } from "../report/report-ui.js";
import reportStrings from "../report/report-strings.js";
import { createGuide } from "../guide/guide-ui.js";
import guideStrings from "../guide/guide-strings.js";
import { phraseResult } from "../phrase/phrase-core.js";
import { renderPhrase } from "../phrase/phrase-ui.js";
import phraseStrings from "../phrase/phrase-strings.js";

/** 成功屏停留的时间（ms）；叠卡一格的高度（设计 px，与 flow.css 里主区的分配一致）。 */
const SUCCESS_MS = 1600;
const STACK_SLOT = 492;
/** 滚轮累计到这个量才翻一页，翻页后锁一小会儿，免得触控板的惯性连翻。 */
const WHEEL_STEP = 100;
const WHEEL_LOCK_MS = 450;
/** 一步刚叫停、工作线程还在收尾时 startStep 回 busy：隔这么久再试，最多这么多次（约 1 秒）。 */
const BUSY_RETRY_MS = 50;
const BUSY_RETRIES = 20;
/** 点了开始、原生已接受，但这么久还没等到连接步在跑的快照，就退出过渡态。 */
const CONNECT_START_FALLBACK_MS = 2000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

document.addEventListener("miciri:shell-ready", (e) => start(e.detail));

function start(shell) {
    const { bridge } = shell;
    const { layers } = shell.regions;
    // installDicts 是整体替换，不是追加：外壳已装的两份要连同本页的一起再装一次
    installDicts(
        commonStrings,
        shellStrings,
        flowStrings,
        meterStrings,
        reportStrings,
        detailStrings,
        guideStrings,
        phraseStrings,
    );
    const t = (...args) => shell.t(...args);

    // ---- 左栏 ----
    const meter = createMeterCard({ host: shell.regions.left, bridge, shell });

    // ---- 页面状态 ----
    let state = null;
    let view = null;
    const forcePrep = new Set();
    let finished = null;
    let successTimer = 0;
    let prevRunning = null;
    let prevPhraseRunning = false;
    let animFrom = 0;
    let focusCur = false;
    let lastSig = "";
    let pagePending = true;
    // 从报告发起的重测（顶部卡的“重测这几项”、卡角的重测图标、详情里的重测按钮、做了调整后的“现在重测这几项”）：
    // 第一步直接开始（方向先开准备页，要用户先摆好话筒）。每做完一步，成功屏之后停在这一步自己的结果页，页上的继续按钮
    // 去队列的下一步的准备页（由用户自己点开始），队列空了就是“回到报告”，看“上次 → 现在”。
    // retesting：正在跑的这一轮（或停着等用户点开始、等继续的那一页）是报告发起的；queue：之后还要做的几步；
    // armed：停着等用户点开始的那一页（队列的下一步，或方向）；held：刚重测完、停在结果页等继续的那一步。
    // 用户从这两种页翻走就不算重测了，队列清空
    let queue = [];
    let retesting = false;
    let armed = null;
    let held = null;
    // 点了报告里的重测、第一步的开始还在路上（第一份“在跑”快照没到）时页面还在报告上：这段时间里去处按这第一步报，
    // 这时关窗重开也接得上
    let head = null;
    const dropRetest = () => {
        queue = [];
        retesting = false;
        armed = null;
        held = null;
        head = null;
    };
    // 正在跑的这一轮：开始时快照里的 runs、界面有没有为它发过 cancelStep（停下来时用 runEnd 分清做完与取消）；
    // 成功屏上写“接着看这一步的结果”（报告发起的重测才有），成功屏结束时真的停在那里
    let runsAtStart = null;
    let cancelSent = false;
    let toResult = false;
    /** 把 first 插到正停着的那一步 then 前面：then 与之后的几步留在队列里，first 不重复排。 */
    const ahead = (first, then) => [then, ...queue.filter((id) => id !== first && id !== then)];
    // 用户在增益警告页按过“仍要继续”：记按下时是哪一次增益结果（gainMark），没按过是 null。重测完、结果过期，记下的自然不算；
    // 没测过增益就报了调整、宿主换了工程里的结果，这个数可能不变，由 forgetAck 清掉
    let gainAck = null;
    let gainSeen = null;
    const gate = (id) => (state ? stepGate(state, id, gainAck) : null);
    const forgetAck = () => {
        if (gainAck === null) return;
        gainAck = null;
        pagePending = true;
    };
    // 指向的提示卡看过没有：按了卡上的按钮、从卡上翻走，或者没经过卡就打开了指向的准备页（报告的“去测试”等）
    let dirSeen = false;
    const intro = (id) => dirIntro(state, id, dirSeen);
    /** 这一步接下来显示准备页，不管有没有结果。指向的准备页打开过，提示卡就不用再出 */
    const showPrep = (id) => {
        forcePrep.add(id);
        if (id === "direction") dirSeen = true;
    };
    // 开窗后的首份快照：先按处理器带回来的 nav 定首屏与重测的去处，再往下走；之后页面级位置一变就报给处理器
    let restored = false;
    let navSent = "";
    function restoreFromNav(s) {
        const r = restoreNav(s, s.nav);
        view = r.view;
        retesting = r.retest;
        queue = r.queue;
        armed = r.armed;
        held = r.hold ? r.view : null;
        gainAck = r.gainAck;
        dirSeen = r.dirSeen;
        if (r.prep) showPrep(r.view);
    }
    // 去重后才发；失败（桥调用抛错）不提示、下次渲染再发：记不住页面不影响测试
    function syncNav() {
        if (typeof bridge.setNav !== "function") return;
        const payload = navPayload({
            view: retesting && head && view === REPORT ? head : view,
            retesting,
            queue,
            armed,
            gainAck,
            dirSeen,
        });
        const sig = JSON.stringify(payload);
        if (sig === navSent) return;
        navSent = sig;
        Promise.resolve()
            .then(() => bridge.setNav(payload))
            .catch(() => {
                navSent = "";
            });
    }
    const runsOf = (s, id) => {
        const r = s.steps && s.steps[id] && s.steps[id].runs;
        return Number.isInteger(r) ? r : null;
    };

    // 连接步点了开始/再读一遍到首份 running 快照之间的过渡态：让界面立刻切进大字视图，不等异步回执
    let connectStarting = false;
    let connectRunsAtStart = null;
    // 每次点开始记一个序号：回执回来之前用户取消了，或者兜底已经退回，回执就作废，成功的那一轮要补发取消
    let connectAttempt = 0;
    const stepRunning = (id) => !!(state && state.steps && state.steps[id] && state.steps[id].status === "running");
    const phraseRunning = () => state?.phrase?.status === "running";

    const bridgeFailed = () => shell.showToast("shell.err.generic");
    const receipt = (r) => {
        if (r && r.ok === false) bridgeFailed();
        return r;
    };
    // 一段的开始与结束：快照还没跟上时点的（这一段刚好到了上限、已经开始过）回 no-phase 或 not-enough，
    // 界面随下一个快照自己更新，不当作错误
    const phase = (call) =>
        Promise.resolve()
            .then(call)
            .then((r) => {
                if (r && r.ok === false && r.reason !== "no-phase" && r.reason !== "not-enough") bridgeFailed();
                return r;
            })
            .catch(bridgeFailed);

    // ---- 远距离模式 ----
    const remoteHost = el("div", { id: "remote", class: "remote", hidden: true, data: { part: "remote" } });
    shell.root.append(remoteHost);
    const remote = createRemote({
        host: remoteHost,
        t,
        getLang: () => shell.getLang(),
        onCancel: () => {
            if (phraseRunning()) return phraseCommand("cancelStep");
            if (connectStarting) {
                connectStarting = false;
                connectAttempt++;
                renderAll();
            }
            // 记下这一轮是用户取消的：做过的步骤取消后原生恢复成 done，单看状态分不出来（见 flow-core 的 runEnd）
            if (prevRunning) cancelSent = true;
            return Promise.resolve()
                .then(() => bridge.cancelStep())
                .then((r) => {
                    if (r && r.ok === false) cancelSent = false;
                    return receipt(r);
                })
                .catch(() => {
                    // 桥调用抛错时取消没有送到，这一步还在跑；不撤回的话它之后正常做完会被当成取消
                    cancelSent = false;
                    bridgeFailed();
                });
        },
        onStart: () => phase(() => bridge.startPhase()),
        onEnd: () => (phraseRunning() ? phraseCommand("endPhase") : phase(() => bridge.endPhase())),
        onBack: () => phase(() => bridge.backPhase()),
        onRedo: () => phase(() => bridge.redoPhase()),
        onFinish: () => phase(() => bridge.finishPhase()),
        onStop: () => phraseCommand("stopPhraseLoop"),
    });
    bridge.on("miciri.meters", (m) => remote.setMeter(m));

    // ---- 动作 ----
    const pages = () => [...visibleSteps(state), REPORT];
    let phrasePending = false;
    let phraseConfirm = false;
    let phraseRebuild = false;
    let phraseFocus = null;
    let singleTakeFrom = null;
    let phraseStopping = false;
    let queuedNav = null;
    let announced = "";
    const phraseLive = el("div", {
        class: "sr-only",
        data: { part: "phrase-live" },
        aria: { live: "polite", atomic: true },
    });
    // 连接页重画时，公告区仍挂在外壳上，让读屏能收到文本更新。
    const connectLive = el("div", {
        class: "sr-only",
        data: { part: "connect-bandwidth-live" },
        aria: { live: "polite", atomic: true },
    });
    shell.root.append(phraseLive, connectLive);
    const phraseBlocked = () => connectModel(state).blocked || STEP_IDS.some((id) => stepRunning(id));
    const phraseBlockedReason = (s) => {
        const { blocked, redBlock, offline } = connectModel(s);
        if (!blocked) return null;
        return redBlock ? "flow.dg.blocked" : offline ? "flow.bn.offline" : "flow.cn.blocked";
    };

    async function phraseCommand(name, ...args) {
        if (phrasePending) return;
        const start = name === "startPhraseRef" || name === "startPhraseCheck";
        if (start && (phraseBlocked() || phraseRunning())) return;
        // 桥端总是循环采集。连续检查只在本次启动时跳过首遍自动停止，启动参数不传给桥。
        if (name === "startPhraseCheck") singleTakeFrom = args[0]?.continuous ? null : (state.phrase?.loopSeq ?? 0);
        if (name === "cancelStep") singleTakeFrom = null;
        if (name === "stopPhraseLoop") {
            singleTakeFrom = null;
            phraseStopping = true;
        }
        phrasePending = true;
        renderAll();
        const r = await phase(() => (start ? retryBusy(() => bridge[name]()) : bridge[name](...args)));
        if (r?.ok) {
            if (name === "deletePhraseRef") {
                phraseConfirm = false;
                phraseFocus = "phrase-start";
            }
            if (name === "startPhraseRef") phraseRebuild = false;
        } else {
            if (name === "startPhraseCheck") singleTakeFrom = null;
            if (name === "stopPhraseLoop") phraseStopping = false;
        }
        phrasePending = false;
        if (queuedNav) {
            const [id, animate] = queuedNav;
            queuedNav = null;
            const cleanup = r?.ok && start ? (name === "startPhraseRef" ? "cancelStep" : "stopPhraseLoop") : null;
            go(id, animate, cleanup);
        }
        stopAfterSingleTake();
        renderAll();
    }

    function singleTakeComplete() {
        const phrase = state.phrase;
        return (
            singleTakeFrom !== null &&
            phrase?.mode === "compare" &&
            phrase.takeIndex > 0 &&
            phrase.loopSeq !== singleTakeFrom
        );
    }

    // 桥始终开启循环。单遍模式等本次循环产生第一个结果，再停下并保留结果。
    function stopAfterSingleTake() {
        if (singleTakeFrom === null || phrasePending) return;
        if (state.phrase?.status === "invalid") singleTakeFrom = null;
        if (singleTakeComplete()) void phraseCommand("stopPhraseLoop");
    }

    function go(id, animate = true, cleanup = null) {
        if (!state || id === view || (id !== PHRASE && !pages().includes(id))) return;
        if (view === PHRASE) {
            if (phrasePending) {
                queuedNav = [id, animate];
                return;
            }
            if (cleanup) void phraseCommand(cleanup);
            else if (state.phrase?.mode === "compare" && !phraseStopping) void phraseCommand("stopPhraseLoop");
            else if (state.phrase?.mode === "reference") void phraseCommand("cancelStep");
            phraseConfirm = false;
            phraseRebuild = false;
            phraseFocus = null;
        }
        // 从报告重测时停着等开始、等继续的那一页：翻到别处就不重测了
        if (retesting && id !== armed && id !== held) dropRetest();
        if (intro(view)) dirSeen = true;
        const from = pages().indexOf(view);
        const to = pages().indexOf(id);
        forcePrep.delete(view);
        animFrom = animate && from >= 0 && to >= 0 ? Math.sign(to - from) * STACK_SLOT : 0;
        focusCur = true;
        view = id;
        renderAll();
    }
    const ctx = {
        t,
        forcePrep,
        go,
        start(id) {
            // 等 running 快照再清准备页标记，否则开始被拒时会退回旧结果页，用户没法在准备页直接重试
            // 和按钮同一个口径：没有声音进来（或还没听到、宿主在离线渲染）时不开始，按钮本来就是灰的
            if (state && connectModel(state).blocked) return Promise.resolve(null);
            // 准备页还在屏幕上、增益刚变成没过关（比如宿主改了采样率）时点下的开始：换成警告页，不直接开始
            if (gate(id)) {
                ctx.openPrep(id);
                return Promise.resolve(null);
            }
            return Promise.resolve()
                .then(() => retryBusy(() => bridge.startStep(id)))
                .then(receipt)
                .catch(bridgeFailed);
        },
        retest(id) {
            // 从报告发起的重测停在这一步的结果页时再点“重新测试”：仍是同一轮重测，回到这一步的准备页等开始，队列照旧
            if (retesting && held === id) {
                held = null;
                armed = id;
            }
            showPrep(id);
            focusCur = true;
            pagePending = true;
            renderAll();
        },
        gate,
        intro,
        heard: () => meter.heard(),
        // 警告页的“仍要继续”：三步一起解锁，留在这一步，换成它的准备页等用户点开始。增益结果页上的同名按钮带 to：
        // 记下之后接着去下一步；从报告发起的重测停在这一页时，去处按队列走（和继续按钮一样）
        ackGain(to = null) {
            if (!state) return;
            gainAck = gainMark(state);
            pagePending = true;
            if (to && retesting && held) ctx.continueRetest();
            else if (to) go(to);
            else {
                focusCur = true;
                renderAll();
            }
        },
        // 警告页的“去调增益”：有当前读数（过低、过高、削波）时去增益的结果页，上面写着要调多少；没测过、过期了去它的准备页。
        // 从报告发起的重测停在这一步时，这一步和剩下的队列留着，增益排到前面，做完接着走
        fixGain(id) {
            if (!state) return;
            const reason = gate(id);
            const inRetest = retesting && armed === id;
            const measured = reason !== "untested" && reason !== "stale";
            // 重测途中停在结果页要靠继续按钮往下走，它只在这一步仍是 done 时有（见 onState）；不是就停在准备页等开始
            if (!measured || (inRetest && state.steps?.gain?.status !== "done")) {
                ctx.openPrep("gain", id);
                return;
            }
            if (inRetest) {
                queue = ahead("gain", id);
                armed = null;
                held = "gain";
            }
            go("gain");
        },
        // 从报告发起的重测刚做完 id、停在它的结果页时，页上的继续按钮去哪：队列的下一步，或回报告；不在这个状态时是 null
        hold: (id) => (retesting && held === id ? { next: afterRetest(queue, pages()) } : null),
        // 继续按钮：去队列的下一步的准备页（由用户自己点开始），没有了就回报告
        continueRetest() {
            if (!retesting || !held) return;
            const next = afterRetest(queue, pages());
            held = null;
            if (next === REPORT) {
                go(REPORT);
                return;
            }
            queue = queue.slice(queue.indexOf(next) + 1);
            showPrep(next);
            armed = next;
            go(next);
        },
        // 开始一轮连接检测：立刻切进大字朗读视图，避免点按钮后界面没有反馈；失败时退回并提示
        async recheck() {
            if (stepRunning("connect") || connectStarting || state?.device?.offlineRender) return;
            connectStarting = true;
            connectRunsAtStart = runsOf(state, "connect");
            const attempt = ++connectAttempt;
            renderAll();
            try {
                const r = await retryBusy(() => bridge.startStep("connect"));
                if (attempt !== connectAttempt) {
                    // 等回执期间已取消：这一轮若开了就补发取消，不让用户取消过的检测接着跑
                    if (r && r.ok !== false) bridge.cancelStep().catch(() => null);
                    return;
                }
                if (r && r.ok !== false) {
                    // 原生接了却迟迟没有运行中的快照（比如这一轮立刻作废）：过一会儿退回连接页，别卡在朗读视图
                    setTimeout(() => {
                        if (attempt !== connectAttempt || !connectStarting) return;
                        connectStarting = false;
                        renderAll();
                    }, CONNECT_START_FALLBACK_MS);
                }
                if (!r || r.ok === false) {
                    connectStarting = false;
                    renderAll();
                    if (r && r.reason !== "busy") bridgeFailed();
                }
            } catch {
                connectStarting = false;
                renderAll();
                bridgeFailed();
            }
        },
        report: (s) => renderReport(s, ctx),
        phrase: (s) =>
            renderPhrase(s, {
                ...ctx,
                phraseUi: {
                    pending: phrasePending,
                    recording: STEP_IDS.some((id) => stepRunning(id)),
                    confirm: phraseConfirm,
                    rebuild: phraseRebuild,
                    stopping: phraseStopping,
                    blocked: phraseBlocked(),
                    why: phraseBlockedReason(s),
                    reportHint: reportHasFixes(s),
                    detailsOpen: !!shell.regions.main.querySelector("[data-part='phrase-details'][open]"),
                    command: phraseCommand,
                    confirmDelete(on) {
                        phraseConfirm = on;
                        phraseFocus = on ? "phrase-cancel-delete" : "phrase-delete";
                        renderAll();
                    },
                    prepareRebuild(on) {
                        phraseRebuild = on;
                        phraseFocus = on ? "phrase-start" : "phrase-rebuild";
                        renderAll();
                    },
                },
            }),
        // then：做完 id 还要回来做的那一步。从报告发起的重测停在 then 这一页时，它和剩下的队列留着，id 排到前面
        openPrep(id, then = null) {
            if (!state || !pages().includes(id)) return;
            showPrep(id);
            if (then && retesting && (armed === then || held === then)) {
                queue = ahead(id, then);
                held = null;
                armed = id;
            }
            if (id !== view) {
                go(id);
                return;
            }
            focusCur = true;
            pagePending = true;
            renderAll();
        },
        async retestSteps(steps) {
            if (!steps.length) return;
            // 报告和详情里的“重测”直接开始第一步：开不了时翻到接通页，那里写着为什么
            if (state && connectModel(state).blocked) {
                go("connect");
                return;
            }
            // 第一步锁着：和方向一样先停在这一步，由警告页接手，之后的队列照旧
            if (gate(steps[0])) {
                ctx.retestItem({ step: steps[0], steps, prep: true });
                return;
            }
            queue = steps.slice(1);
            retesting = true;
            armed = null;
            held = null;
            head = steps[0];
            syncNav();
            const r = await ctx.start(steps[0]);
            if (!r || r.ok === false) {
                dropRetest();
                syncNav();
            }
        },
        // 报告里的单项重测（report-core 的 cardRetest）：一般直接开始；方向先开准备页（要用户先摆好话筒），
        // 从那一页开始的那一轮也算报告发起的，做完同样回报告
        retestItem(r) {
            if (!r.prep) return ctx.retestSteps(r.steps);
            if (!state || !pages().includes(r.step)) return;
            queue = r.steps.slice(1);
            retesting = true;
            armed = r.step;
            held = null;
            ctx.openPrep(r.step);
        },
        // 报告里的“我调了增益 / 挪了位置 / 换了房间”：桥把相关结果标成过期之后弹确认窗，写清哪些结果过期、可以马上重测
        reportChange(kind) {
            return Promise.resolve()
                .then(() => bridge.reportChange(kind))
                .then(receipt)
                .then((r) => {
                    // 调了增益：之前按的“仍要继续”不再算数，后面三步重新锁上。没测过增益时没有结果可过期，也要锁上，
                    // 所以不只靠快照里增益结果的变化
                    if (r?.ok === true && kind === "gain") {
                        forgetAck();
                        renderAll();
                    }
                    // 只有桥确认已记下调整才提示；等回执时用户可能已经翻页，不能在别的页面弹窗
                    if (r?.ok === true && view === REPORT) changeDialog.open(kind, changeSteps(kind, state));
                    return r;
                })
                .catch(bridgeFailed);
        },
        copy: (text) => copier.copy(text),
        openDetail: (id) => detail.open(id, state),
        // 证据波形：只在详情里按需取一次；没有或失败都当没有，详情不画画布
        getEvidence: (id) =>
            Promise.resolve()
                .then(() => bridge.getEvidence(id))
                .then((r) => (r && r.ok ? r.evidence : null))
                .catch(() => null),
        dismiss() {
            return Promise.resolve()
                .then(() => bridge.dismissChannelPrompt())
                .then(receipt)
                .catch(bridgeFailed);
        },
    };

    const copier = createCopier({
        host: layers.modal,
        inert: [shell.regions.header, shell.regions.left, shell.regions.main, shell.regions.footer],
        t,
        onCopied: () => shell.showToast("report.copied", "green"),
    });

    // ---- 声道提示窗（左栏药丸可点时打开，正文与接通页的诊断是同一份） ----
    const bg = [shell.regions.header, shell.regions.left, shell.regions.main, shell.regions.footer];
    const detail = createDetail({ host: layers.modal, inert: bg, ctx });
    // 报告里点了“做了调整”之后的确认窗；“现在重测这几项”走和顶部卡“重测这几项”同一条路（retestSteps）
    const changeDialog = createChangeDialog({
        host: layers.modal,
        inert: bg,
        t,
        onRetest: (steps) => ctx.retestSteps(steps),
        // 点完页面会重画（结果过期了），原来的按钮已不在：关窗后把焦点还给新画出来的同一个按钮
        returnTo: (kind) => shell.regions.main.querySelector(`[data-part="change-${kind}"]`),
    });
    const chModal = createModal({
        host: layers.modal,
        part: "channel-prompt",
        width: 420,
        inert: bg,
        onEsc: () => chModal.hide(),
        returnTo: () => meter.pillButton,
        initialFocus: () => chModal.panel.querySelector("[data-part='chp-close']"),
    });
    function openChannelPrompt() {
        const m = state && connectModel(state);
        if (!m || !m.diag) return;
        const names = { ch: t(`flow.ch.${m.lane}`), other: t(`flow.ch.${m.other}`), sec: m.sec };
        const title = el("h2", { class: "sc-modal__title", id: "chp-title", text: t(m.diag.t) });
        chModal.panel.setAttribute("aria-labelledby", "chp-title");
        chModal.panel.replaceChildren(
            title,
            el("p", { class: "sc-modal__body", text: t(m.diag.b, names, "nodes") }),
            el(
                "div",
                { class: "mc-modal__actions" },
                m.diag.dismiss
                    ? el("button", {
                          type: "button",
                          class: "sc-btn sc-btn--text",
                          text: t("flow.btn.nomore"),
                          data: { glow: "1", part: "chp-dismiss" },
                          on: {
                              click: () => {
                                  chModal.hide();
                                  ctx.dismiss();
                              },
                          },
                      })
                    : null,
                el("button", {
                    type: "button",
                    class: "sc-btn sc-btn--cta sc-btn--lg",
                    text: t("common.close"),
                    data: { glow: "1", part: "chp-close" },
                    on: { click: () => chModal.hide() },
                }),
            ),
        );
        chModal.show();
    }
    meter.onPillAction(openChannelPrompt);
    // 上次检测没有信号、电平表上现在有声音时，连接页改成请用户重新检测；声音又没了就换回来
    meter.onSound(() => {
        if (view === "connect") renderAll();
    });

    // 刚叫停或收尾的那一步还在释放工作线程时回 busy，稍等再试
    async function retryBusy(command) {
        for (let i = 0; ; i++) {
            const r = await command();
            if (!(r && r.ok === false && r.reason === "busy") || i >= BUSY_RETRIES) return r;
            await wait(BUSY_RETRY_MS);
        }
    }

    // ---- 渲染 ----
    // 签名里不放连接步的实时进度（进行中由远距离视图接管），只保留状态与计划时长；“约 N 秒没有回调”的秒数只写在连接页上
    const without = (o, keys) => o && Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
    const signature = () =>
        JSON.stringify([
            view,
            shell.getLang(),
            [...forcePrep],
            gainAck,
            dirSeen,
            // 停在结果页等继续：继续按钮的去处（队列的下一步，或回报告）变了，页面要重画
            retesting && held ? [held, afterRetest(queue, pages())] : null,
            state.micType,
            state.device,
            {
                ...connectModel(state, view === "connect" && ctx.heard()),
                sec: view === "connect" ? connectModel(state).sec : 0,
            },
            view === "connect"
                ? [state.connect?.bandwidth, state.steps?.connect?.status, state.steps?.connect?.durationSec]
                : null,
            without(state.steps, ["connect"]),
            without(state.results, view === PHRASE ? ["noSignal", "channels"] : ["noSignal", "channels", "phrase"]),
            state.bands,
            state.live && [state.live.claps, state.live.clapsNeeded, state.live.clapsMax],
            state.restored,
            view === PHRASE
                ? [
                      state.phrase,
                      phrasePending,
                      phraseConfirm,
                      phraseRebuild,
                      phraseStopping,
                      singleTakeFrom,
                      reportHasFixes(state),
                  ]
                : state.phrase?.hasReference,
        ]);

    function renderAll() {
        if (!state) return;
        const ids = pages();
        if (!view || (view !== PHRASE && !ids.includes(view))) {
            // 这一页现在没有了（话筒改成耳机麦，方向步没了）：重测的去处是按那一页记的，一并作废
            if (view) dropRetest();
            view = initialView(state);
        }
        syncNav();
        const phraseRes = view === PHRASE && state.results?.phrase;
        const phraseHeading = phraseRes
            ? t(`phrase.result.${phraseResult(phraseRes, state.phrase?.checks).conclusion}`)
            : "";
        const announcement = phraseRes
            ? JSON.stringify([state.phrase?.loopSeq, phraseRes.takeIndex, phraseHeading, phraseRes.checkStatuses])
            : "";
        if (announcement !== announced) {
            announced = announcement;
            phraseLive.textContent = phraseRes
                ? `${t("phrase.round", { n: phraseRes.takeIndex })} · ${phraseHeading}`
                : "";
        }
        const model = remoteModel(state, {
            justFinished: finished,
            toResult,
            connectStarting,
            // “完成”的回执可能晚于首遍结果。此时还不能发停止命令，但大字屏已经不能再画下一遍。
            phraseStopping: phraseStopping || singleTakeComplete(),
        });
        shell.root.setAttribute("data-remote", model ? "1" : "0");
        remote.render(model, state.bands);
        if (model) {
            pagePending = true;
            return;
        }
        const sig = signature();
        if (!pagePending && sig === lastSig) return;
        pagePending = false;
        lastSig = sig;
        const active = document.activeElement;
        const activePhrase = view === PHRASE && active?.closest("[data-part='phrase-page']");
        const activePart = activePhrase ? active.dataset.part : null;
        const activeDetails = activePhrase && active.matches("summary");
        const phraseScroll = view === PHRASE ? shell.regions.main.querySelector(".phr")?.scrollTop : null;
        renderSteps(shell.regions.steps, state, view, ctx);
        const cur = renderStack(shell.regions.main, state, view, ctx, animFrom);
        // 结论里正常的一句是普通文字、警告在红条里，按消息取文字、用换行隔开，播报内容和改版前一样
        const bandwidth =
            view === "connect" ? bandwidthNoteText(cur.querySelector('[data-part="connect-bandwidth"]')) : "";
        if (connectLive.textContent !== bandwidth) connectLive.textContent = bandwidth;
        animFrom = 0;
        if (focusCur) {
            focusCur = false;
            cur.focus({ preventScroll: true });
        } else if (view === PHRASE) {
            if (phraseScroll) cur.scrollTop = phraseScroll;
            const part = phraseFocus || activePart;
            const target = part
                ? cur.querySelector(`[data-part="${part}"]:not([disabled])`)
                : activeDetails
                  ? cur.querySelector("summary")
                  : null;
            if (target || activePhrase) (target || cur).focus({ preventScroll: true });
            phraseFocus = null;
        }
    }

    shell.onState((s) => {
        state = s;
        if (s.phrase?.mode !== "compare") phraseStopping = false;
        if (!restored) {
            restored = true;
            restoreFromNav(s);
            gainSeen = gainIdentity(s);
        } else if (gainSeen !== gainIdentity(s)) {
            gainSeen = gainIdentity(s);
            forgetAck();
        }
        // 连接步快照追上后交回快照驱动（正在跑、已跑完一轮或作废都清过渡态）
        if (
            connectStarting &&
            (stepRunning("connect") ||
                runsOf(s, "connect") !== connectRunsAtStart ||
                s.steps?.connect?.status === "invalid")
        )
            connectStarting = false;
        meter.setState(s);
        detail.update(s);
        const ids = visibleSteps(s);
        const running = ids.find((id) => s.steps && s.steps[id] && s.steps[id].status === "running") || null;
        if (running) {
            if (running !== prevRunning) {
                // 新的一轮：记下开始时的 runs。报告发起的重测停在准备页等开始（或停在结果页等继续）的，开始的应当就是那一步，
                // 别的步骤开始了就不算
                runsAtStart = runsOf(s, running);
                cancelSent = false;
                const waiting = armed || held;
                if (waiting && waiting !== running) dropRetest();
                armed = null;
                held = null;
                head = null;
            }
            // 开始测试：翻到那一页，旧的成功屏作废
            clearTimeout(successTimer);
            finished = null;
            toResult = false;
            view = running;
            forcePrep.delete(running);
            // 没经过页面开始的（宿主测试的探针）也算测过：取消以后不再出提示卡
            if (running === "direction") dirSeen = true;
        } else if (prevRunning === "connect") {
            // 连接步结束或取消：直接回连接页看结果或诊断，不插成功屏
            cancelSent = false;
            view = "connect";
            focusCur = true;
        } else if (prevRunning) {
            // 刚结束：做完了先显示成功屏，然后落在这一步的结果页；报告发起的重测在这里停住（held），页上的继续按钮
            // 去队列的下一步的准备页或回报告，不自己往下走，用户看得到刚重测的这一项的结果。
            // 没做完就结束重测队列，去连接页看无信号诊断或按取消、作废处理
            const id = prevRunning;
            const cancelledByUser = cancelSent;
            const end = runEnd(s, id, { runsAtStart, cancelSent });
            cancelSent = false;
            view = id;
            focusCur = true;
            if (end === "done") {
                finished = id;
                toResult = retesting;
                if (retesting) {
                    held = id;
                    armed = null;
                }
                clearTimeout(successTimer);
                successTimer = setTimeout(() => {
                    finished = null;
                    toResult = false;
                    pagePending = true;
                    renderAll();
                }, SUCCESS_MS);
            } else {
                view = stoppedView(s, id, { end, cancelSent: cancelledByUser, retesting });
                dropRetest();
            }
        }
        // 和重开窗口时的 restoreNav 一致：只有这一步仍是 done 才能继续重测；结果过期时也要撤下还在显示的成功屏
        if (held && s.steps?.[held]?.status !== "done") {
            if (finished === held) {
                clearTimeout(successTimer);
                finished = null;
                toResult = false;
            }
            dropRetest();
        }
        const isPhraseRunning = s.phrase?.status === "running";
        if (isPhraseRunning) {
            clearTimeout(successTimer);
            finished = null;
            toResult = false;
            view = PHRASE;
        } else if (prevPhraseRunning) {
            // 参考句结束、停止或取消：仍在录音页时聚焦页顶（不插流程步骤的成功屏）；已离页触发取消则留在目标页
            if (view === PHRASE) focusCur = true;
        }
        prevRunning = running;
        prevPhraseRunning = isPhraseRunning;
        stopAfterSingleTake();
        renderAll();
    });

    // ---- 翻页：滚轮与 PageUp/PageDown ----
    const modalOpen = () => !!layers.modal.querySelector(".sc-scrim:not([hidden])");
    // ---- 应用内指南：页脚的“?”发 miciri:help；看完、跳过、Esc 都记“指南已看” ----
    // 记“指南已看”只发一次：快照回来之前再开再关，不重复发；发失败了才允许下次关闭再试
    let seenSent = false;
    const guide = createGuide({
        shell,
        isBusy: () => modalOpen() || remote.shown || shell.langPickOpen(),
        onClose: () => {
            if (state && !state.guideSeen && !seenSent) {
                seenSent = true;
                Promise.resolve()
                    .then(() => bridge.setGuideSeen(true))
                    .then(receipt)
                    .catch((err) => {
                        seenSent = false;
                        bridgeFailed(err);
                    });
            }
        },
    });
    // 首次启动：页面就绪后指南还没看过，且没有测试在跑（接通观察不算），就自动开一次。只开一次：
    // 关掉之后哪怕保存失败、快照里仍是未看，也不再弹。别的窗口占着时，等下一个快照再试。
    let guideAuto = false;
    shell.root.addEventListener("miciri:help", () => {
        if (guide.open()) guideAuto = true; // 用户自己开过，就不再自动开
    });
    const guideWanted = (s) =>
        !!s &&
        !s.guideSeen &&
        !shell.langPickOpen() &&
        !connectStarting &&
        s.phrase?.status !== "running" &&
        !Object.entries(s.steps || {}).some(([, x]) => x && x.status === "running");
    const autoGuide = (s) => {
        if (guideAuto || !guideWanted(s)) return;
        window.requestAnimationFrame(() => {
            if (!guideAuto && guideWanted(state) && guide.open()) guideAuto = true;
        });
    };
    shell.onState(autoGuide);
    // 第一次打开先选语言：选语言页开着时指南不开（否则指南是用户可能看不懂的语言写的），
    // 选完外壳派发 miciri:lang-picked，这时再按同样的条件开，用的就是刚选的语言
    shell.root.addEventListener("miciri:lang-picked", () => autoGuide(state));
    // 报告是整页：从报告回前面的步骤只走步骤条，滚轮和翻页键不翻回去
    const idle = () =>
        state &&
        !remote.shown &&
        !modalOpen() &&
        !guide.isOpen() &&
        !shell.langPickOpen() &&
        view !== REPORT &&
        view !== PHRASE;
    const step = (dir) => {
        const ids = pages();
        const j = ids.indexOf(view) + dir;
        if (j >= 0 && j < ids.length) go(ids[j]);
        return j >= 0 && j < ids.length;
    };
    let acc = 0;
    let lockUntil = 0;
    let lastWheel = 0;
    shell.regions.main.addEventListener(
        "wheel",
        (e) => {
            if (!idle() || e.ctrlKey) return;
            for (const selector of [".pn__viz[data-low-cut]", ".stk__cur"]) {
                const scroll = e.target.closest?.(selector);
                if (!scroll || scroll.scrollHeight <= scroll.clientHeight + 1) continue;
                const { overflowY } = getComputedStyle(scroll);
                if (overflowY === "auto" || overflowY === "scroll") return;
            }
            const now = performance.now();
            if (now < lockUntil) {
                acc = 0;
                return;
            }
            if (now - lastWheel > 300) acc = 0;
            lastWheel = now;
            acc += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
            if (Math.abs(acc) < WHEEL_STEP) return;
            const dir = acc > 0 ? 1 : -1;
            acc = 0;
            lockUntil = now + WHEEL_LOCK_MS;
            step(dir);
        },
        { passive: true },
    );
    document.addEventListener("keydown", (e) => {
        if (e.key !== "PageDown" && e.key !== "PageUp") return;
        if (!idle() || /^(INPUT|SELECT|TEXTAREA)$/.test((e.target && e.target.tagName) || "")) return;
        if (step(e.key === "PageDown" ? 1 : -1)) e.preventDefault();
    });
}

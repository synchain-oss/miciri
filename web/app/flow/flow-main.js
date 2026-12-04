// SPDX-License-Identifier: GPL-3.0-or-later
//
// 流程页入口：外壳就绪后把左栏输入卡、页眉步骤条、主区叠卡和远距离模式挂上去，并接上滚轮与 PageUp/PageDown 翻页。
//
// 数据流：页面只由快照驱动。快照到了就重算“该显示哪一页”，用户的操作经桥回到原生，结果再随快照回来；
// 界面自己记的只有这几样：当前翻到哪一页、哪些步骤被点了“重测”（临时显示准备页）、刚完成的步骤（成功屏的计时）、
// 从报告发起的重测还剩哪几步，以及正在跑的这一轮开始时的 runs 和界面有没有为它发过“取消”（停下来时据此分清做完与取消）。
// 其中页面级的两样（停在哪一页、从报告发起的重测去哪）每次变化都经 setNav 报给处理器，窗口关了也留着；
// 重开窗口时从首份快照的 nav 取回（restoreNav），首屏就是上次停的页面。
// 测试进行中整窗换成远距离模式，主区不重绘，结束后一次补画。
// 接通不是测试段：接通页在屏上、还没到“信号正常”时，界面自己一轮接一轮地开接通观察，用户什么都不用做；
// 离开接通页或开别的步骤时先取消它。它开始、结束都不翻页、不挪焦点。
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
    initialView,
    navPayload,
    PHRASE,
    REPORT,
    remoteModel,
    restoreNav,
    runEnd,
    STEP_IDS,
    visibleSteps,
    voiceBandwidthMessage,
} from "./flow-core.js";
import { renderStack, renderSteps } from "./flow-ui.js";
import flowStrings from "./flow-strings.js";
import { createRemote } from "./remote-ui.js";
import { createCopier } from "../report/report-copy.js";
import { createDetail } from "../detail/detail-ui.js";
import detailStrings from "../detail/detail-strings.js";
import { renderReport } from "../report/report-ui.js";
import reportStrings from "../report/report-strings.js";
import { createGuide } from "../guide/guide-ui.js";
import guideStrings from "../guide/guide-strings.js";
import { phraseProgress } from "../phrase/phrase-core.js";
import { phraseCountdown, renderPhrase } from "../phrase/phrase-ui.js";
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
/** 接通观察被拒（还没准备好音频、宿主在离线渲染、验证宿主）后隔多久再试：宿主可能先开编辑器、后起音频引擎。 */
const REFUSED_RETRY_MS = 3000;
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
    const t = (k, v) => shell.t(k, v);

    // ---- 左栏 ----
    const meter = createMeterCard({ host: shell.regions.left, bridge, shell });

    // ---- 页面状态 ----
    let state = null;
    let view = null;
    const forcePrep = new Set();
    let finished = null;
    let successTimer = 0;
    let prevRunning = null;
    let animFrom = 0;
    let focusCur = false;
    let lastSig = "";
    let pagePending = true;
    // 从报告发起的重测（顶部卡的“重测这几项”、卡角的重测图标、详情里的重测按钮）：第一步直接开始（方向先开准备页，
    // 要用户先摆好话筒），其余的在前一步做完后落在它们的准备页，由用户自己点开始；全部做完回报告看“上次 → 现在”。
    // retesting：正在跑的这一轮（或停着等用户点开始的那一页）是报告发起的；queue：之后还要做的几步；
    // armed：停着等用户点开始的那一页（队列的下一步，或方向）。用户从那一页翻走就不算重测了，队列清空
    let queue = [];
    let retesting = false;
    let armed = null;
    // 点了报告里的重测、第一步的开始还在路上（第一份“在跑”快照没到）时页面还在报告上：这段时间里去处按这第一步报，
    // 这时关窗重开也接得上
    let head = null;
    const dropRetest = () => {
        queue = [];
        retesting = false;
        armed = null;
        head = null;
    };
    // 正在跑的这一轮：开始时快照里的 runs、界面有没有为它发过 cancelStep（停下来时用 runEnd 分清做完与取消）；
    // 成功屏写的去处（报告发起的重测才有），成功屏结束时真的去那里
    let runsAtStart = null;
    let cancelSent = false;
    let after = null;
    // 开窗后的首份快照：先按处理器带回来的 nav 定首屏与重测的去处，再往下走；之后页面级位置一变就报给处理器
    let restored = false;
    let navSent = "";
    function restoreFromNav(s) {
        const r = restoreNav(s, s.nav);
        view = r.view;
        retesting = r.retest;
        queue = r.queue;
        armed = r.armed;
        if (r.prep) forcePrep.add(r.view);
    }
    // 去重后才发；失败（桥调用抛错）不提示、下次渲染再发：记不住页面不影响测试
    function syncNav() {
        if (typeof bridge.setNav !== "function") return;
        const payload = navPayload({
            view: retesting && head && view === REPORT ? head : view,
            retesting,
            queue,
            armed,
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

    // 接通观察：界面自动开的那一轮正在路上、用户正在开别的步骤、被拒（回 disabled）之后到什么时候再试；
    // 正在跑的接通是不是本页开的（自动开的或“再检查一次”开的）。只取消本页开的，别处（宿主测试的探针脚本）开的不动
    let observePending = false;
    let starting = false;
    let refusedUntil = 0;
    let ownRound = false;
    let connectWasRunning = false;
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
        onEnd: () => phase(() => bridge.endPhase()),
        onBack: () => phase(() => bridge.backPhase()),
        onRedo: () => phase(() => bridge.redoPhase()),
        onFinish: () => phase(() => bridge.finishPhase()),
    });
    bridge.on("miciri.meters", (m) => remote.setMeter(m));

    // ---- 动作 ----
    const pages = () => [...visibleSteps(state), REPORT];
    let phraseLoop = false;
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
    const phraseBlocked = () =>
        connectModel(state).blocked || STEP_IDS.some((id) => id !== "connect" && stepRunning(id));
    const phraseBlockedReason = (s) => {
        const { blocked, redBlock, offline } = connectModel(s);
        if (!blocked) return null;
        return redBlock ? "flow.dg.blocked" : offline ? "flow.bn.offline" : "flow.cn.blocked";
    };

    async function phraseCommand(name) {
        if (phrasePending) return;
        const start = name === "startPhraseRef" || name === "startPhraseCheck";
        if (start && (phraseBlocked() || phraseRunning())) return;
        if (name === "startPhraseCheck") singleTakeFrom = phraseLoop ? null : (state.phrase?.loopSeq ?? 0);
        if (name === "stopPhraseLoop") {
            singleTakeFrom = null;
            phraseStopping = true;
        }
        phrasePending = true;
        renderAll();
        const r = await phase(() => (start ? startAfterObserving(() => bridge[name]()) : bridge[name]()));
        if (r?.ok) {
            if (name === "deletePhraseRef") {
                phraseConfirm = false;
                phraseLoop = false;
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
        renderAll();
        stopAfterSingleTake();
    }

    // 桥始终开启循环。单遍模式等本次循环产生第一个结果，再停下并保留结果。
    function stopAfterSingleTake() {
        if (singleTakeFrom === null || phrasePending) return;
        const phrase = state.phrase;
        if (phrase.status === "invalid") singleTakeFrom = null;
        if (phrase.mode === "compare" && phrase.takeIndex > 0 && phrase.loopSeq !== singleTakeFrom)
            void phraseCommand("stopPhraseLoop");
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
        // 从报告重测时停着等开始的那一页：翻到别处就不重测了
        if (retesting && id !== armed) dropRetest();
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
            forcePrep.delete(id);
            // 和按钮同一个口径：没有声音进来（或还没听到、宿主在离线渲染）时不开始，按钮本来就是灰的
            if (state && connectModel(state).blocked) return Promise.resolve(null);
            return Promise.resolve()
                .then(() => startAfterObserving(() => bridge.startStep(id)))
                .then(receipt)
                .catch(bridgeFailed);
        },
        retest(id) {
            forcePrep.add(id);
            focusCur = true;
            pagePending = true;
            renderAll();
        },
        // 再检查一次：开一轮接通观察（原生按观察窗给出信号判断），而不是只重读快照；正忙时回 busy，不当作错误
        async recheck() {
            if (stepRunning("connect")) return; // 这一轮观察还在跑，结果几秒内就到
            try {
                const r = await bridge.startStep("connect");
                if (r && r.ok === false && r.reason !== "busy") bridgeFailed();
                if (r && r.ok !== false) ownRound = true;
            } catch {
                bridgeFailed();
            }
        },
        report: (s) => renderReport(s, ctx),
        phrase: (s) =>
            renderPhrase(s, {
                ...ctx,
                phraseUi: {
                    loop: phraseLoop,
                    pending: phrasePending,
                    confirm: phraseConfirm,
                    rebuild: phraseRebuild,
                    stopping: phraseStopping,
                    blocked: phraseBlocked(),
                    why: phraseBlockedReason(s),
                    detailsOpen: !!shell.regions.main.querySelector("[data-part='phrase-details'][open]"),
                    command: phraseCommand,
                    toggleLoop() {
                        phraseLoop = !phraseLoop;
                        renderAll();
                    },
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
        openPrep(id) {
            if (!state || !pages().includes(id)) return;
            forcePrep.add(id);
            go(id);
        },
        async retestSteps(steps) {
            if (!steps.length) return;
            // 报告和详情里的“重测”直接开始第一步：开不了时翻到接通页，那里写着为什么
            if (state && connectModel(state).blocked) {
                go("connect");
                return;
            }
            queue = steps.slice(1);
            retesting = true;
            armed = null;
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
            ctx.openPrep(r.step);
        },
        reportChange(kind) {
            return Promise.resolve()
                .then(() => bridge.reportChange(kind))
                .then(receipt)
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
            el("p", { class: "sc-modal__body", text: t(m.diag.b, names) }),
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

    // 开一步：接通观察在跑就先取消它（只取消一次：快照可能还没跟上）；刚叫停的那一步还在收尾时回 busy，稍等再试。
    // 这期间界面不再自动开接通观察
    async function startAfterObserving(command) {
        starting = true;
        try {
            let r;
            let cancelled = false;
            for (let i = 0; ; i++) {
                if (!cancelled && ownRound && stepRunning("connect")) {
                    cancelled = true;
                    await bridge.cancelStep();
                }
                r = await command();
                if (!(r && r.ok === false && r.reason === "busy") || i >= BUSY_RETRIES) return r;
                await wait(BUSY_RETRY_MS);
            }
        } finally {
            starting = false;
        }
    }

    // 接通观察：编辑器开着、没有步骤在跑、信号还不正常、宿主不在离线渲染时开一轮，在哪一页都一样，
    // 这样左栏的信号状态和接通页不会挂着关窗前的旧结果。开别的步骤之前先取消它（startAfterObserving）
    function syncObserver() {
        if (!state || observePending || starting) return;
        const offline = !!(state.device && state.device.offlineRender);
        if (Date.now() < refusedUntil || offline || (state.connect && state.connect.signalState === "ok")) return;
        if (STEP_IDS.some(stepRunning) || phraseRunning()) return;
        observePending = true;
        Promise.resolve()
            .then(() => bridge.startStep("connect"))
            .catch(() => null)
            .then((r) => {
                // busy：别处刚开了一步，等下一个快照再看；其余失败（还没准备好音频、离线渲染、验证宿主）隔一会儿再试，
                // 不弹提示：宿主可能先开编辑器、后起音频引擎
                if (!r || (r.ok === false && r.reason !== "busy")) {
                    refusedUntil = Date.now() + REFUSED_RETRY_MS;
                    setTimeout(syncObserver, REFUSED_RETRY_MS);
                } else if (r.ok !== false) ownRound = true;
                observePending = false;
                // 这期间快照可能已经到了（那时正在路上，没处理）：稍后再对一次
                setTimeout(syncObserver, BUSY_RETRY_MS);
            });
    }

    // ---- 渲染 ----
    // 接通观察一轮接一轮地跑：进度、次数和原始读数不上屏，连接页只显示信号判断与高频结论。
    // 签名里不放这些，免得每个快照都重画整页、丢掉焦点和滚动位置。“约 N 秒没有回调”的秒数只写在接通页上
    const without = (o, keys) => o && Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
    const signature = () =>
        JSON.stringify([
            view,
            shell.getLang(),
            [...forcePrep],
            state.micType,
            state.device,
            { ...connectModel(state), sec: view === "connect" ? connectModel(state).sec : 0 },
            view === "connect" ? voiceBandwidthMessage(state.connect?.bandwidth)?.key : null,
            without(state.steps, ["connect"]),
            without(state.results, view === PHRASE ? ["noSignal", "channels"] : ["noSignal", "channels", "phrase"]),
            state.bands,
            state.live && [state.live.claps, state.live.clapsNeeded, state.live.clapsMax],
            state.restored,
            view === PHRASE
                ? [
                      state.phrase,
                      without(phraseProgress(state.live), ["seconds"]),
                      phraseLoop,
                      phrasePending,
                      phraseConfirm,
                      phraseRebuild,
                      phraseStopping,
                      singleTakeFrom,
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
        syncObserver();
        const model = remoteModel(state, { justFinished: finished, after });
        shell.root.setAttribute("data-remote", model ? "1" : "0");
        remote.render(model, state.bands);
        if (model) {
            pagePending = true;
            return;
        }
        const sig = signature();
        if (!pagePending && sig === lastSig) {
            const countdown = view === PHRASE && shell.regions.main.querySelector("[data-part='phrase-countdown']");
            if (countdown) {
                const text = phraseCountdown(t, phraseProgress(state.live).seconds);
                if (countdown.textContent !== text) countdown.firstChild.data = text;
            }
            return;
        }
        pagePending = false;
        lastSig = sig;
        const active = document.activeElement;
        const activePhrase = view === PHRASE && active?.closest("[data-part='phrase-page']");
        const activePart = activePhrase ? active.dataset.part : null;
        const activeDetails = activePhrase && active.matches("summary");
        const phraseScroll = view === PHRASE ? shell.regions.main.querySelector(".phr")?.scrollTop : null;
        renderSteps(shell.regions.steps, state, view, ctx);
        const cur = renderStack(shell.regions.main, state, view, ctx, animFrom);
        const bandwidth =
            view === "connect" ? (cur.querySelector('[data-part="connect-bandwidth"]')?.textContent ?? "") : "";
        if (connectLive.textContent !== bandwidth) connectLive.textContent = bandwidth;
        const result = view === PHRASE && state.results?.phrase;
        const resultHeading = result && cur.querySelector("[data-part='phrase-result'] h3");
        const announcement = resultHeading
            ? JSON.stringify([state.phrase?.loopSeq, result.takeIndex, resultHeading.textContent])
            : "";
        if (announcement !== announced) {
            announced = announcement;
            phraseLive.textContent = resultHeading
                ? `${t("phrase.round", { n: result.takeIndex })} · ${resultHeading.textContent}`
                : "";
        }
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
            phraseLoop = s.phrase?.mode === "compare";
        }
        // 接通从进行中变成不在跑：那一轮（不管谁开的）已经结束
        const connectRunning = stepRunning("connect");
        if (connectWasRunning && !connectRunning) ownRound = false;
        connectWasRunning = connectRunning;
        meter.setState(s);
        detail.update(s);
        const ids = visibleSteps(s);
        // 接通观察不算测试：它开始、结束都不翻页、不挪焦点
        const running =
            ids.find((id) => id !== "connect" && s.steps && s.steps[id] && s.steps[id].status === "running") || null;
        if (running) {
            if (running !== prevRunning) {
                // 新的一轮：记下开始时的 runs。报告发起的重测停在准备页等开始的，开始的应当就是那一步，别的步骤开始了就不算
                runsAtStart = runsOf(s, running);
                cancelSent = false;
                if (armed && armed !== running) dropRetest();
                armed = null;
                head = null;
            }
            // 开始测试：翻到那一页，旧的成功屏作废
            clearTimeout(successTimer);
            finished = null;
            after = null;
            view = running;
            forcePrep.delete(running);
        } else if (prevRunning) {
            // 刚结束：做完了先显示成功屏，然后落在这一步的结果页（报告发起的重测去队列的下一步或回报告）；
            // 取消的不显示成功屏、重测队列到此为止，报告发起的回报告；作废的落在这一步的页面，那里写着原因
            const id = prevRunning;
            const end = runEnd(s, id, { runsAtStart, cancelSent });
            cancelSent = false;
            view = id;
            focusCur = true;
            if (end === "done") {
                finished = id;
                after = retesting ? afterRetest(queue, pages()) : null;
                clearTimeout(successTimer);
                successTimer = setTimeout(() => {
                    finished = null;
                    if (after === REPORT) {
                        view = REPORT;
                        dropRetest();
                    } else if (after) {
                        // 成功屏写的就是这一步：落在它的准备页，由用户自己点开始
                        queue = queue.slice(queue.indexOf(after) + 1);
                        forcePrep.add(after);
                        view = after;
                        armed = after;
                    }
                    if (after) focusCur = true;
                    after = null;
                    pagePending = true;
                    renderAll();
                }, SUCCESS_MS);
            } else {
                if (end === "cancelled" && retesting) view = REPORT;
                dropRetest();
            }
        }
        prevRunning = running;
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
        isBusy: () => modalOpen() || remote.shown,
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
        s.phrase?.status !== "running" &&
        !Object.entries(s.steps || {}).some(([id, x]) => id !== "connect" && x && x.status === "running");
    shell.onState((s) => {
        if (guideAuto || !guideWanted(s)) return;
        window.requestAnimationFrame(() => {
            if (!guideAuto && guideWanted(state) && guide.open()) guideAuto = true;
        });
    });
    // 报告是整页：从报告回前面的步骤只走步骤条，滚轮和翻页键不翻回去
    const idle = () => state && !remote.shown && !modalOpen() && !guide.isOpen() && view !== REPORT && view !== PHRASE;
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
            const scroll = e.target.closest?.(".stk__cur");
            if (scroll && scroll.scrollHeight > scroll.clientHeight + 1) {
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

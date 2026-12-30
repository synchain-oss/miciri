// SPDX-License-Identifier: GPL-3.0-or-later
//
// 流程页的纯逻辑：步骤表、各页面的数据模型。不碰 DOM，Node 里可以直接 import 做测试。
// 页面全部由快照推出，数值、档位边界、计数一律取自快照（bands、live、steps、results），这里没有阈值。
//
// 步骤表（STEPS、POSITION_PHASES）是流程的唯一编排数据：增减一个子步骤只改这里，组件不动。
// 位置步的“轻拍 3 次”就是 POSITION_PHASES 里独立的一行，删掉那一行，准备页、测试中视图和部分计数都跟着变。

import { hasOwn } from "../../shared/i18n.js";
import { decimal, fixed, integer, kHz, withUnit } from "../../shared/numfmt.js";
import { fmtDb, rateText } from "../meter/meter-core.js";
import { hasVoiceSpectrum, lowCutFrequency } from "./voice-spectrum.js";

/**
 * 叠卡里的六张卡，按先后；第七页是报告。指向（可选）紧跟在连接后面：它比的是四个方向的相对电平，要在调增益之前做，
 * 所以枚举的先后（桥契约的 ENUM_STEP_ID，工程与“回到上次页面”存的就是它）不是流程的先后，这里才是。
 */
export const STEP_IDS = ["connect", "direction", "gain", "quiet", "room", "position"];
export const REPORT = "report";
export const PHRASE = "phrase";
/** 词条里步骤名的键（词条沿用 pos、dir 的短名）。 */
export const STEP_KEY = {
    connect: "connect",
    gain: "gain",
    quiet: "quiet",
    room: "room",
    position: "pos",
    direction: "dir",
    report: "report",
    phrase: "phrase",
};
/**
 * 每步的准备页：图标、会测哪些项（词条键）、怎么做的几条（词条键）、右栏卡里的几句提醒（notes，可没有）。
 * 位置步的“怎么做”由 POSITION_PHASES 生成。
 * 左栏的“怎么做”已经占满了高度（法语的指向页多一条就把开始按钮挤出卡片），补充的句子一律放右栏的 notes。
 */
export const STEPS = {
    gain: {
        icon: "gain",
        items: ["flow.ms.tp", "flow.ms.clip", "flow.ms.target"],
        how: ["flow.pp.gain.1", "flow.pp.gain.2", "flow.pp.gain.3"],
        // 后面几步测的就是录音的位置：从增益起就要说清楚别动
        notes: ["flow.pp.stay"],
    },
    quiet: {
        icon: "quiet",
        items: ["flow.ms.snr", "flow.ms.hum", "flow.ms.dev"],
        how: ["flow.pp.quiet.1", "flow.pp.quiet.2", "flow.pp.quiet.3"],
    },
    room: {
        icon: "ripple",
        items: ["flow.ms.t20"],
        how: ["flow.pp.room.1", "flow.pp.room.2", "flow.pp.room.3"],
    },
    position: {
        icon: "pos",
        items: ["flow.ms.dr", "flow.ms.plosive", "flow.ms.sib", "flow.ms.mouth"],
        how: [],
    },
    direction: {
        icon: "dir",
        items: ["flow.ms.dir"],
        how: ["flow.pp.dir.1", "flow.pp.dir.2", "flow.pp.dir.3"],
        // 指向可选，又要在调增益之前做：声音太大或太小都会测不准；念不完也没关系，每个方向到时间自己停
        notes: ["flow.pp.dir.opt"],
    },
};
/** 方向步的方向数与转动提示；方向步在 live.rounds 里也会给出，这里只用来写准备页。 */
export const DIRECTION_COUNT = 4;
const DIRECTION_HINT = ["flow.rm.dir.d1", "flow.rm.dir.d2", "flow.rm.dir.d3", "flow.rm.dir.d4"];
/**
 * 方向的叫法：话筒哪一面朝你。开始时朝你的一面算正面，之后每次沿同一个方向再转四分之一圈，依次是侧面、背面、另一侧朝你；
 * 不写累计的角度（“转 270°”会被读成再转 270°）。按开始时的方向起第几个排，雷达、卡片、详情与方向步共用。
 */
export const DIR_NAMES = ["flow.dir.front", "flow.dir.side", "flow.dir.back", "flow.dir.other"];
/**
 * 录音顺序里第 i 个方向（0 起）的叫法：跟着录音的先后走，和测试中说的一致（第 1 个方向是正面朝你）。
 * 当前方向（currentIndex）不是第 1 个时也不重新数，只是雷达把它转到最上面。
 */
export const dirNameOf = (i) => DIR_NAMES[i] || null;
/** 别的方向更响时卡上的说明：确认了的直说哪一面更响；没确认的是第一遍的结果，差别小的说略响。 */
const OTHER_NOTE = {
    "maybe-reversed": "flow.cd.dir.other.confirmed",
    uncertain: "flow.cd.dir.other.first",
    "small-difference": "flow.cd.dir.other.small",
};

/**
 * 位置步的子步骤，按先后。`id` 对应桥契约的 ENUM_STEP_PHASE；`n` 是准备页写的次数或遍数（测试中以 live.rounds 为准）；
 * `aux` 决定测试中右下角写“第几部分”还是“第几遍”；`words` 是念的字表（词条键）；
 * `taps`：逐下数的轻拍。自动推进时按遍画点；手动分段时一直听、逐下给判定（live.taps），凑够 live.tapsNeeded 下有效就自己往下走。
 * `passage`：念的是一整段话（自然念），字号小一号才放得下。
 * 想删掉“轻拍 3 次”：删掉第一行即可，Session 不再发 soft-clap。
 */
export const POSITION_PHASES = [
    { id: "soft-clap", n: 3, how: "flow.pp.pos.soft-clap", cmd: "flow.rm.pos.clap", aux: "part", taps: true },
    {
        id: "plosive",
        n: 2,
        how: "flow.pp.pos.plosive",
        cmd: "flow.rm.pos.p",
        aux: "round",
        words: "flow.rm.words.p",
        list: "flow.pos.words.p",
    },
    {
        id: "sibilant",
        n: 2,
        how: "flow.pp.pos.sibilant",
        cmd: "flow.rm.pos.p",
        aux: "round",
        words: "flow.rm.words.s",
        list: "flow.pos.words.s",
    },
    {
        id: "natural",
        n: 1,
        how: "flow.pp.pos.natural",
        cmd: "flow.rm.pos.n",
        aux: "part",
        words: "flow.rm.natural",
        passage: true,
    },
];

// ---------------------------------------------------------------------------------------------------------------------
// 步骤状态

const statusOf = (state, id) => (state && state.steps && state.steps[id] ? state.steps[id].status : "idle");

/** 耳机麦没有方向步。 */
export function visibleSteps(state) {
    const headset = !!state && state.micType === "headset";
    return STEP_IDS.filter((id) => !(headset && id === "direction"));
}

/**
 * 步骤条与摘要卡用的五态：todo、current、done、stale、fail。current 由调用方按当前页覆盖。
 * 接通只看此刻的信号判断，不看步骤状态：接通观察每做完一轮都记 done，不管听到的是什么。
 * 信号正常或只是极低（琥珀，不挡“开始”）算通过；没收到音频、全零、几乎没有声音是 fail；还没听到声音是 todo。
 */
export function stepState(state, id) {
    if (id === "connect") {
        const m = connectModel(state);
        return m.redBlock ? "fail" : m.mode === "first" ? "todo" : "done";
    }
    const s = statusOf(state, id);
    if (s === "stale") return "stale";
    if (s === "invalid") return "fail";
    if (s === "done") return "done";
    return "todo";
}

// ---------------------------------------------------------------------------------------------------------------------
// 增益没过关：后面三步先锁住，已经测出的结果标存疑

/**
 * 增益为什么没过关，过关了返回 null：
 *   untested 没有增益结果（没测过，或作废了没留下结果）；stale 增益结果过期；clip 有数字削波或疑似削顶；
 *   low 过低（too-quiet）；high 过高（too-loud）。偏低（quiet）与偏高（loud）只提醒，不算没过关。
 * 削波排在档位前面：削了波的录音常常同时是 too-loud，说法与“去调增益”之后看到的结果都以削波为准。
 */
export function gainLock(state) {
    const g = state && state.results && state.results.gain;
    if (!g) return "untested";
    if (g.stale) return "stale";
    if (g.digitalClip || g.maybeFlatTop) return "clip";
    if (g.band === "too-quiet") return "low";
    if (g.band === "too-loud") return "high";
    return null;
}

/** 增益没过关时锁住“开始测”的步骤：它们的读数都建立在增益上。指向在增益之前做，接通与增益本身也不锁。 */
export const GAIN_LOCKED_STEPS = ["quiet", "room", "position"];

/**
 * “仍要继续”记的是哪一次增益结果：增益步做完过几次（runs，没做过是 0）的两倍，结果过期了再加 1。
 * 之后重测做完、或结果才过期（包括窗口关着时宿主换了采样率），这个数都会变，记下的自然不算数。
 */
export const gainMark = (state) => {
    const runs = state && state.steps && state.steps.gain && state.steps.gain.runs;
    const g = state && state.results && state.results.gain;
    return (Number.isInteger(runs) ? runs : 0) * 2 + (g && g.stale ? 1 : 0);
};

/**
 * 这一步的开始要不要先过警告页：返回原因（gainLock 的值），不用就是 null。
 * @param {number|null} ack 用户按“仍要继续”时的 gainMark；和现在的不是同一次就不算数
 */
export function stepGate(state, id, ack = null) {
    return GAIN_LOCKED_STEPS.includes(id) && ack !== gainMark(state) ? gainLock(state) : null;
}

/** 警告页与增益结果页的标题：没测过、过期各有一句，其余（过低、过高、削波）同一句。 */
export const gateTitle = (reason) =>
    reason === "untested" || reason === "stale" ? `flow.gate.t.${reason}` : "flow.gate.t";

/**
 * 警告用哪种颜色，警告页和结果页上的说明都按这里取：还没测、需要重测、增益后来调好了（before）只是缺一次测量，用琥珀；
 * 测出来不合格（过低、过高、削波，以及偏低 quiet）用红。报告顶部的说明不分，一律是红的。
 */
export const gateTone = (reason) => (["untested", "stale", "before"].includes(reason) ? "amber" : "red");

/** 增益结果的身份：gainMark 之外再看做完的时刻，宿主给了另一份工程、次数碰巧相同时也认得出换了结果。变了就清掉“仍要继续”。 */
export const gainIdentity = (state) =>
    JSON.stringify([gainMark(state), (state && state.steps && state.steps.gain && state.steps.gain.doneAtMs) || 0]);

/** 三步里结论要跟着增益存疑的区段：底噪、房混、D/R（喷麦、齿音、口水音、电流声、指向不标）。 */
const DOUBT_SECTION = { quiet: "noise", room: "reverb", position: "directRatio" };

/**
 * 这一步的结论为什么存疑，不存疑返回 null：
 *   gainLock 的值   现在的增益没过关，不管有没有按过“仍要继续”；
 *   "quiet"         增益偏低，只影响底噪：信噪比用的是增益步量到的人声电平；
 *   "before"        现在的增益合格了，但这一项是在增益没过关时测的（原生记在这一步上的 badGain，自己重测才清掉）。
 * 过期的写“已过期”；房混、D/R 要再测或读不出来时写“无法判断”，本来就没有结论，都不再标。底噪要再测时卡上仍写着档位，照标。
 */
export function gainDoubt(state, step) {
    const r = (state && state.results) || {};
    const own = r[DOUBT_SECTION[step]];
    if (!own || own.stale) return null;
    if (step !== "quiet" && own.reliability === "retest") return null;
    if (step === "room" && (own.gated || own.tMidSec === null || own.tMidSec === undefined)) return null;
    const lock = gainLock(state);
    if (lock) return lock;
    if (step === "quiet" && gainIsLow(r.gain)) return "quiet";
    return badGain(state, step) ? "before" : null;
}

/** 这一步现有的结果是不是在增益没过关时测的（对底噪还包括偏低）。旧的原生端没有这个字段，当作不是。 */
export const badGain = (state, step) => !!(state.steps && state.steps[step] && state.steps[step].badGain === true);

/** 有结论可以存疑的卡：过期、没有读数、“无法判断”的不算。 */
const canDoubt = (card) => !card.stale && !card.none && card.word !== "flow.w.unk";

/**
 * 报告与详情里存疑的卡：词换成“存疑”、灰色，卡底的可信度也写“存疑”；读数照常。带着结论的提示（D/R 的“靠近一点”）不再给。
 * 原因不写在卡上，报告顶部有一句说明。
 */
const doubted = (card, doubt) =>
    doubt && canDoubt(card)
        ? { ...card, word: "flow.w.doubt", tone: "gray", doubt: true, ...(card.tip ? { tip: null } : {}) }
        : card;

/**
 * 步骤自己的结果页上存疑的卡：结论词和读数照常写，只把整张卡变灰，卡底写“存疑：”加原因（doubtWhy，词条键）。
 * 带着结论的提示同样不给。
 * @param {string|null} why gainDoubt 给的原因；疑似削顶和增益卡一样说“可能削波”，不说成已经削波
 */
const doubtedOnPage = (state, card, why) =>
    why && canDoubt(card)
        ? {
              ...card,
              tone: "gray",
              doubt: true,
              doubtWhy: `flow.cf.doubt.${why === "clip" && !state.results.gain.digitalClip ? "flat" : why}`,
              ...(card.tip ? { tip: null } : {}),
          }
        : card;

/** 存疑的几项在句子里的叫法（词条键）；距离步存疑的只有 D/R。 */
const DOUBT_ITEM = { quiet: "flow.doubt.i.quiet", room: "flow.doubt.i.room", position: "flow.doubt.i.dr" };

/** 说明哪几步的结果存疑、该怎么办的一句。reason 是 gainDoubt 给的原因。 */
export const doubtLine = (reason, steps) => ({
    key: `flow.doubt.${["untested", "stale", "before"].includes(reason) ? reason : "bad"}`,
    vars: { items: { words: steps.map((id) => DOUBT_ITEM[id]) } },
});

/**
 * 三步的结果页上说明为什么存疑的那一句和它的颜色（tone）；偏低与过低时底噪页写明是哪一档，底噪自己过期了也写，
 * 因为要重测的仍是这两步。
 */
export function doubtNote(state, step) {
    const g = state.results && state.results.gain;
    if (step === "quiet" && gainIsLow(g)) {
        const tooLow = g.band === "too-quiet";
        return { key: tooLow ? "flow.qr.toolowgain" : "flow.qr.lowgain", tone: gateTone(tooLow ? "low" : "quiet") };
    }
    const why = gainDoubt(state, step);
    return why ? { ...doubtLine(why, [step]), tone: gateTone(why) } : null;
}

/** 一张卡此刻显示什么：接通页、准备页、测试中、结果页。 */
export function cardMode(state, id, forcePrep) {
    if (id === "connect") return "connect";
    const s = statusOf(state, id);
    if (s === "running") return "running";
    if (forcePrep) return "prep";
    return s === "idle" ? "prep" : "result";
}

/**
 * 指向可以不做：第一次进来，准备页之前要不要先显示说明这一步可选的提示卡。
 * 指向测过就不用（有结果、过期、作废、正在测都算）；看过一次也不用。用户点名要测指向的入口（报告的“去测试”、单项重测等）
 * 直接打开准备页，由 flow-main 同时记成看过。耳机麦没有这一步，轮不到它。
 * @param {boolean} seen 看过提示卡，或已经打开过指向的准备页
 */
export function dirIntro(state, id, seen) {
    return (
        id === "direction" &&
        !seen &&
        statusOf(state, id) === "idle" &&
        !(state && state.results && state.results.direction)
    );
}

/**
 * 打开窗口时落在哪一页：接通没通过、或者后面的步骤一个都没做过，是接通页；否则第一个没做完的步骤。
 * 指向是可选的：没测过不算没做完，别把窗口停在它上面；做了但过期、作废的才算。
 */
export function initialView(state) {
    const ids = visibleSteps(state);
    const running = ids.find((id) => statusOf(state, id) === "running");
    if (running) return running;
    if (stepState(state, "connect") !== "done") return "connect";
    if (ids.every((id) => id === "connect" || stepState(state, id) === "todo")) return "connect";
    const pending = (id) =>
        id !== "connect" && stepState(state, id) !== "done" && !(id === "direction" && stepState(state, id) === "todo");
    return ids.find(pending) || ids[ids.length - 1];
}

/** 相邻的页：dir 为 1 或 −1；越界返回 null。最后一页的下一页是报告。 */
export function neighbour(state, view, dir) {
    const pages = [...visibleSteps(state), REPORT];
    const i = pages.indexOf(view);
    const j = i + dir;
    return i < 0 || j < 0 || j >= pages.length ? null : pages[j];
}

/**
 * 从报告发起的重测做完一步、停在这一步的结果页之后，继续按钮去哪：队列里第一个还在步骤条上的步骤（落在它的准备页），
 * 没有了就回报告。
 */
export function afterRetest(queue, pages) {
    return queue.find((id) => id !== REPORT && pages.includes(id)) || REPORT;
}

/**
 * 重开窗口：由处理器带回来的 nav（页面级位置，见 docs/contracts/BRIDGE.md）算出首屏和“从报告发起的重测”的去处。
 * 返回 { view, retest, queue, armed, prep, hold }：prep 为真时这一页要显示准备页（停着等用户点开始的那一页）；
 * hold 为真时这一页是刚重测完的结果页，上面的继续按钮还在（去队列的下一步，或回报告）。
 *
 * - 快照里没有 nav 这个字段（旧的原生端）：照旧按结果挑首屏（initialView），没有重测。
 * - nav 写坏了（不是对象）、nav.page 不认识，或这一页现在没有（耳机麦没有方向）：接通页，重测的去处（队列、等开始）
 *   一并作废。坏值不当错误，回到起点。
 * - 有一步在跑（窗口关着时它在后台继续跑）：首屏是这一步，接通观察不算。这一步就是 nav 记的那一页时，从报告发起的重测
 *   接着算（队列照旧，做完停在这一步的结果页）；不是，说明重测的上下文已经过去，不恢复。
 * - 没有步骤在跑、nav 记着从报告发起的重测：
 *     停在准备页等开始（armed）：回到那一页的准备页，队列照旧；
 *     否则这一步做完了（窗口关着时在后台做完，或成功屏还没走完、停在结果页等继续时关了窗）：落在这一步的结果页，
 *     队列照旧，继续按钮还在（hold）；
 *     这一步没做完（作废等）：停在这一页，不再算重测，那一页写着原因。
 *   报告页上的重测（刚点了重测、第一步还没开始）不恢复。
 * @param {object} state 首份快照
 * @param {object|null|undefined} nav 快照里的 nav
 * @returns {{view: string, retest: boolean, queue: string[], armed: string|null, prep: boolean, hold: boolean, gainAck: number|null, dirSeen: boolean}}
 */
export function restoreNav(state, nav) {
    // “仍要继续”按过没有与停在哪一页无关，页面作废时照样带回来；旧的原生端没有这个字段，坏值也当没按过
    const gainAck = nav && Number.isInteger(nav.gainAck) && nav.gainAck >= 0 ? nav.gainAck : null;
    // 指向的提示卡看过没有也一样
    const dirSeen = !!nav && nav.dirSeen === true;
    const kept = { gainAck, dirSeen };
    const plain = (view) => ({ view, retest: false, queue: [], armed: null, prep: false, hold: false, ...kept });
    if (nav === undefined) return plain(initialView(state));
    const ids = visibleSteps(state);
    const pages = [...ids, REPORT, PHRASE];
    const sound = !!nav && typeof nav === "object" && !Array.isArray(nav);
    const pageKnown = sound && typeof nav.page === "string" && pages.includes(nav.page);
    const page = pageKnown ? nav.page : "connect";
    const running = ids.find((id) => statusOf(state, id) === "running") || null;
    // 重测的上下文：只在 nav 自己是一致的时才信（页面是步骤页；队列是数组，里面是互不相同、不含接通和当前页的步骤名）。
    // 写坏了的不修补，整个重测的去处作废，只留页面；队列里的步骤此刻不在步骤条上（比如换成了耳机麦、没有方向）则跳过它
    const queueOk = (q) =>
        Array.isArray(q) &&
        q.every((id, i) => STEP_IDS.includes(id) && id !== "connect" && id !== page && q.indexOf(id) === i);
    // 接通页可能记着 done，但接通观察从不进重测队列，不能据此恢复继续按钮；无效页面回退到接通页时也一样
    const retest =
        pageKnown &&
        nav.retest === true &&
        page !== "connect" &&
        page !== REPORT &&
        page !== PHRASE &&
        queueOk(nav.queue);
    const queue = retest ? nav.queue.filter((id) => pages.includes(id)) : [];
    if (running)
        return retest && page === running
            ? { view: running, retest: true, queue, armed: null, prep: false, hold: false, ...kept }
            : plain(running);
    if (!retest) return plain(page);
    if (nav.armed === true) return { view: page, retest: true, queue, armed: page, prep: true, hold: false, ...kept };
    if (statusOf(state, page) !== "done") return plain(page);
    return { view: page, retest: true, queue, armed: null, prep: false, hold: true, ...kept };
}

/** 页面此刻的导航状态，换成 setNav 的参数：队列只留步骤页上还会去的几步。 */
export function navPayload({ view, retesting, queue, armed, gainAck = null, dirSeen = false }) {
    // 接通观察可以切换当前页，但它不是重测的一步，上报时也不能带上重测的去处
    const retest = !!retesting && view !== "connect" && view !== REPORT && view !== PHRASE;
    return {
        page: view,
        retest,
        queue: retest
            ? queue.filter(
                  (id, i) => id !== view && id !== "connect" && STEP_IDS.includes(id) && queue.indexOf(id) === i,
              )
            : [],
        armed: retest && armed === view,
        gainAck,
        dirSeen,
    };
}

/**
 * 一轮测试停下来以后算哪一种：done（做完了，显示成功屏）、cancelled（取消了）、stopped（作废，或做完时又报了改动、
 * 结果仍是过期的：落在这一步的页面，由那一页说明）。
 *
 * 不能只看“停下来时是不是 done”：原生取消时把这一步恢复成开始前的状态（桥契约 cancelStep），做过的步骤取消后
 * 仍是 done，只看状态会把取消当成完成，显示假的成功屏，重测队列还会往下一步走。所以取消有两条判据，任一成立就算：
 *   ① 界面为这一轮发过 cancelStep（cancelSent）。原生那边这一步恰好同时收完、取消成了空操作时也算取消：
 *      用户点的是“取消”，不该看到“这一步完成了”，也不该被带去队列的下一步；新结果照样在页面和报告上。
 *   ② runs 没有加 1（runsAtStart 是这一轮开始时快照里的 runs；契约：runs 只数做完的，作废、取消都不加）。
 *      这一条也认得出别处发的取消（宿主测试的探针）。作废时 runs 同样不加，状态是 invalid，单独算 stopped。
 *      旧的原生端快照里没有 runs 时只靠 ①。
 * @param {object} state 停下来之后的快照
 * @param {string} id 停下来的那一步
 * @param {{runsAtStart?: number|null, cancelSent?: boolean}} [o]
 * @returns {"done"|"cancelled"|"stopped"}
 */
export function runEnd(state, id, o = {}) {
    const step = (state && state.steps && state.steps[id]) || {};
    const status = step.status || "idle";
    const known = Number.isInteger(o.runsAtStart) && Number.isInteger(step.runs);
    const advanced = known && step.runs > o.runsAtStart;
    if (o.cancelSent || (known && !advanced && status !== "invalid")) return "cancelled";
    return status === "done" ? "done" : "stopped";
}

// end 是 runEnd 给出的非成功结局。全零停测也算 cancelled。没做完就停下（全零停测或作废）时接通诊断是红色的，
// 去连接页看诊断；只有界面主动取消才跳过红色诊断。
export function stoppedView(state, id, { end, cancelSent, retesting }) {
    if (!cancelSent && connectModel(state).redBlock) return "connect";
    return end === "cancelled" && retesting ? REPORT : id;
}

// ---------------------------------------------------------------------------------------------------------------------
// 档位词（词条键）

const GAIN_WORD = {
    "too-quiet": "flow.w.toolow",
    quiet: "flow.w.low",
    good: "flow.w.fit",
    loud: "flow.w.hot",
    "too-loud": "flow.w.over",
};
const NOISE_WORD = { bad: "flow.w.snr.bad", fair: "flow.w.snr.mid", good: "flow.w.snr.good" };
const REVERB_WORD = {
    dry: "flow.w.dry",
    normal: "flow.w.normal",
    boomy: "flow.w.mixed",
    "very-boomy": "flow.w.verymixed",
};
const DIR_WORD = {
    best: "flow.w.d.ok",
    "maybe-reversed": "flow.w.d.flipped",
    "small-difference": "flow.w.d.flat",
    uncertain: "flow.w.d.unsure",
};
const HUM_WORD = { hum: "flow.w.hum", buzz: "flow.w.buzz", whistle: "flow.w.whine" };

export const gainWord = (g) =>
    g.digitalClip ? "flow.w.clipped" : g.maybeFlatTop ? "flow.w.clip.maybe" : GAIN_WORD[g.band] || "flow.w.untested";
export const noiseWord = (n) => NOISE_WORD[n.band] || "flow.w.untested";
/** 原生给 hum 和 buzz 都会标轻微（见 RESULT.md）：只高出门槛一点，或电平很低。两种都用轻微的词和说明；啸叫没有轻微。 */
const humIsSlight = (h) => h.slight && (h.kind === "hum" || h.kind === "buzz");
export const humWord = (h) =>
    h.kind === "none" ? "flow.w.none" : humIsSlight(h) ? "flow.w.hum.weak" : HUM_WORD[h.kind] || "flow.w.none";
export const reverbWord = (r) => (r.gated ? "flow.w.unk" : REVERB_WORD[r.band] || "flow.w.untested");
/**
 * D/R、喷麦、齿音、口水音分三档：severity 的 light、moderate、heavy 就是“优秀、一般、较差”，颜色用原生给的 tone。
 * 档界是经验值，不是标准。比不了（D/R 只有下限且低于优秀的线、齿音没法和元音比）时原生写 graded: false，词是“未分档”；
 * 要再测的结果没有结论，词是“无法判断”。
 */
export const UNGRADED_WORD = "flow.w.ungraded";
const VOICE_WORD = { light: "flow.w.v.good", moderate: "flow.w.v.fair", heavy: "flow.w.v.poor" };
export const voiceWord = (r) =>
    r.reliability === "retest"
        ? "flow.w.unk"
        : r.graded === false || !hasOwn(VOICE_WORD, r.severity)
          ? UNGRADED_WORD
          : VOICE_WORD[r.severity];
/**
 * 指向的电平保护：录音削波、或朝向正面那一遍声音太小时，原生不比四个方向，给“无法得出结论”和这两个再测原因。
 * 返回卡上写的原因（词条键），不是这两种就是 null。
 */
const DIR_GUARD = { clipped: "flow.cf.why.clipped", "too-quiet": "flow.cf.why.quiet" };
export const directionGuard = (d) => (d && d.reliability === "retest" && DIR_GUARD[d.retestReason]) || null;
export const dirWord = (d) => (directionGuard(d) ? "flow.w.unk" : DIR_WORD[d.kind] || "flow.w.untested");

/** 被分析的那一路：单声道取 L。 */
export const laneOf = (state) =>
    state.device && state.device.layout === "stereo" && state.connect && state.connect.analysedChannel === "right"
        ? "R"
        : "L";
export const truePeak = (state, g) => g[`truePeakDbfs${laneOf(state)}`];

// ---------------------------------------------------------------------------------------------------------------------
// 摘要卡（叠卡上下露出的那一张）

/** @returns {Array<{key: string, vars?: object}>} 一张摘要卡里依次排的词条（用“·”隔开） */
export function peekSegments(state, id) {
    if (id === REPORT) return [{ key: "flow.stk.report" }];
    if (id === "connect") {
        // 连接的摘要跟着信号判断：有诊断写诊断的标题，还没测过写“未测试”，只有正常时写“信号正常”
        const m = connectModel(state);
        if (m.diag && !m.ok) return [{ key: m.diag.t }];
        if (m.mode === "first") return [{ key: "flow.w.untested" }];
        const dev = state.device || {};
        return [
            {
                key: "flow.sum.connect",
                vars: {
                    ch: { word: dev.layout === "stereo" ? "meter.in.ch.st" : "meter.in.ch.mono" },
                    sr: rateText(dev.sampleRate || 0),
                },
            },
        ];
    }
    const st = stepState(state, id);
    if (st === "stale") return [{ key: "flow.cf.stale" }];
    if (st === "fail") return [{ key: "flow.sum.fail" }];
    const r = (state && state.results) || {};
    if (st === "done") {
        if (id === "gain" && r.gain)
            return [
                { key: "flow.sum.gain", vars: { w: { word: gainWord(r.gain) }, v: fmtDb(truePeak(state, r.gain)) } },
            ];
        // 存疑的照常写结论词和读数，紧跟着写“存疑”（写在电流声前面：存疑的不是电流声）
        const doubt = gainDoubt(state, id) ? ".doubt" : "";
        if (id === "quiet" && r.noise)
            return [
                {
                    key: `flow.sum.quiet${doubt}`,
                    vars: {
                        w: { word: noiseWord(r.noise) },
                        v: fmtDb(r.noise.snrDb),
                        h: fmtDb(r.hum ? r.hum.overFloorDb : 0),
                    },
                },
            ];
        if (id === "room" && r.reverb)
            return [
                Number.isFinite(r.reverb.tMidSec)
                    ? {
                          key: `flow.sum.room${doubt}`,
                          vars: { w: { word: reverbWord(r.reverb) }, v: fixed(r.reverb.tMidSec, 2) },
                      }
                    : { key: "flow.w.unk" },
            ];
        if (id === "position" && r.directRatio) {
            // 摘要里只写四项的读数（档位在卡上）；齿音写卡上的主数字（比元音，比不了时是一个频段的电平）
            const sb = r.sibilance;
            return [
                { key: `flow.sum.dr${doubt}`, vars: { n: signed(r.directRatio.drDb) } },
                r.plosive && { key: "flow.sum.plosive", vars: { n: signed(r.plosive.worstRatioDb) } },
                sb &&
                    (sibVowel(sb)
                        ? { key: "flow.sum.sib", vars: { n: signed(sb.highOverVowelDb) } }
                        : {
                              key: "flow.sum.sib.lv",
                              vars: { n: signed(sb.highBandDisabled ? sb.midHighDb : sb.highDb) },
                          }),
                r.click && { key: "flow.sum.mouth", vars: { n: String(Math.round(r.click.perMinute)) } },
            ].filter(Boolean);
        }
        // 卡上已有步骤名“指向”，这里只写结论
        if (id === "direction" && r.direction) return [{ key: dirWord(r.direction) }];
    }
    return [{ key: "flow.w.untested" }];
}

/** 数字格式：带正负号，负号用 U+2212；小数点随界面语言。 */
export function signed(v, digits = 1) {
    const s = Math.abs(v).toFixed(digits);
    return decimal((v < 0 && Number(s) !== 0 ? "−" : "+") + s);
}

// ---------------------------------------------------------------------------------------------------------------------
// 接通与无信号诊断

/** 诊断表：tone、图标、标题与正文词条、“插件看到的”两行（标签词条、值词条）。 */
const DIAG = {
    nocb: {
        tone: "red",
        icon: "alert",
        t: "flow.dg.nocb.t",
        b: "flow.dg.nocb.b",
        seen: [["flow.dg.l.cb", "flow.dg.v.none2s"]],
    },
    zero: {
        tone: "red",
        icon: "alert",
        t: "flow.dg.zero.t",
        b: "flow.dg.zero.b",
        seen: [
            ["flow.dg.l.cb", "flow.dg.v.normal"],
            ["flow.dg.l.smp", "flow.dg.v.zero"],
        ],
    },
    zero2: {
        tone: "red",
        icon: "alert",
        t: "flow.dg.zero2.t",
        b: "flow.dg.zero2.b",
        seen: [
            ["flow.dg.l.cb", "flow.dg.v.normal"],
            ["flow.dg.l.smp", "flow.dg.v.zero2"],
        ],
    },
    // 收到的不是零，但整轮最响也低到不算信号：和全零同一个标题，一样锁住；也可能只是没人说话，所以正文请用户重测
    near: {
        tone: "red",
        icon: "alert",
        t: "flow.dg.zero.t",
        b: "flow.dg.near.b",
        seen: [
            ["flow.dg.l.cb", "flow.dg.v.normal"],
            ["flow.dg.l.lvl", "flow.dg.v.nosig"],
        ],
    },
    // 上次检测是上面几种红色之一，电平表上现在有声音：不替用户下结论，请重新检测；测过之前不能往下走
    back: {
        tone: "amber",
        icon: "info",
        t: "flow.dg.back.t",
        b: "flow.dg.back.b",
        seen: [
            ["flow.dg.l.cb", "flow.dg.v.normal"],
            ["flow.dg.l.sig", "flow.dg.v.sig"],
        ],
    },
    lownoise: {
        tone: "amber",
        icon: "info",
        t: "flow.dg.low.t",
        b: "flow.dg.low.b",
        seen: [
            ["flow.dg.l.cb", "flow.dg.v.normal"],
            ["flow.dg.l.lvl", "flow.dg.v.low"],
        ],
    },
    st1: { tone: "amber", icon: "info", t: "flow.dg.st1.t", b: "flow.dg.st1.b", seen: "channels" },
    st1fl: { tone: "amber", icon: "info", t: "flow.dg.st1.t", b: "flow.dg.st1fl.b", seen: "channels", host: true },
    dom: { tone: "amber", icon: "info", t: "flow.dg.dom.t", b: "flow.dg.dom.b", seen: "channels" },
    anti: { tone: "amber", icon: "info", t: "flow.dg.anti.t", b: "flow.dg.anti.b", seen: "channels" },
    same: { tone: "amber", icon: "info", t: "flow.dg.same.t", b: "flow.dg.same.b", seen: "channels", dismiss: true },
};
const PROMPT_MODE = {
    "one-silent": "st1",
    "one-silent-host": "st1fl",
    "one-dominant": "dom",
    antiphase: "anti",
    identical: "same",
};
const SIGNAL_MODE = {
    "no-callback": "nocb",
    "all-zero-from-start": "zero",
    "all-zero-after-signal": "zero2",
    "very-low-noise": "lownoise",
    "near-silence": "near",
};
/** 声道行的值词条：按每一路的判定。 */
const CHANNEL_VALUE = {
    signal: "flow.dg.v.sig",
    "floor-only": "flow.dg.v.floor",
    silent: "flow.dg.v.nosig",
    "same-as-left": "flow.dg.v.same",
    "inverted-from-left": "flow.dg.v.anti",
    unknown: "flow.dg.v.nosig",
};

/**
 * 接通页的数据。heard 是电平表上现在有声音（meter-core 的 liveSound）：只把红色诊断的页面换成“请重新检测”，
 * redBlock 与 blocked 照旧按上次检测算，步骤条、摘要卡和各步的开始按钮都不受影响。
 * @returns {{mode: string, diag: object|null, ok: boolean, stereo: boolean, blocked: boolean, offline: boolean, seen: Array, lane: string, other: string}}
 */
export function connectModel(state, heard = false) {
    const c = state.connect || {};
    const stereo = !!state.device && state.device.layout === "stereo";
    let mode;
    if (SIGNAL_MODE[c.signalState]) mode = SIGNAL_MODE[c.signalState];
    else if (c.signalState !== "ok") mode = "first";
    else {
        mode = (stereo && PROMPT_MODE[c.channelPrompt]) || "ok";
        if (mode === "same" && c.channelPromptDismissed) mode = "ok";
    }
    const redBlock = DIAG[mode]?.tone === "red";
    if (redBlock && heard) mode = "back";
    const diag = DIAG[mode] || null;
    const offline = !!(state.device && state.device.offlineRender);
    const lane = laneOf(state);
    const rows = !diag
        ? []
        : diag.seen === "channels"
          ? [
                ["flow.dg.l.L", CHANNEL_VALUE[c.channelStatusL] || "flow.dg.v.nosig"],
                ["flow.dg.l.R", CHANNEL_VALUE[c.channelStatusR] || "flow.dg.v.nosig"],
            ]
          : diag.seen;
    return {
        mode,
        diag,
        ok: mode === "ok" || mode === "same",
        stereo,
        blocked: redBlock || mode === "first" || offline,
        redBlock,
        offline,
        seen: rows,
        // 说明正文里的声道名：有声音（或较响）的那一路，和另一路
        lane: lane === "R" ? "right" : "left",
        other: lane === "R" ? "left" : "right",
        sec: Math.max(1, Math.round(c.callbackAgeSec || 0)),
    };
}

/** 流程页横幅：宿主离线渲染、采样率变化和设备处理。 */
export function bannersFor(state, view) {
    if (view === REPORT) return [];
    const out = [];
    if (state.device && state.device.offlineRender) out.push({ tone: "amber", icon: "alert", key: "flow.bn.offline" });
    if (STEP_IDS.some((id) => state.steps && state.steps[id] && state.steps[id].invalidReason === "rate-changed"))
        out.push({ tone: "amber", icon: "alert", key: "flow.bn.sr" });
    const dev = state.results && state.results.deviceProcessing;
    if (view === "quiet" && dev?.detected)
        out.push({ tone: "amber", icon: "alert", key: "flow.bn.device", vars: { ms: Math.round(dev.longestZeroMs) } });
    return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// 准备页

const NEEDS_BANDS = new Set(["flow.ms.target"]);

/** @returns {{steps: object[], items: string[], icon: string, sec: number, words: object, vars: object}} */
export function prepModel(state, id) {
    const def = STEPS[id];
    const live = state.live || {};
    const step = (state.steps && state.steps[id]) || {};
    const how =
        id === "position"
            ? POSITION_PHASES.map((p) => ({ key: p.how, vars: { n: p.n }, list: p.list || null }))
            : def.how.map((key) => ({ key }));
    return {
        icon: def.icon,
        // 要用 bands 里的数才写得出来的条目：旧的原生端没有 bands 时整条不显示，不留“undefined”
        items: def.items.filter((key) => state.bands || !NEEDS_BANDS.has(key)),
        how,
        notes: def.notes || [],
        // 位置步写“推荐距离”（静态建议）；耳机麦没有，其余步骤也没有
        rec: id === "position" ? recDistance(state) : null,
        sec: Math.round(step.durationSec || 0),
        vars: {
            sec: Math.round(step.durationSec || 0),
            need: live.clapsNeeded,
            max: live.clapsMax,
            parts: POSITION_PHASES.length,
            dirs: DIRECTION_COUNT,
            others: DIRECTION_COUNT - 1,
            lo: state.bands && state.bands.tpQuietDbfs,
            hi: state.bands && state.bands.tpLoudDbfs,
        },
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// 测试中（远距离模式）

const CLAP_SLOT = { valid: "valid", "too-soft": "soft", noisy: "noisy", truncated: "gate" };
const TAP_SLOT = { valid: "valid", clipped: "clip", unmeasured: "miss" };
/** 一行最多几个槽位（和房间步的 clapsMax 一样多）；轻拍多了只留最近的几下。 */
const SLOTS_MAX = 8;
const RESTART = "flow.rm.restart";
/** 还差什么才能点“结束”：live.need 到词条键（数字是 needLeft 向上取整）。 */
const NEED_KEY = {
    seconds: "flow.rm.need.seconds",
    "voice-seconds": "flow.rm.need.voice",
    syllables: "flow.rm.need.syllables",
};

/**
 * 这一段是不是由用户开始与结束（手动分段）：待开始，或者这一段有最低量。
 * 自动推进的原生端（宿主测试的探针、旧版本）need 是 none，界面照旧只有倒计时和“取消”。
 */
export const manualPhase = (live) => !!live && (live.waiting === true || (!!live.need && live.need !== "none"));

/**
 * 测试中视图的数据；没有步骤在跑且没有刚完成的步骤时返回 null。
 * 手动分段时多两样：待开始（live.waiting）给 go（大的“开始”），不倒数；进行中给 end（“结束”，收够最低量 canEnd 才能按）
 * 和 need（还差什么，或者“够了”）。
 * 成功屏的“下一步”一般是步骤条上的下一页；从报告发起的重测由调用方给 toResult：成功屏之后停在这一步自己的结果页，
 * 屏上写的就是界面接下来真的会去的地方。
 * @param {object} state
 * @param {{justFinished?: string|null, toResult?: boolean}} [o] 刚完成的步骤（界面短暂显示成功屏）、是不是接着看这一步的结果
 */
export function remoteModel(state, o = {}) {
    const ids = visibleSteps(state);
    const running = ids.find((id) => statusOf(state, id) === "running") || (o.connectStarting ? "connect" : null);
    if (o.justFinished === "connect" || o.justFinished === PHRASE) return null;
    // 契约：快照里没有 bands 或 live（旧的原生端）就不进测试中视图，由准备页兜底
    if (!state.bands || !state.live) return null;
    const live = state.live;
    if (!running && state.phrase?.status === "running" && !o.phraseStopping) {
        const mode = state.phrase.mode === "compare" ? "compare" : "reference";
        const round = live.round || 1;
        const rounds = mode === "reference" ? live.rounds || 2 : 0;
        return {
            step: PHRASE,
            struct: `phrase:${mode}`,
            tone: "violet",
            eyebrow: { key: "flow.step.phrase" },
            cmd: { key: mode === "reference" ? "phrase.rm.cmd.ref" : "phrase.rm.cmd.check" },
            words: "phrase.sentence",
            keep: { key: mode === "reference" ? "phrase.rm.ref-hint" : "phrase.rm.check-hint" },
            aux: rounds
                ? { key: "phrase.round-of", vars: { n: round, total: rounds } }
                : { key: "phrase.round", vars: { n: round } },
            bar: true,
            zone: false,
            count: null,
            end: { can: live.canEnd === true, key: "phrase.end" },
            stop: mode === "compare",
        };
    }
    if (!running) {
        if (!o.justFinished) return null;
        const next = neighbour(state, o.justFinished, 1);
        return {
            struct: "success",
            tone: "green",
            step: o.justFinished,
            icon: "check",
            cmd: { key: "flow.rm.ok" },
            // 从报告发起的重测：成功屏之后落在这一步自己的结果页，写的就是这个去处；照常的流程写步骤条上的下一页
            sub: o.toResult
                ? { key: "flow.rm.result" }
                : { key: "flow.rm.next", vars: { name: { word: `flow.step.${STEP_KEY[next || REPORT]}` } } },
            bar: false,
        };
    }
    const step = state.steps[running];
    const stepNo = ids.indexOf(running) + 1;
    // 连接步在点按钮到首份 running 快照之间的过渡态用 durationSec 与 0，避免闪出上一轮结束时的 0 秒
    const usePhase = running !== "connect" && live.phaseDurationSec > 0;
    const total = usePhase ? live.phaseDurationSec : step.durationSec > 0 ? step.durationSec : live.phaseDurationSec;
    const elapsed = usePhase ? live.phaseElapsedSec : statusOf(state, running) === "running" ? step.progressSec : 0;
    const count = total > 0 ? Math.max(0, Math.ceil(total - elapsed)) : null;
    const m = { step: running, stepNo, count, tone: "violet", bar: true, zone: running === "gain" };
    const manual = manualPhase(live);
    const notice = statusOf(state, running) === "running" ? live.notice : "none";
    if (notice && notice !== "none" && notice !== "success") {
        m.tone = "red";
        m.count = Math.max(0, Math.round(live.noticeSec || 0));
        const redo = { key: RESTART, vars: { n: m.count } };
        if (live.waiting) {
            // 手动分段：这一段已退回待开始，不倒数，提示留到用户再点“开始”
            m.count = null;
            redo.key = "flow.rm.wait.redo";
            m.go = true;
        }
        const BY = {
            spoiled: { cmd: "flow.rm.redo", sub: "flow.rm.quiet.spoiled" },
            "clap-clipped": { cmd: "flow.rm.clap.soft", sub: "flow.rm.clap.clipped" },
            "too-quiet": { cmd: "flow.rm.again", sub: "flow.rm.plosive.quiet" },
            gated: { cmd: "flow.rm.room.void", sub: "flow.rm.room.gated" },
            redo: { cmd: "flow.rm.redo.gen", sub: null },
            // 轻拍到上限有效的还不够、又不是削波刷掉的（手动分段才有）：原生给的是通用的 redo
            fewTaps: { cmd: "flow.rm.clap.again", sub: "flow.rm.clap.few" },
        };
        const by =
            (notice === "redo" && running === "position" && tapsPhase(live) ? BY.fewTaps : BY[notice]) || BY.redo;
        m.struct = `notice:${notice}${live.waiting ? ":wait" : ""}`;
        m.cmd = { key: by.cmd };
        m.sub = by.sub ? { key: by.sub } : null;
        m.sub2 = redo;
        if (notice === "gated") m.slots = clapSlots(live);
        return m;
    }
    m.struct = `${running}:${running === "connect" ? "none" : live.phase}`;
    if (running === "connect")
        Object.assign(m, {
            cmd: { key: "flow.rm.connect.cmd" },
            words: "flow.cn.sentence",
            sub: { key: "flow.rm.connect.sub" },
        });
    else if (running === "gain")
        // 大字例子（做法同方向步的“一 二 三 四 五”）加一行小字：用户不知道发什么声时可以照着喊，也可以唱或读自己的
        Object.assign(m, {
            cmd: { key: "flow.rm.gain.cmd" },
            words: "flow.rm.gain.eg",
            keep: { key: "flow.rm.gain.also" },
            sub: { key: "flow.rm.gain.sub" },
        });
    else if (running === "quiet")
        Object.assign(m, { cmd: { key: "flow.rm.quiet.cmd" }, sub: { key: "flow.rm.quiet.sub" } });
    else if (running === "room") {
        const valid = (live.claps || []).filter((c) => c === "valid").length;
        Object.assign(m, {
            cmd: { key: "flow.rm.room.cmd" },
            sub: { key: "flow.rm.room.sub" },
            slots: clapSlots(live),
            // 手动分段时由 need 写“有效几下 / clapsNeeded”（见 countedPart），凑够就自动收尾
            aux: manual ? null : { key: "flow.rm.need", vars: { n: Math.max(0, live.clapsNeeded - valid) } },
        });
    } else if (running === "position") {
        const at = POSITION_PHASES.findIndex((p) => p.id === live.phase);
        const p = POSITION_PHASES[at < 0 ? 0 : at];
        // 手动分段时每个部分是一段（字表的几遍一口气念完、几下轻拍一起拍），只写第几部分，不画遍数的点
        const byPart = manual || p.aux === "part";
        const auxVars = byPart ? { n: at + 1, total: POSITION_PHASES.length } : { n: live.round, total: live.rounds };
        const taps = manual && !!p.taps && Array.isArray(live.taps);
        Object.assign(m, {
            cmd: {
                key: p.cmd,
                vars: {
                    n: manual ? (taps && live.tapsNeeded) || p.n : live.rounds,
                    sec: Math.round(live.phaseDurationSec),
                },
            },
            words: p.words || null,
            wordsKind: p.passage ? "passage" : null,
            aux: { key: byPart ? "flow.rm.part" : "flow.rm.round", vars: auxVars },
        });
        if (p.taps && !manual) m.dots = { total: live.rounds, on: Math.max(0, live.round - 1), cur: live.round };
        // 手动分段的轻拍：每一下都有反馈（有效、拍轻一点、没量出），待开始时先画出要凑的几下
        if (taps) Object.assign(m, { slots: tapSlots(live), slotsKind: "taps" });
    } else if (running === "direction") {
        // 收完停住（手动分段）：四个方向或确认的两遍都念完了，等用户“完成”或“重测最后一个”，不倒数、不画电平条
        if (live.held === true) {
            Object.assign(m, {
                struct: `direction:${live.phase}:held`,
                cmd: { key: live.phase === "confirm" ? "flow.rm.dir.held.confirm" : "flow.rm.dir.held" },
                sub: { key: "flow.rm.dir.held.sub" },
                count: null,
                bar: false,
                finish: true,
                redo: true,
            });
            m.dots = { total: live.rounds, on: live.rounds, cur: 0 };
            return m;
        }
        // 回到上一个、重测最后一个：只说要哪一面朝你，不说怎么转（按下时可能已经转过了）。开始以后也只说哪一面朝你、
        // 念几秒：已经转好了，转动的说法只留在待开始（念的时候还写“再转四分之一圈”，会被读成要再转）。
        // 自动推进（宿主测试的探针）没有待开始，各段首尾相接，转动的说法只能写在念的这一页，照旧用
        const again = live.again === "back" || live.again === "redo" ? live.again : null;
        const here = { word: dirNameOf(Math.max(0, live.directionIndex)) };
        const sec = Math.round(live.phaseDurationSec);
        const againCmd =
            live.directionIndex < 0
                ? null
                : !live.waiting
                  ? manual
                      ? { key: "flow.rm.dir.at", vars: { d: here, sec } }
                      : null
                  : again
                    ? { key: `flow.rm.dir.${again}`, vars: { d: here } }
                    : null;
        if (again) m.struct += `:${again}`;
        // 每个方向都提醒距离和音量与第一个方向一样；第一个方向说“记住现在的”
        const first = live.phase === "direction" && live.directionIndex <= 0;
        m.keep = { key: first ? "flow.rm.dir.keep.first" : "flow.rm.dir.keep" };
        if (live.canBack === true) m.back = true;
        if (live.phase === "confirm") {
            // 确认的那一对：标题写现在是第几遍、要哪一面朝你（按叫法，不写编号；第 2 遍要转过去），两个点是第几遍。
            // 念的字和四个方向一样，比的才是同样的话
            const pair = confirmPair(state);
            const n = live.round >= 2 ? 2 : 1;
            const total = live.rounds || 2;
            const planned =
                n === 1
                    ? { key: "flow.rm.dir.cf.1", vars: { d: { word: dirNameOf(pair.a - 1) }, sec } }
                    : pair.b
                      ? { key: "flow.rm.dir.cf.2", vars: { d: { word: dirNameOf(pair.b - 1) }, sec } }
                      : { key: "flow.rm.dir.cf.2.gen", vars: { sec } };
            Object.assign(m, {
                cmd: againCmd || planned,
                words: "flow.rm.dir.words",
                dots: { total, on: n - 1, cur: n },
                aux: { key: "flow.rm.dir.cf.n", vars: { n, total } },
                sub: { key: "flow.rm.dir.sub" },
            });
        } else {
            const i = Math.min(DIRECTION_HINT.length - 1, Math.max(0, live.directionIndex));
            Object.assign(m, {
                cmd: againCmd || { key: "flow.rm.dir.cmd", vars: { d: { word: DIRECTION_HINT[i] }, sec } },
                words: "flow.rm.dir.words",
                dots: { total: live.rounds, on: i, cur: i + 1 },
                aux: { key: "flow.rm.dir.n", vars: { n: i + 1, total: live.rounds } },
            });
        }
    }
    if (live.waiting) {
        // 待开始：先说下一段要做什么，等用户点“开始”；不倒数，等多久都行
        m.struct += ":wait";
        m.count = null;
        m.sub2 = { key: "flow.rm.wait" };
        m.go = true;
        // 五个字读不完会着急：开始之前就说清楚，不用担心倒计时，读多少都行（到时间自己停，读够了也可以提前点“结束”）。
        // 写在底栏左边空着的地方：中间一栏已经排满（法语的指令两行、提醒两行），再加一行会压到顶上的步骤名；
        // 开始以后底栏左边要写“还差几秒才能结束”，不再有这句
        if (running === "direction" && live.phase !== "confirm") m.need = { key: "flow.rm.dir.relax" };
    } else if (manual) {
        m.end = { can: live.canEnd === true };
        const counted = countedPart(running, live);
        if (counted) {
            // 大字写有效几下 / 要几下，不倒数：上限只是兜底，倒数的秒数会被读成拍的期限
            m.count = `${counted.n} / ${counted.total}`;
            m.unit = { key: "flow.rm.valid" };
            if (counted.n === counted.total - 1) {
                m.cmd = { key: running === "room" ? "flow.rm.one.end" : "flow.rm.one.next" };
                if (live.canEnd) m.sub = { key: "flow.rm.one.sub" };
            }
        } else
            m.need = live.canEnd
                ? { key: "flow.rm.need.ready" }
                : {
                      key: NEED_KEY[live.need] || "flow.rm.need.more",
                      vars: { n: Math.max(1, Math.ceil(Number(live.needLeft) || 0)) },
                  };
    }
    return m;
}

/**
 * 凑够数就自己结束的部分（房间的拍手、位置步的轻拍）：总数是自动结束要的下数。大字写“有效 n / 总数”、不倒数，
 * 也不写“够了”：差一下时主句换成“再拍一下就自动结束（继续）”，收够最低量的话下面加一句“拍不出来也可以现在点结束”。
 * 其余按最低量结束的部分（按秒、按字）没有自动结束，仍然倒数，收够了写“够了”。
 */
function countedPart(running, live) {
    const valid = (list) => (list || []).filter((c) => c === "valid").length;
    if (running === "room" && Number.isFinite(live.clapsNeeded))
        return { n: valid(live.claps), total: live.clapsNeeded };
    if (running === "position" && tapsPhase(live) && Number.isFinite(live.tapsNeeded))
        return { n: valid(live.taps), total: live.tapsNeeded };
    return null;
}

/**
 * 方向确认要重唱的两个方向，用“方向 n / 总数”里的编号 n 指出：a 是开始时面对的方向，b 是更响的那个。
 * b 取自第二遍的 directionIndex，或结果里的 repeatIndex；都还不知道时为 null，由通用文案兜底。
 */
export function confirmPair(state) {
    const live = state.live || {};
    const d = (state.results || {}).direction;
    const a = d && Number.isInteger(d.currentIndex) && d.currentIndex >= 0 ? d.currentIndex + 1 : 1;
    let b = null;
    if (live.round >= 2 && live.directionIndex > 0) b = live.directionIndex + 1;
    else if (d && Number.isInteger(d.repeatIndex) && d.repeatIndex >= 0) b = d.repeatIndex + 1;
    return { a, b };
}

/** 位置步当前这一部分是不是逐下判定的那一部分（步骤表里的 taps）。 */
const tapsPhase = (live) => !!(POSITION_PHASES.find((p) => p.id === live.phase) || {}).taps;

/** 轻拍槽位：听到的每一下按判定，再补上还差几下有效的“待拍”；一行放不下时只留最近的几下。 */
export function tapSlots(live) {
    const heard = (live.taps || []).map((t) => TAP_SLOT[t] || "miss");
    const valid = heard.filter((s) => s === "valid").length;
    const pending = Math.max(0, Math.min(SLOTS_MAX, (live.tapsNeeded || 0) - valid));
    return [...heard.slice(Math.max(0, heard.length - (SLOTS_MAX - pending))), ...Array(pending).fill("wait")];
}

/** 拍手槽位：已拍的按判定，没拍的补成“待拍”，总数是 clapsMax。 */
export function clapSlots(live) {
    const heard = (live.claps || []).map((c) => CLAP_SLOT[c] || "wait");
    const pending = Math.max(0, (live.clapsMax || heard.length) - heard.length);
    return [...heard, ...Array.from({ length: pending }, () => "wait")];
}

// ---------------------------------------------------------------------------------------------------------------------
// 结果页

/** 为什么要再测一次：重测原因到词条键。 */
const WHY = {
    "few-claps": "flow.cf.why.fewclaps",
    "low-pnr": "flow.cf.why.tail",
    "gate-detected": "flow.cf.why.device",
    "device-processing": "flow.cf.why.device",
    "voice-detected": "flow.cf.why.voice",
};
const sec = (r) => ({
    tone: r.tone,
    stale: !!r.stale,
    retest: r.reliability === "retest",
    why: WHY[r.retestReason] || null,
});
const num = (text, unit, unitKey) => ({ text, unit, unitKey });
/** 房间读不出来时没有原因的兜底：设备处理，否则是拍手不够。 */
const roomWhy = (rv) => (rv.gated ? "flow.cf.why.device" : "flow.cf.why.fewclaps");

/**
 * 齿音两个频段的显示范围（Hz），与 thresholds.json 的 sibilance.mid_high_band_hz、high_band_hz 同值（冒烟逐项核对）。
 * 只用来写卡片上的频段标签，判据在原生侧。
 */
export const SIB_BANDS_HZ = [
    [3000, 6000],
    [6000, 12000],
];
export const hzRange = (b) => withUnit(`${kHz(b[0])}–${kHz(b[1])}`, "kHz");
/** 口水音检测前的高通频率（Hz），与 thresholds.json 的 click.highpass_hz 同值（冒烟核对）；“最响一次”是它之后的峰值。 */
export const CLICK_HIGHPASS_HZ = 2000;
/**
 * D/R 判“拍手太少”的线：没削波、量得出的轻拍不到这么多下就要再测。与 thresholds.json 的 direct_ratio.min_clean_claps
 * 同值（冒烟核对），只用来写“有效拍手不到几次”，判据在原生侧。轻拍凑够就自己往下走的下数（live.tapsNeeded）比它多，
 * 不是这条线，不能拿来写这一句。
 */
export const DR_MIN_CLEAN_CLAPS = 2;
/** 口水音按多少秒说话算的（取整后的文字）；没有、或取整后是 0 时为 null，不写秒数。 */
export const speechSeconds = (c) => {
    const s = Number.isFinite(c.analysedSeconds) ? Math.round(c.analysedSeconds) : 0;
    return s > 0 ? String(s) : null;
};
/** 齿音能和元音比：高频项没关、有带元音参考的擦音、比值是个数。卡上的主数字与参考值比的都是这个比值。 */
export const sibVowel = (sb) => !sb.highBandDisabled && sb.vowelEvents > 0 && Number.isFinite(sb.highOverVowelDb);

// ---------------------------------------------------------------------------------------------------------------------
// 参考值、轻提示与推荐距离

const cm = (v) => decimal(`${+v.toFixed(1)}`);
const numText = (v) => decimal((v < 0 ? "−" : "") + +Math.abs(v).toFixed(1));

/**
 * 推荐距离：静态的常见做法，不是测量值。取自快照根上的 recommendedDistance，数值一律来自它，这里不写死。
 * 耳机麦（null）或字段不全时返回 null，不显示。两端相等写一个数，不等写一段；范围与“约”的两端相同时不重复写范围。
 */
export function recDistance(state) {
    const d = state && state.recommendedDistance;
    if (!d || !["aroundLowCm", "aroundHighCm", "minCm", "maxCm"].every((k) => Number.isFinite(d[k]))) return null;
    const a = d.aroundLowCm === d.aroundHighCm ? cm(d.aroundLowCm) : `${cm(d.aroundLowCm)}–${cm(d.aroundHighCm)}`;
    return d.minCm === d.aroundLowCm && d.maxCm === d.aroundHighCm
        ? { key: "flow.rd", vars: { a } }
        : { key: "flow.rd.r", vars: { a, min: cm(d.minCm), max: cm(d.maxCm) } };
}

/**
 * 三档的线（经验值）：数值取自 bands，缺（旧的原生端）就不写。只放在详情里。
 * 这一张卡没分档（graded 为 false）时不写线：D/R 只有下限且低于优秀的线、齿音没法和元音比。
 * D/R 越高越好（a 是优秀的线、b 是较差的线）；其余三项越低越好（a 是优秀的线、b 是较差的线）。
 */
const gradeLines = (r, key, a, b, fmt) =>
    r.graded !== false && Number.isFinite(a) && Number.isFinite(b) ? { key, vars: { a: fmt(a), b: fmt(b) } } : null;
/** 线上的 dB 数：带正负号，整数不写小数。详情里“超过几 dB 的字”也用它。 */
export const lineDb = (v) => signed(v, Number.isInteger(v) ? 0 : 1);
const LINES = {
    dr: (r, b) => b && gradeLines(r, "flow.lines.dr", b.drModerateBelowDb, b.drHeavyBelowDb, lineDb),
    plosive: (r, b) => plosiveLines(r, b),
    sib: (r, b) => b && gradeLines(r, "flow.lines.db", b.sibilanceModerateAboveDb, b.sibilanceHeavyAboveDb, lineDb),
    mouth: (r, b) => b && gradeLines(r, "flow.lines.mouth", b.clickModeratePerMin, b.clickHeavyPerMin, numText),
};

/** 喷麦的线：较差还要至少几下超过较差的线（bands 里有这个数时写进同一句；旧的原生端没有时照其余两项写）。 */
function plosiveLines(r, b) {
    const l = b && gradeLines(r, "flow.lines.db", b.plosiveModerateAboveDb, b.plosiveHeavyAboveDb, lineDb);
    const m = b && b.plosiveHeavyMinEvents;
    return l && Number.isInteger(m) && m > 1 ? { key: "flow.lines.plosive", vars: { ...l.vars, m } } : l;
}

/** 喷麦数哪条线：有字超过较差的线就数它（只有一下时卡是一般，这个数说明为什么不是较差），否则数一般的线。 */
export const plosiveOverHeavy = (p) => p.severity === "heavy" || p.eventsOverHeavy > 0;

/**
 * 喷麦卡上主数字下面的个数：有字超过较差线时数超过较差线的字，否则数超过一般线的字（优秀时是 0）；和详情同一个口径。
 * 这张卡下不了结论（要再测，或 severity 不在三档里）时不写，免得和卡上的词对不上；计数不是数（旧的原生端）时也不写。
 */
function plosiveCount(p) {
    if (p.reliability === "retest" || !hasOwn(VOICE_WORD, p.severity)) return null;
    const heavy = plosiveOverHeavy(p);
    const k = heavy ? p.eventsOverHeavy : p.eventsOverModerate;
    if (!Number.isFinite(k) || !Number.isFinite(p.events) || p.events <= 0) return null;
    return act(heavy ? "flow.cd.plosive.over.h" : "flow.cd.plosive.over.m", {
        k: Math.round(k),
        n: Math.round(p.events),
    });
}

/** 较差时的提示：建议键到词条后缀。没有推荐距离（耳机麦）时，带“退后一点”的建议只说不涉及距离的部分。 */
const TIP_ID = {
    "pop-filter-or-back-off": (noDist) => (noDist ? "pop-filter" : "pop-filter-or-back-off"),
    "angle-soften-de-ess": () => "angle-soften-de-ess",
    "back-off-a-little": (noDist) => (noDist ? "back-off-a-little.nodist" : "back-off-a-little"),
    "drink-water": () => "drink-water",
};

/** 带“稍离远”的完整提示：详情里要把推荐距离范围一起写出来。 */
const TIP_NEEDS_REC = new Set(["pop-filter-or-back-off", "back-off-a-little"]);

/**
 * 这一张卡的参考行与轻提示的来源：bands、各项建议（只有当前的结果才带，上次的不带）、有没有推荐距离。
 * @param {boolean} [current] 画的是当前结果（不是 previous）
 */
export const cardExtras = (state, current = true) => ({
    current,
    bands: state && state.bands,
    advice: (current && state && state.advice) || {},
    noDistance: !recDistance(state),
});

/**
 * 档界与较差时的提示：过期或要再测的结果不提示（建议本来就只看当前、可信、较差的结果，这里再挡一道）。
 * 喷麦、齿音、口水音的提示来自原生的建议键；D/R 没有建议键，较差（原生给红）时界面给一条固定的“靠近一点”。
 */
function voiceExtras(id, r, advice, x) {
    // 提示只在较差（原生给红）时给：残留或旧的建议键不让一般、优秀的卡也带提示
    // 上次（previous）的卡不带提示：D/R 的提示不靠建议键，所以这里也要看是不是当前结果
    const poor = x.current !== false && !r.stale && r.reliability !== "retest" && r.tone === "red";
    // advice 来自原生端：只认自己的键（不认 constructor、__proto__ 这类原型上的名字）
    const mapTip = poor && advice && hasOwn(TIP_ID, advice) ? TIP_ID[advice] : null;
    const tipId = id === "dr" ? (poor ? "dr" : null) : mapTip ? mapTip(x.noDistance) : null;
    return {
        // 要再测的卡没有结论（词是“无法判断”），不写线
        lines: r.reliability === "retest" ? null : LINES[id](r, x.bands) || null,
        tip: tipId ? { id: tipId, needsRec: TIP_NEEDS_REC.has(tipId) } : null,
    };
}

/** 区间条：竖条从上到下，segs 是 [下界, 上界, 色, 词条键]，value 是当前值。 */
function bandsViz(dom, segs, value, text, unit, titleKey) {
    return { kind: "bands", dom, segs, value, text, unit, title: titleKey };
}
const CLIP_BAND_DB = 3; // 增益区间条在 0 dBTP 之上多画一段“削波”，只是示意的高度

export function gainViz(bands, tp) {
    const { tpTooQuietDbfs: a, tpQuietDbfs: b, tpLoudDbfs: c, tpTooLoudDbfs: d } = bands;
    const lo = a - (b - a);
    const segs = [
        [0, CLIP_BAND_DB, "red", "flow.w.clipped"],
        [d, 0, "red", "flow.w.over"],
        [c, d, "amber", "flow.w.hot"],
        [b, c, "green", "flow.w.fit"],
        [a, b, "amber", "flow.w.low"],
        [lo, a, "red", "flow.w.toolow"],
    ];
    return bandsViz([lo, CLIP_BAND_DB], segs, tp, (tp > 0 ? "+" : "") + fmtDb(tp), "dBTP", "flow.ms.target");
}
export function snrViz(bands, snr) {
    const { snrBadBelowDb: lo, snrGoodAboveDb: hi } = bands;
    const pad = (hi - lo) * 1.5;
    const dom = [lo - pad, hi + pad];
    const segs = [
        [hi, dom[1], "green", "flow.w.snr.good"],
        [lo, hi, "amber", "flow.w.snr.mid"],
        [dom[0], lo, "red", "flow.w.snr.bad"],
    ];
    return bandsViz(dom, segs, snr, fmtDb(snr), "dB(A)", "flow.ms.snr");
}
export function t20Viz(bands, t) {
    const { t20DryBelowS: a, t20NormalBelowS: b, t20BoomyBelowS: c } = bands;
    const top = c + (c - b) * 1.2;
    const segs = [
        [c, top, "red", "flow.w.verymixed"],
        [b, c, "amber", "flow.w.mixed"],
        [a, b, "green", "flow.w.normal"],
        [0, a, "green", "flow.w.dry"],
    ];
    return bandsViz([0, top], segs, t, fixed(t, 2), "s", "flow.ms.t20");
}

const hz = (v) => (v >= 1000 ? withUnit(kHz(v), "kHz") : withUnit(v, "Hz"));
const act = (key, vars) => ({ key, vars });

/**
 * 最响的其他方向比当前方向响多少（负数是当前方向最响）。和雷达用同一组第一遍的电平（levelDb）现算，卡上的数和雷达上的差
 * 是同一个；复测（confirmedAdvantageDb）只决定词和“已复测确认”的说明，不进数字。四个电平不全时不画雷达，也可能漏掉
 * 没量到的更响方向，所以不从剩下的几个现算，退回原生的 bestOtherAdvantageDb。
 */
const directionAdvantage = (d) => {
    const lv = Array.isArray(d.levelDb) ? d.levelDb : [];
    const cur = Number.isInteger(d.currentIndex) && d.currentIndex >= 0 ? d.currentIndex : 0;
    if (lv.length === 4 && lv.every(Number.isFinite) && cur < 4)
        return Math.max(...lv.filter((_, k) => k !== cur)) - lv[cur];
    return Number.isFinite(d.bestOtherAdvantageDb) ? d.bestOtherAdvantageDb : 0;
};

/**
 * 比当前方向响的那个方向的叫法（词条键）。和卡上的数用同一组电平：四个电平都在时取第一遍里最响的其他方向；
 * 不全时用原生给的 repeatIndex，没有再按剩下的电平找。
 */
export function louderOther(d) {
    const cur = Number.isInteger(d.currentIndex) && d.currentIndex >= 0 ? d.currentIndex : 0;
    const lv = Array.isArray(d.levelDb) ? d.levelDb : [];
    const full = lv.length === 4 && lv.every(Number.isFinite) && cur < 4;
    const rep = Number.isInteger(d.repeatIndex) && d.repeatIndex >= 0 && d.repeatIndex !== cur ? d.repeatIndex : -1;
    let i = full ? -1 : rep;
    if (i < 0)
        for (let k = 0; k < lv.length; k++) if (k !== cur && Number.isFinite(lv[k]) && (i < 0 || lv[k] > lv[i])) i = k;
    return i < 0 ? null : dirNameOf(i);
}

/** 增益这一步的结果是偏低或过低（band 为 quiet 或 too-quiet），且没有过期。削了波的不算：增益卡写的是削波，建议是调低。 */
export const gainIsLow = (g) =>
    !!g && !g.stale && !g.digitalClip && !g.maybeFlatTop && (g.band === "quiet" || g.band === "too-quiet");

/**
 * 从报告发起的重测停在这一步的结果页时的按钮：继续按钮排第一、是主按钮，取代“下一步”（去队列的下一步的准备页，
 * 没有了回报告）；重测等其余按钮留着，降为次要。带 to 的按钮（去别的页）都被继续按钮取代，不留。
 * 增益没过关的结果页例外：主按钮仍是“重新测试”，“仍要继续”（带 ack）就是继续按钮，去处同样是 next。
 * @param {object[]} ctas resultModel 给的按钮
 * @param {string} next afterRetest 的结果：队列的下一步，或 REPORT
 */
export function holdCtas(ctas, next) {
    if (ctas.some((c) => c.ack)) return ctas.map((c) => (c.ack ? { ...c, cont: next } : c));
    const cont =
        next === REPORT
            ? { key: "flow.btn.retest.back" }
            : { key: "flow.btn.retest.next", vars: { name: { word: `flow.step.${STEP_KEY[next]}` } } };
    return [
        { ...cont, icon: "arrow-r", primary: true, cont: next },
        ...ctas.filter((c) => !c.to).map((c) => ({ ...c, primary: false })),
    ];
}

/** 没有电流声结果（噪声步做了、电流声分析没给）时按“没检出”画一张卡。 */
const NO_HUM = {
    kind: "none",
    slight: false,
    overFloorDb: 0,
    energySharePct: 0,
    fundamentalHz: 0,
    tone: "green",
    reliability: "trusted",
    retestReason: "none",
};

/**
 * 结果卡的构造：结果页与报告共用，所以“上次”（snapshot.previous）也能用同一套画出来。
 * 参数 r 是一个区段（results 或 previous 里的）；state 只用来取被分析的那一路与 live。
 * 位置步四项的词与颜色见 voiceWord；不分档时卡片无色，词是“未分档”，不是“正常”或“少”。
 */
export const resultCards = {
    level(state, g) {
        const tp = truePeak(state, g);
        const clipN = (g.digitalClipRunsL || 0) + (g.digitalClipRunsR || 0);
        const flatN = (g.flatPlateauPeaksL || 0) + (g.flatPlateauPeaksR || 0);
        return {
            id: "level",
            word: gainWord(g),
            nums: [num((tp > 0 ? "+" : "") + fmtDb(tp), "dBTP")],
            note: g.digitalClip
                ? act("flow.cd.clip", { n: clipN })
                : g.maybeFlatTop
                  ? act("flow.cd.flat", { n: flatN })
                  : null,
            ...sec(g),
        };
    },
    // 三张会存疑的卡（底噪、房混、D/R）由报告给 doubt（gainDoubt 的结果，上次的卡不给）：只覆盖当前卡的结论和颜色，
    // 建议仍读取原生结果。卡底部的可信度也写“存疑”（灰色），和卡顶的结论一致；过期的卡本来就写“已过期”，不加。
    // 步骤自己的结果页不给 doubt，用 doubtedOnPage：卡顶仍是原来的结论，原因写在卡底
    noise: (nz, doubt = null) =>
        doubted(
            { id: "noise", word: noiseWord(nz), nums: [num(fmtDb(nz.snrDb), "dB(A)")], note: null, ...sec(nz) },
            doubt,
        ),
    hum(hm) {
        const h = hm || NO_HUM;
        const hv = { f: Math.round(h.fundamentalHz), p: Math.round(h.energySharePct) };
        return {
            id: "hum",
            word: humWord(h),
            nums: [num(h.kind === "none" ? decimal("0.0") : signed(h.overFloorDb), "dB")],
            note: h.kind === "none" ? null : act("flow.cd.hum.note", hv),
            ...sec(h),
        };
    },
    /**
     * 作废太多、给不出 T20，或原生要再测（confidence 为 retest，这时 band 仍可能写着 normal）：无色、不写档位、写原因。
     * 设备的降噪或噪声门作废时即使原生没给原因，也写设备原因。
     */
    room(state, rv, failed = rv.gated || rv.tMidSec == null || rv.reliability === "retest", doubt = null) {
        const need = (state.live || {}).clapsNeeded;
        if (failed)
            return {
                id: "room",
                word: "flow.w.unk",
                nums: [],
                none: true,
                tone: "gray",
                stale: false,
                retest: true,
                why:
                    WHY[rv.retestReason] ||
                    (rv.reliability === "retest" && !rv.gated && rv.tMidSec != null
                        ? "flow.cf.why.unsure"
                        : roomWhy(rv)),
                need,
            };
        return doubted(
            {
                id: "room",
                word: reverbWord(rv),
                nums: [num(fixed(rv.tMidSec, 2), "s")],
                note: null,
                need,
                ...sec(rv),
            },
            doubt,
        );
    },
    dr: (dr, x = cardExtras(), doubt = null) =>
        doubted(
            {
                id: "dr",
                word: voiceWord(dr),
                nums: [num(signed(dr.drDb), "dB")],
                note: act(dr.lowerBoundOnly ? "flow.cd.dr.lower" : "flow.cd.dr.note"),
                // 拍手太少时原因写“有效拍手不到 {need} 次”，结果页与详情都从卡上取这个数
                need: DR_MIN_CLEAN_CLAPS,
                ...voiceExtras("dr", dr, null, x),
                ...sec(dr),
            },
            doubt,
        ),
    /** 读数取一遍字表里最重的一下，卡上写明“取最重的一下”和超过线的字数（较差要至少两下超过较差的线，原生分档）。 */
    plosive: (p, x = cardExtras()) => ({
        id: "plosive",
        word: voiceWord(p),
        nums: [num(signed(p.worstRatioDb), "dB")],
        note: act("flow.cd.plosive.note"),
        count: plosiveCount(p),
        ...voiceExtras("plosive", p, x.advice.plosive, x),
        ...sec(p),
    }),
    /**
     * 主数字是 6-12 kHz 比元音，分档按的就是它；两个频段的绝对电平随增益和距离变，单看没有好坏，只放在详情里。
     * 比不了（高频项关闭，或没有带元音参考的擦音）时退回一个频段的电平，带上频段标签，说明写为什么比不了，不分档。
     */
    sib(sb, x = cardExtras()) {
        const vowel = sibVowel(sb);
        const hi = !sb.highBandDisabled;
        const main = vowel
            ? {
                  ...num(signed(sb.highOverVowelDb), "dB"),
                  label: act("flow.cd.sib.vowel", { b: hzRange(SIB_BANDS_HZ[1]) }),
              }
            : {
                  ...num(signed(hi ? sb.highDb : sb.midHighDb), "dBFS"),
                  label: act("flow.cd.sib.level", { b: hzRange(SIB_BANDS_HZ[hi ? 1 : 0]) }),
              };
        return {
            id: "sib",
            word: voiceWord(sb),
            nums: [main],
            // “上次 → 现在”比主数字那个量：比值对比值、同一频段的电平对电平；两次的主数字不是同一个量就不比
            cmp: vowel ? { by: "vowel", v: main.text } : { by: hi ? "high" : "mid", v: main.text },
            note: !hi
                ? act("flow.cd.sib.bw", { bw: kHz(sb.effectiveBandwidthHz) })
                : vowel
                  ? null
                  : act("flow.cd.sib.novowel"),
            ...voiceExtras("sib", sb, x.advice.sibilance, x),
            ...sec(sb),
        };
    },
    /** 说明写口水音按多少秒说话算的（两张字表加自然念的总长）；“最响一次”只在详情里。 */
    mouth: (c, x = cardExtras()) => ({
        id: "mouth",
        word: voiceWord(c),
        nums: [num(String(Math.round(c.perMinute)), null, "flow.u.perMin")],
        note: speechSeconds(c) ? act("flow.cd.mouth.note", { s: speechSeconds(c) }) : null,
        ...voiceExtras("mouth", c, x.advice.click, x),
        ...sec(c),
    }),
    /**
     * 数字和说明与词同向，数字都写成正的：当前方向最响时是它比其他方向里最响的还响多少；别的方向更响时写是哪一面朝你、
     * 响多少。数字和雷达标签同一种舍入（toFixed），所以和雷达上的差一字不差。两次的意思不同（一个说当前方向领先，
     * 一个说别的方向领先）时“上次 → 现在”不比。
     */
    dir(d) {
        // 没有比：没有数字、没有雷达，原因写在卡上
        const guard = directionGuard(d);
        if (guard)
            return {
                id: "dir",
                word: dirWord(d),
                nums: [],
                none: true,
                tone: "gray",
                stale: !!d.stale,
                retest: true,
                why: guard,
            };
        const raw = directionAdvantage(d);
        const text = signed(Math.abs(raw));
        const advantage = Number(text) === 0 ? 0 : raw;
        const other = louderOther(d);
        const by = advantage < 0 ? "best" : advantage > 0 ? other || "other" : "tie";
        return {
            id: "dir",
            word: dirWord(d),
            nums: [num(text, "dB")],
            note:
                advantage < 0
                    ? act("flow.cd.dir.best")
                    : advantage === 0
                      ? act("flow.cd.dir.tie")
                      : other
                        ? act(OTHER_NOTE[d.kind] || "flow.cd.dir.other", { d: { word: other } })
                        : null,
            cmp: { by, v: text },
            ...sec(d),
        };
    },
};

/** 距离的几种情形（桥契约的 DistanceCase）：只有第一次的弱提示与重测后的前后对比。 */
const DISTANCE_KINDS = ["unknown", "conflicting", "maybe-too-far", "closer", "farther", "no-change"];

/**
 * “可能离远了”不是量出来的，是原生从信噪比差、T20 又不长推出来的：底噪或房混因为增益没调好而存疑时，推断站不住，
 * 不拿它让用户挪话筒。只是增益偏低（原因 "quiet"）时照旧给这条提醒。
 */
export const farHintHolds = (state) => ["quiet", "room"].every((id) => [null, "quiet"].includes(gainDoubt(state, id)));

/**
 * 距离的读法：kind 不认识（旧的原生端）、或“可能离远了”站不住（farHintHolds）时按“还不够判断”写。更近、更远的句子要写
 * “几项读数指向它”：项数缺失、不是数或不到 1 项时也按“还不够判断”写，免得露出占位符，或写成“有迹象，但 0 项读数指向它”。
 * shown 是句子的词条后缀（flow.pr.e.<shown>），n 是项数。
 */
export function distanceReading(state) {
    const d = state.results && state.results.distance;
    const known = d && DISTANCE_KINDS.includes(d.kind) && (d.kind !== "maybe-too-far" || farHintHolds(state));
    const kind = known ? d.kind : "unknown";
    const n = kind === "closer" ? d.closeEvidence : kind === "farther" ? d.farEvidence : null;
    const shown = (kind === "closer" || kind === "farther") && !(n >= 1) ? "unknown" : kind;
    return { kind, shown, n };
}

// Result 契约的底噪频谱固定为 26 带，从 1 kHz 起每倍频程 6 带。
const BANDWIDTH_BAND_COUNT = 26;

function quietBandwidth(bw) {
    if (bw?.state !== "cutoff" || !bw.cutoffHz) return null;
    return Array.isArray(bw.levelDb) && bw.levelDb.length === BANDWIDTH_BAND_COUNT && bw.levelDb.every(Number.isFinite)
        ? bw
        : null;
}

export function bandwidthCause(bw) {
    return bw.cause === "path" || bw.cause === "mic" ? bw.cause : "unknown";
}

/** 是否为人声来源（例句或距离步朗读），与底噪来源的断崖区分。 */
export function isVoiceBandwidth(bw) {
    return bw?.source === "sentence" || bw?.source === "speech";
}

export function voiceBandwidthMessage(bw) {
    if (bw?.stale) return null; // 过期的结论不能当成当前结论显示，请用户再读一遍
    if (bw?.state === "ok") return { key: bw.dark === true ? "flow.bw.voice.ok.dark" : "flow.bw.voice.ok" };
    if (bw?.state === "cutoff") {
        // 人声来源的 cutoff 是 10–16 kHz 高频异常；底噪来源由安静步与报告单独处理。
        if (isVoiceBandwidth(bw) && bw.voiceCutoffHz > 0)
            return { key: "flow.bw.voice.cutoff", vars: { khz: kHz(bw.voiceCutoffHz) } };
        return null;
    }
    if (bw?.state === "lacking") {
        const cause = bandwidthCause(bw);
        if (cause === "path" && bw.voiceCutoffHz > 0)
            return { key: "flow.bw.voice.path.khz", vars: { khz: kHz(bw.voiceCutoffHz) } };
        return { key: `flow.bw.voice.${cause}` };
    }
    if (bw?.state !== "unknown") return null;
    const reason = bw.unknownReason;
    return {
        key:
            reason === "sample-rate"
                ? "flow.bw.unknown.rate"
                : reason === "low-level"
                  ? "flow.bw.unknown.level"
                  : reason === "hf-masked"
                    ? "flow.bw.unknown.masked"
                    : "flow.bw.unknown.other",
    };
}

export function lowCutMessage(bw) {
    const hz = lowCutFrequency(bw);
    if (hz === null) return null;
    return {
        key: bw.lowCutReason === "path" ? "flow.bw.lowcut.path" : "flow.bw.lowcut.voice",
        vars: { hz: integer(hz) },
    };
}

// 无法判断的四条结论：逐个列出而不按前缀判断，词条冒烟能核对每个键都存在。
const BANDWIDTH_AMBER = new Set([
    "flow.bw.unknown.rate",
    "flow.bw.unknown.level",
    "flow.bw.unknown.other",
    "flow.bw.unknown.masked",
]);

/**
 * 人声高频、低频结论用哪种颜色，连接页与距离页都按这里画：
 * 高频正常是普通文字（null）；无法判断的四条不算毛病，用琥珀色；
 * 其余都是真问题，用红色：偏暗、高频异常、高频缺失（含原因不明的 flow.bw.voice.unknown）、低频缺失。
 * @returns {"red"|"amber"|null}
 */
export function bandwidthTone(key) {
    if (key === "flow.bw.voice.ok") return null;
    return BANDWIDTH_AMBER.has(key) ? "amber" : "red";
}

// 真问题的短句：每种问题一句，只说是什么问题，不写原因和做法；高频缺失的几种原因合成一句，带频率的保留频率。
const BANDWIDTH_SHORT = {
    "flow.bw.voice.ok.dark": "flow.bw.s.dark",
    "flow.bw.voice.cutoff": "flow.bw.s.cutoff",
    "flow.bw.voice.path": "flow.bw.s.lacking",
    "flow.bw.voice.mic": "flow.bw.s.lacking",
    "flow.bw.voice.unknown": "flow.bw.s.lacking",
    "flow.bw.voice.path.khz": "flow.bw.s.lacking.khz",
    "flow.bw.lowcut.path": "flow.bw.s.lowcut",
    "flow.bw.lowcut.voice": "flow.bw.s.lowcut",
};

/**
 * 距离页右栏用的短句：右栏还要放建议、频谱图和推荐距离，放不下完整的结论（完整的原句放在条的悬停说明里）。
 * 变量沿用原句。只有真问题有短句：高频正常不是问题，照原句做普通文字；无法判断不在距离页出现。没有短句时返回 null。
 */
export function shortBandwidthMessage(m) {
    const key = m && hasOwn(BANDWIDTH_SHORT, m.key) ? BANDWIDTH_SHORT[m.key] : null;
    return key ? { key, vars: m.vars } : null;
}

/**
 * 距离页右栏最多列几条建议。顺序不是优先级（四项的档界是经验值，不进“最该改”，彼此没有可比的轻重）：
 * “靠近一点”总在第一条，其余按卡的顺序，和报告顶部卡列较差提示的顺序一致，所以这里留下的就是那边的头几条。
 * 多出来的只写条数，指到报告里标红的卡：每条提示都在那张卡的详情里，报告顶部卡不一定列全。
 */
const POSITION_ACTS_MAX = 2;

/**
 * 一页结果的数据。没有对应结果时返回 null（调用方回退到准备页）。
 * 缺 bands（旧的原生端）时结果页照常画读数，只是没有区间条和依赖档位边界的建议，不退回准备页。
 * more：距离页右栏省掉的建议条数那一行（没有省掉时为 null；别的步骤没有这个字段）。
 * gate：增益没过关时，增益结果页上和警告页同样的标题与正文；doubt：底噪、房混、距离的结论存疑时说明原因的那一句，
 * 两个都带颜色 tone。存疑只改卡的颜色和卡底那一行（doubtedOnPage），结论照写；跟着结论走的建议不给。
 * @returns {{cards: object[], cols: number, side: boolean, expl: object, acts: object[], more?: object|null, gate?: object|null, doubt?: object|null, viz: object|null, ctas: object[], bars?: Array}}
 */
export function resultModel(state, id) {
    const r = state.results || {};
    const bands = state.bands;
    const next = neighbour(state, id, 1);
    const nextKey = next === REPORT ? "flow.btn.next.report" : `flow.btn.next.${STEP_KEY[next]}`;
    const goNext = { key: nextKey, to: next, icon: "arrow-r" };
    // 步骤自己的结果页：重测的就是这一步，按钮只写“重新测试”；报告与详情里要写步骤名，用 flow.btn.retest.<步骤>
    const retest = () => ({ key: "flow.btn.retest.here", retest: id, icon: "retry" });
    // 依赖档位边界的说明和建议：没有 bands 时整条不写
    const needB = (a) => (bands ? [a] : []);
    const noBands = act("flow.rs.nobands");
    if (id === "gain" && r.gain) {
        const g = r.gain;
        const tp = truePeak(state, g);
        const target = bands && bands.targetPeakDbfs;
        const n = Math.round(Math.abs(target - tp));
        const clipA = (key) => needB(act(key, { n: bands && bands.clipAdviceDropDb }));
        let expl;
        let acts;
        if (g.digitalClip) {
            const usb = state.micType === "usb";
            expl = act(usb ? "flow.gr.clip.usb.e" : "flow.gr.clip.e");
            acts = [...clipA(usb ? "flow.gr.clip.usb.a" : "flow.gr.clip.a"), act("flow.gr.retest.here")];
        } else if (g.maybeFlatTop) {
            expl = act("flow.gr.flat.e");
            acts = [...clipA("flow.gr.clip.a"), act("flow.gr.retest.here")];
        } else if (g.band === "good") {
            expl = bands
                ? act("flow.gr.green.e", { lo: fmtDb(bands.tpQuietDbfs, 0), hi: fmtDb(bands.tpLoudDbfs, 0) })
                : noBands;
            acts = [act("flow.gr.green.a")];
        } else if (g.band === "quiet" || g.band === "too-quiet") {
            expl = bands
                ? act(g.band === "quiet" ? "flow.gr.low.e" : "flow.gr.toolow.e", { target: fmtDb(target, 0) })
                : noBands;
            acts = [...needB(act("flow.gr.low.a", { n })), act("flow.gr.retest.here")];
        } else {
            expl = bands ? act("flow.gr.hot.e", { target: fmtDb(target, 0) }) : noBands;
            acts = [...needB(act("flow.gr.hot.a", { n })), act("flow.gr.retest.here")];
        }
        const ok = g.band === "good" && !g.digitalClip && !g.maybeFlatTop;
        // 没过关（过低、过高、削波）：和后面几步的警告页说同样的话，另一个按钮也是“仍要继续”，按了记下再去下一步。
        // 过期的结果卡上已经写“已过期”，这里不再警告；要去后面三步时由警告页说
        const lock = g.stale ? null : gainLock(state);
        return {
            cards: [resultCards.level(state, g)],
            cols: 1,
            side: false,
            expl,
            acts,
            gate: lock ? { title: act(gateTitle(lock)), body: act("flow.gate.body"), tone: gateTone(lock) } : null,
            viz: bands ? gainViz(bands, tp) : null,
            ctas: lock
                ? [
                      { ...retest(), primary: true },
                      { key: "flow.gate.go", ack: true, to: next, icon: "arrow-r" },
                  ]
                : ok
                  ? [{ ...goNext, primary: true }]
                  : [{ ...retest(), primary: true }, goNext],
        };
    }
    if (id === "quiet" && r.noise) {
        const nz = r.noise;
        const hm = r.hum || NO_HUM;
        const hv = { f: Math.round(hm.fundamentalHz), v: fmtDb(hm.overFloorDb), p: Math.round(hm.energySharePct) };
        const dev = r.deviceProcessing && r.deviceProcessing.detected;
        let expl;
        let acts;
        if (dev) {
            expl = act("flow.qr.dev.e");
            acts = [act("flow.qr.dev.a1")];
        } else if (humIsSlight(hm)) {
            expl = act("flow.qr.humweak.e", hv);
            acts = [act("flow.qr.humweak.a1")];
        } else if (hm.kind === "hum") {
            expl = act("flow.qr.hum.e", hv);
            acts = [act("flow.qr.hum.a1"), act("flow.qr.hum.a2")];
        } else if (hm.kind === "buzz") {
            expl = act("flow.qr.buzz.e");
            acts = [act("flow.qr.buzz.a1"), act("flow.qr.buzz.a2")];
        } else if (hm.kind === "whistle") {
            expl = act("flow.qr.whine.e");
            acts = [act("flow.qr.whine.a1"), act("flow.qr.whine.a2")];
        }
        const why = gainDoubt(state, "quiet");
        // 现在的增益已经合格（before）时只要重测底噪，页上的“重新测试”就是
        const withGain = gainIsLow(r.gain) || (why && why !== "before");
        if (!expl) {
            expl = act("flow.qr.none.e", { w: { word: noiseWord(nz) } });
            // 降噪声的建议是跟着“差”这个结论来的：增益没过关时结论不可信，不给；只是偏低时照给
            acts = nz.band === "bad" && (!why || why === "quiet") ? [act("flow.qr.bad.a1")] : [];
        }
        const noiseCard = doubtedOnPage(state, resultCards.noise(nz), why);
        return {
            cards: [
                dev ? { ...noiseCard, retest: true, why: "flow.cf.why.device" } : noiseCard,
                resultCards.hum(r.hum || { ...NO_HUM, stale: nz.stale }),
            ],
            cols: 2,
            side: false,
            expl,
            acts,
            doubt: doubtNote(state, "quiet"),
            viz: bands ? snrViz(bands, nz.snrDb) : null,
            bandwidth: quietBandwidth(state.quietBandwidth),
            // “重测增益和底噪”先去增益的准备页（和结果页上自己的“重测增益”一样，不是从报告发起的），增益做完照常下一步是底噪
            ctas: [
                { ...goNext, primary: true },
                ...(withGain ? [{ key: "flow.btn.retest.gainQuiet", prep: "gain", icon: "retry" }] : []),
                retest(),
            ],
        };
    }
    if (id === "room" && r.reverb) {
        const rv = r.reverb;
        const unreadable = statusOf(state, "room") === "invalid" || rv.gated || rv.tMidSec == null;
        // 有读数但原生要再测：不下结论，不写档位和房间建议；原因不一定是拍手不够，说明句只说“不够确定”
        const failed = unreadable || rv.reliability === "retest";
        const live = state.live || {};
        if (failed) {
            // 逐下的判定只在测的时候有、不存进工程：重开工程读回来的结果没有它，说明句不写次数，也不画空的小图
            const heard = live.claps || [];
            const claps = clapSlots({ claps: heard, clapsMax: heard.length });
            const valid = heard.filter((c) => c === "valid").length;
            return {
                cards: [resultCards.room(state, rv, true)],
                cols: 1,
                side: heard.length === 0, // 没有小图：说明与动作放到右边那一栏，不留一个空框
                expl:
                    unreadable && heard.length > 0
                        ? act("flow.rf.e", { total: heard.length, valid, need: live.clapsNeeded })
                        : act("flow.rf.e.retest"),
                acts: [act("flow.rf.a1"), act("flow.rf.a2"), act("flow.rf.a3")],
                viz: heard.length > 0 ? { kind: "slots", slots: claps, title: "flow.ms.t20" } : null,
                ctas: [{ ...retest(), primary: true }, goNext],
            };
        }
        const labels = ((bands && bands.t20BandsHz) || []).map(hz);
        const tmax = Math.max(...rv.t20Sec, 0.001);
        const boomy = rv.band === "boomy" || rv.band === "very-boomy";
        const why = gainDoubt(state, "room");
        return {
            cards: [doubtedOnPage(state, resultCards.room(state, rv, false), why)],
            cols: 1,
            side: false,
            expl: act(`flow.rr.e.${rv.band}`, { t: fixed(rv.tMidSec, 2), b1: labels[0] || "", b2: labels[1] || "" }),
            // 存疑时结论照写，但不给“可以录”“换房间”这类跟着结论走的建议
            acts: why ? [] : boomy ? [act("flow.rr.a1"), act("flow.rr.a2")] : [act("flow.rr.a.ok")],
            doubt: doubtNote(state, "room"),
            viz: bands ? t20Viz(bands, rv.tMidSec) : null,
            bars: rv.t20Sec.map((v, i) => ({
                label: labels[i] || "",
                text: fixed(v, 2),
                width: Math.round((v / tmax) * 100),
            })),
            below: labels[0] ? act("flow.rr.below", { b: labels[0] }) : null,
            ctas: [{ ...goNext, primary: true }, retest()],
        };
    }
    if (id === "position" && r.directRatio) {
        const dr = r.directRatio;
        // 距离只有前后对比与一条弱提示，不给绝对判断
        const { kind, shown, n } = distanceReading(state);
        const x = cardExtras(state);
        const closer = kind === "maybe-too-far" && (state.advice || {}).distance === "move-closer";
        const cards = [
            doubtedOnPage(state, resultCards.dr(dr, x), gainDoubt(state, "position")),
            r.plosive && resultCards.plosive(r.plosive, x),
            r.sibilance && resultCards.sib(r.sibilance, x),
            r.click && resultCards.mouth(r.click, x),
        ].filter(Boolean);
        // 距离页只认本步朗读的那份分析，高频、低频、频谱图都来自同一遍录音。
        const bw = state.speechBandwidth;
        const speechBw = bw && !bw.stale && ["ok", "cutoff", "lacking"].includes(bw.state);
        const voiceLowCut = lowCutMessage(bw);
        // 往哪边挪由原生侧的建议决定：只有“可能离远了”会给 move-closer；较差时的提示按卡的顺序接在后面。
        // 右栏放不下四条完整的提示，这里用短句（完整的在详情里）；已经说了靠近时，D/R 的“靠近一点”不再重复
        const all = [
            ...(closer ? [act("flow.pr.a.closer")] : []),
            ...cards.filter((c) => c.tip && !(closer && c.tip.id === "dr")).map((c) => act(`flow.tip.s.${c.tip.id}`)),
        ];
        const more = all.length - POSITION_ACTS_MAX;
        return {
            cards,
            cols: 2,
            side: true,
            expl: act(`flow.pr.e.${shown}`, { n }),
            acts: all.slice(0, POSITION_ACTS_MAX),
            more: more > 0 ? act(more === 1 ? "flow.rs.more.one" : "flow.rs.more", { n: more }) : null,
            doubt: doubtNote(state, "position"),
            voiceBandwidth: speechBw ? voiceBandwidthMessage(bw) : null,
            voiceLowCut,
            voiceSpectrum: (speechBw || voiceLowCut) && hasVoiceSpectrum(bw, state.bands) ? bw : null,
            rec: recDistance(state),
            viz: null,
            ctas: [{ ...goNext, primary: true }, retest()],
        };
    }
    if (id === "direction" && r.direction) {
        const d = r.direction;
        // 电平保护：不比。先去调增益，再回来重测；两种原因的说明与建议不同。没有雷达可画，
        // 说明与建议放进右栏（和位置结果页同一个版式），不留一个空框
        const guard = directionGuard(d);
        if (guard) {
            const kind = d.retestReason === "clipped" ? "clip" : "quiet";
            return {
                cards: [resultCards.dir(d)],
                cols: 1,
                side: true,
                expl: act(`flow.dr.${kind}.e`),
                acts: [act(`flow.dr.${kind}.a`)],
                viz: null,
                ctas: [{ key: "flow.btn.go.gain", to: "gain", icon: "arrow-r", primary: true }, retest()],
            };
        }
        const advantage = directionAdvantage(d);
        const cur = Number.isInteger(d.currentIndex) && d.currentIndex >= 0 ? d.currentIndex : 0;
        const louder = louderOther(d);
        const by = {
            "maybe-reversed": {
                // 找不到更响的是哪一面时（电平不全）不编一个，写“另一个方向”
                e: louder
                    ? act("flow.dr1.e", { v: fmtDb(advantage), d: { word: louder }, c: { word: dirNameOf(cur) } })
                    : act("flow.dr1.e.gen", { v: fmtDb(advantage), c: { word: dirNameOf(cur) } }),
                a: [act("flow.dr1.a1"), act("flow.dr1.a2")],
            },
            "small-difference": { e: act("flow.dr2.e"), a: [act("flow.dr2.a1")] },
            best: { e: act("flow.dr.best.e"), a: [] },
            uncertain: { e: act("flow.dr.unsure.e"), a: [] },
        }[d.kind] || { e: act("flow.dr.unsure.e"), a: [] };
        // 雷达把当前方向转到最上面；每个点的叫法跟着原下标走（names），和测试中说的一致
        const level = d.levelDb.map((_, k) => d.levelDb[(cur + k) % d.levelDb.length]);
        const top = Math.max(...level);
        return {
            cards: [resultCards.dir(d)],
            cols: 1,
            side: false,
            expl: by.e,
            acts: by.a,
            // 四个方向的电平不全时不画雷达：缺读数的方向会被当成 0 dB，看起来像最响
            viz:
                level.length === 4 && level.every(Number.isFinite)
                    ? {
                          kind: "radar",
                          rel: level.map((v) => v - top),
                          names: level.map((_, k) => dirNameOf((cur + k) % level.length)),
                      }
                    : null,
            ctas: [{ ...goNext, primary: true }, retest()],
        };
    }
    return null;
}

// SPDX-License-Identifier: GPL-3.0-or-later
//
// 详情面板的纯逻辑：一张结果卡点开后，面板里写什么。不碰 DOM，Node 里可以直接 import 做测试。
// 数字都来自快照里这张卡对应的结果区段；阈值只用快照的 bands，缺 bands（旧的原生端）时对应的句子省略，不写死。
//
// detailOf(id, state) 返回：
//   card    这张卡本身（与报告页的卡同一个对象，表头直接用它的词、数字、过期）
//   expl    一句话解释 {key, vars}
//   cols    表格的数值列标题（第一列固定是“项目”）；rows 为空时不画表
//   rows    [{label: {key, vars} | {lit}, abs, rel, hl}]，abs 与 rel 是格子 {text, unit?, unitKey?} 或 null，hl 是高亮行
//   notes   说明句 [{key, vars}]
//   radar   方向详情的四点雷达 {rel}
//   evidence 要画证据画布时 {step, kinds, focus, rev}，不画（这张卡不画，或这一步没有证据）是 null
//   cta     底部的按钮 {key, step, steps, prep, first}：有结果的卡是重测（见 report-core 的 cardRetest），
//           没测过的卡是“去测”（first 为真，开准备页，走照常的流程）

import { fixed, integer, kHz, withUnit } from "../../shared/numfmt.js";
import { fmtDb } from "../meter/meter-core.js";
import {
    CLICK_HIGHPASS_HZ,
    DIR_NAMES,
    SIB_BANDS_HZ,
    UNGRADED_WORD,
    doubtNote,
    hzRange,
    isVoiceBandwidth,
    laneOf,
    lineDb,
    plosiveOverHeavy,
    recDistance,
    resultModel,
    sibVowel,
    signed,
    speechSeconds,
    truePeak,
} from "../flow/flow-core.js";
import { STEP_OF, cardOf, cardRetest } from "../report/report-core.js";
import { hasVoiceSpectrum, lowCutFrequency } from "../flow/voice-spectrum.js";
import { evidenceSpec } from "./evidence-core.js";

const A = (key, vars) => ({ key, vars });
const cell = (text, unit, unitKey) => ({ text, unit, unitKey });
const dB = (x) => cell(signed(x), "dB");
const level = (x, unit = "dBFS") => cell(fmtDb(x), unit);
const times = (n) => cell(String(Math.round(n)), null, "detail.u.times");
const row = (key, abs, rel = null, hl = false, vars) => ({ label: A(key, vars), abs, rel, hl });
const fin = Number.isFinite;
const hzText = (f) => (f >= 1000 ? withUnit(kHz(f), "kHz") : withUnit(Math.round(f), "Hz"));
// 频段名带数字与单位，格式随语言走：不能在模块装载时算好（那时语言还没定）
const sibLabels = () => SIB_BANDS_HZ.map(hzRange);

const ABS = "detail.col.abs";

/**
 * 位置步四项的说明句：三档的线（同一句里说明线是经验值）；较差时再写完整的提示，并在提示涉及“推荐距离范围”时写出推荐距离。
 * 没分档（这一次比不了）时不写线，最后一句说为什么不分档。缺 bands（旧的原生端）时没有线，最后补一句线是经验值。
 * 要再测的卡没有结论：不写线，也不写最后一句（为什么要再测已经写在最前面）。
 * 线与提示都已在卡片里按“当前、可信”筛过（见 flow-core 的 cardExtras），这里照卡片给的写。
 */
function voiceNotes(state, card, lead = [], noGrade = "detail.n.nograde") {
    const rec = recDistance(state);
    const backOff = !!(card.tip && card.tip.needsRec);
    return [
        ...(card.lines ? [A(card.lines.key, card.lines.vars)] : []),
        ...lead,
        ...(card.tip ? [A(`flow.tip.${card.tip.id}`)] : []),
        ...(backOff && rec ? [A(rec.key, rec.vars)] : []),
        ...(card.retest ? [] : card.word === UNGRADED_WORD ? [A(noGrade)] : card.lines ? [] : [A("detail.n.graded")]),
    ];
}

/**
 * 喷麦超过线的字数：有字超过较差那条线时数它（只有一下时是一般），否则数超过一般那条线的（优秀时就是“没有一下超过”）。
 * 缺 bands（旧的原生端）或计数不是数时不写。
 */
function plosiveOver(p, bands) {
    const heavy = plosiveOverHeavy(p);
    const line = bands && (heavy ? bands.plosiveHeavyAboveDb : bands.plosiveModerateAboveDb);
    const k = heavy ? p.eventsOverHeavy : p.eventsOverModerate;
    if (!fin(line) || !fin(k) || !fin(p.events)) return [];
    const vars = { n: Math.round(p.events), k: Math.round(k), v: lineDb(line) };
    return [A(k > 0 ? "detail.plosive.over" : "detail.plosive.over0", vars)];
}
const BODY = {
    level(state, r) {
        const g = r.gain;
        const b = state.bands;
        const tp = truePeak(state, g);
        const clip = (g.digitalClipRunsL || 0) + (g.digitalClipRunsR || 0);
        const flat = (g.flatPlateauPeaksL || 0) + (g.flatPlateauPeaksR || 0);
        return {
            expl: b
                ? A("detail.level.e", {
                      v: fmtDb(tp),
                      lo: fmtDb(b.tpQuietDbfs),
                      hi: fmtDb(b.tpLoudDbfs),
                      c: fmtDb(b.targetPeakDbfs),
                  })
                : A("detail.level.e0", { v: fmtDb(tp) }),
            cols: [ABS, "detail.col.target"],
            rows: [
                row("detail.r.tp", level(tp, "dBTP"), b ? dB(tp - b.targetPeakDbfs) : null, true),
                row("detail.r.sp", level(g[`samplePeakDbfs${laneOf(state)}`])),
                row("detail.r.clip", times(clip)),
                ...(g.maybeFlatTop ? [row("detail.r.flat", times(flat))] : []),
            ],
        };
    },
    noise(state, r) {
        const n = r.noise;
        const b = state.bands;
        const bw = r.bandwidth;
        return {
            expl: A("detail.noise.e", { v: fmtDb(n.snrDb) }),
            cols: [ABS, "detail.col.speech"],
            rows: [
                row("detail.r.nA", level(n.noiseDbfsA, "dBFS(A)"), cell(fmtDb(n.snrDb), "dB"), true),
                row("detail.r.nU", level(n.noiseDbfs)),
            ],
            notes: [
                A("detail.n.dbfs"),
                A("detail.n.aw"),
                ...(b ? [A("detail.n.noise", { lo: fmtDb(b.snrBadBelowDb), hi: fmtDb(b.snrGoodAboveDb) })] : []),
                ...(!bw?.stale && bw?.source === "noise" && bw.state === "cutoff" && bw.cutoffHz > 0
                    ? [
                          A("flow.bw.details", {
                              khz: kHz(bw.cutoffHz),
                              source: { word: "flow.bw.sourceNoise" },
                              margin: withUnit(fmtDb(bw.marginDb), "dB"),
                          }),
                      ]
                    : []),
                ...(!bw?.stale &&
                isVoiceBandwidth(bw) &&
                [bw.hfRatioDb, b?.voiceHfRatioLackingDb, bw.midOverNoiseDb, bw.sibilantFrames].every(Number.isFinite)
                    ? [
                          A(bw.hfRatioDb > 0 ? "flow.bw.details.voiceAbove" : "flow.bw.details.voice", {
                              r: fmtDb(Math.abs(bw.hfRatioDb)),
                              thr: fmtDb(-b.voiceHfRatioLackingDb), // 和 r 一样写成“低多少”的正数
                              gq: fmtDb(bw.midOverNoiseDb),
                              n: integer(bw.sibilantFrames),
                              source: {
                                  word: bw.source === "speech" ? "flow.bw.sourceSpeech" : "flow.bw.sourceSentence",
                              },
                          }),
                      ]
                    : []),
            ],
            // 区段来源属于高频；底噪来源也可能有独立的人声低频结论。
            voiceSpectrum:
                (isVoiceBandwidth(bw) || lowCutFrequency(bw) !== null) && hasVoiceSpectrum(bw, b) ? bw : null,
        };
    },
    hum(state, r) {
        const h = r.hum;
        if (!h || h.kind === "none") return { expl: A("detail.hum.none") };
        return {
            expl: A("detail.hum.e", {
                f: Math.round(h.fundamentalHz),
                v: fmtDb(h.overFloorDb),
                p: Math.round(h.energySharePct),
            }),
            cols: [ABS, "detail.col.floor"],
            rows: [
                row("detail.r.f1", cell(integer(h.fundamentalHz), "Hz"), dB(h.overFloorDb), true),
                row("detail.r.fh", cell(integer(h.highestHarmonicHz), "Hz")),
                row("detail.r.share", cell(String(Math.round(h.energySharePct)), "%")),
            ],
            notes: [A("detail.n.hum")],
        };
    },
    room(state, r) {
        const v = r.reverb;
        const hzs = (state.bands && state.bands.t20BandsHz) || [];
        if (v.gated || !fin(v.tMidSec)) return { expl: A("detail.room.none") };
        const per = (v.t20Sec || []).flatMap((t, i) =>
            t > 0 && fin(hzs[i])
                ? [
                      row("detail.r.band", cell(fixed(t, 2), "s"), cell(signed(t - v.tMidSec, 2), "s"), false, {
                          hz: hzText(hzs[i]),
                      }),
                  ]
                : [],
        );
        return {
            expl: A("detail.room.e", { v: fixed(v.tMidSec, 2) }),
            cols: [ABS, "detail.col.mean"],
            rows: [row("detail.r.avg", cell(fixed(v.tMidSec, 2), "s"), null, true), ...per],
            notes: [A("detail.n.t20")],
        };
    },
    dr(state, r, card) {
        const d = r.directRatio;
        // 只有下限时：分了档（下限已到优秀的线）先写“只报下限”；没分档时最后一句写为什么不分档
        const lowerUngraded = d.lowerBoundOnly && d.graded === false;
        const lower = d.lowerBoundOnly && !lowerUngraded ? [A("flow.cd.dr.lower")] : [];
        return {
            expl: A("detail.dr.e", { v: signed(d.drDb) }),
            cols: ["detail.col.val"],
            rows: [row("detail.r.dr", cell((d.lowerBoundOnly ? "≥ " : "") + signed(d.drDb), "dB"), null, true)],
            notes: [...lower, ...voiceNotes(state, card, [], lowerUngraded ? "detail.n.dr.lower" : undefined)],
        };
    },
    plosive(state, r, card) {
        const p = r.plosive;
        return {
            expl: A("detail.plosive.e", { v: fmtDb(p.worstRatioDb) }),
            cols: ["detail.col.val"],
            rows: [
                row("detail.r.pmax", dB(p.worstRatioDb), null, true),
                ...(fin(p.events) ? [row("detail.r.count", times(p.events))] : []),
            ],
            notes: [
                ...voiceNotes(state, card, plosiveOver(p, state.bands)),
                ...(p.lowSensitivity ? [A("detail.n.sens")] : []),
            ],
        };
    },
    /** 比元音在前、高亮，和卡上的主数字一致；两个频段的电平随后，说明它们只用来和同一增益下的上次比。 */
    sib(state, r, card) {
        const s = r.sibilance;
        const [a, z] = sibLabels();
        const vowel = sibVowel(s);
        const hi = !s.highBandDisabled;
        return {
            expl: !hi
                ? A("detail.sib.n", { a, b: z, bw: kHz(s.effectiveBandwidthHz) })
                : vowel
                  ? A("detail.sib.e", { b: z, v: signed(s.highOverVowelDb), n: Math.round(s.vowelEvents) })
                  : A("detail.sib.v0"),
            cols: ["detail.col.val"],
            rows: [
                ...(vowel ? [row("detail.r.vowel", dB(s.highOverVowelDb), null, true, { b: z })] : []),
                row("detail.r.lv", level(s.midHighDb), null, !vowel && !hi, { b: a }),
                row("detail.r.lv", hi ? level(s.highDb) : cell("—"), null, !vowel && hi, { b: z }),
                row("detail.r.bw", cell(integer(s.effectiveBandwidthHz), "Hz")),
                ...(fin(s.events) ? [row("detail.r.count", times(s.events))] : []),
            ],
            notes: [...voiceNotes(state, card), A("detail.sib.lv")],
        };
    },
    mouth(state, r, card) {
        const c = r.click;
        const f = kHz(CLICK_HIGHPASS_HZ);
        const hit = c.count > 0;
        // 录音时长（含停顿）是两张字表加自然念的总长，次数按它折算成每分钟；没有时长（旧的原生端、数据不全）时解释句不写秒数
        const s = speechSeconds(c);
        const n = Math.round(c.perMinute);
        const expl = hit
            ? s
                ? A("detail.mouth.e", { n, s })
                : A("detail.mouth.e0", { n })
            : s
              ? A("detail.mouth.0", { s })
              : A("detail.mouth.none");
        return {
            expl,
            cols: [ABS, "detail.col.peak"],
            rows: [
                row("detail.r.rate", cell(String(Math.round(c.perMinute)), null, "flow.u.perMin"), null, true),
                row("detail.r.count", times(c.count)),
                ...(s ? [row("detail.r.secs", cell(s, "s"))] : []),
                ...(hit ? [row("detail.r.loud", level(c.loudestDbfs), dB(c.loudestRelDb), false, { f })] : []),
            ],
            notes: [...voiceNotes(state, card), ...(hit ? [A("detail.mouth.loud", { f })] : [])],
        };
    },
    dir(state, r) {
        const d = r.direction;
        const four = (a) => Array.isArray(a) && a.length === 4 && a.every(fin);
        if (!four(d.levelDb) || !four(d.brightnessDb)) return { expl: A("detail.dir.none") };
        const cur = Number.isInteger(d.currentIndex) && d.currentIndex >= 0 ? d.currentIndex : 0;
        const turn = d.levelDb.map((_, k) => (cur + k) % d.levelDb.length);
        // 并列最响时只亮第一个；turn 把当前方向转到了第一位，所以这里比较的是原下标，叫法也跟着原下标走
        const top = d.levelDb.indexOf(Math.max(...d.levelDb));
        const m = resultModel(state, "direction");
        return {
            expl: m ? m.expl : A("detail.dir.none"),
            cols: ["detail.col.loud", "detail.col.bright"],
            rows: turn.map((i) =>
                row(DIR_NAMES[i], level(d.levelDb[i]), cell(fmtDb(d.brightnessDb[i]), "dB"), i === top),
            ),
            radar: m && m.viz && m.viz.kind === "radar" ? { rel: m.viz.rel, names: m.viz.names } : null,
        };
    },
};

/**
 * 这张卡点开后的内容。没有结果区段的卡（没测过）只给一句话和“去测”。
 * 有结果的卡（不论有效、过期还是要再测）都有重测按钮，和卡角的重测图标同一个动作（cardRetest）：
 * 按钮写重测的是哪一步。没测过的卡走准备页（方向写“去测方向”），和照常的流程一样。
 */
export function detailOf(id, state) {
    const card = cardOf(id, state);
    const step = STEP_OF[id];
    const cta = card.missing
        ? { key: step === "direction" ? "detail.dir.go" : "detail.go", step, steps: [step], prep: true, first: true }
        : cardRetest(id, state);
    if (card.missing)
        return {
            id,
            card,
            expl: A(id === "dir" ? "detail.dir.none" : "detail.none"),
            notes: [],
            rows: [],
            evidence: null,
            cta,
        };
    const body = BODY[id](state, state.results || {}, card);
    // 存疑的卡：和结果页同一句说明，放在最前面
    const doubt = card.doubt ? doubtNote(state, step) : null;
    const why = [
        ...(card.retest && card.why ? [A(card.why, { need: card.need })] : []),
        ...(doubt ? [A(doubt.key, doubt.vars)] : []),
    ];
    return {
        id,
        card,
        notes: [],
        rows: [],
        radar: null,
        voiceSpectrum: null,
        ...body,
        ...(why.length ? { notes: [...why, ...(body.notes || [])] } : {}),
        evidence: evidenceSpec(id, state),
        cta,
    };
}

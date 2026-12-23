// SPDX-License-Identifier: GPL-3.0-or-later
//
// 详情面板的纯逻辑冒烟（不要浏览器）：
//   ① 每张卡点开后的解释、表格、高亮行、说明；数字都来自快照，不写出 NaN 或 undefined；
//   ② 底部的按钮：有结果的卡（有效、过期、要再测）都能重测它所属的整步，和卡角的图标同一个动作，按钮写那一步；
//      底噪与电流声在增益过期时先带上增益；没测过的卡是“去测”（方向写“去测方向”）；方向的表格与雷达；
//   ③ 缺 bands、口水音 0 次、齿音高频段不可测、T20 作废、D/R 拍手太少（三种语言都写出数字）这几种缺口的写法；
//   ④ “首次测量”：这一步做完不止一次、而本区段没有上次的读数才标；方向数组异常时不画表；
//   ⑤ 证据画布的配置：哪几张卡画、取哪一步、哪一类是当前类；
//   ⑥ 反例：检查要能变红。
//
// 用法：node web-preview/tests/smoke-detail-core.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { readText } from "./lib/files.mjs";

const ROOT = repoRoot();
const run = createRun("详情面板逻辑");
const at = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const { detailOf } = await at("web/app/detail/detail-core.js");
const { cardsOf, cardRetest, CARD_ORDER, STEP_OF } = await at("web/app/report/report-core.js");
const { EVIDENCE_OF } = await at("web/app/detail/evidence-core.js");
const { SCENES, measured, staled, withSection } = await at("web-preview/mock/report-fixtures.js");
// 口水音的线为 null 的分支（旧的原生端、数据不全）：假数据里已有线，这里显式去掉
const noClickRef = (s) => ({ ...s, bands: { ...s.bands, clickModeratePerMin: null, clickHeavyPerMin: null } });
const { resultsFor } = await at("web-preview/mock/results.js");
const dict = (await at("web/app/detail/detail-strings.js")).default;
const flowDict = (await at("web/app/flow/flow-strings.js")).default;
const { format } = await at("web/shared/i18n.js");
const thresholds = JSON.parse(readText(ROOT, "thresholds.json"));

const withDir = (s) => {
    const o = structuredClone(s);
    Object.assign(o.results, resultsFor("direction"));
    o.steps.direction.status = "done";
    return o;
};
const base = withDir(SCENES.ready());
const keyOk = (k) => k in dict.zh || k in flowDict.zh;
const cellText = (c) => (c ? `${c.text}${c.unit || ""}` : "");
const allText = (d) =>
    JSON.stringify([d.expl, d.rows.map((r) => [r.label, cellText(r.abs), cellText(r.rel)]), d.notes]);

// ---- ① 每张卡 ----
for (const id of CARD_ORDER) {
    const s = id === "dir" ? base : measured();
    const d = detailOf(id, s);
    run.check(keyOk(d.expl.key), `${id}：解释的词条键 ${d.expl.key} 存在`);
    run.check(!/NaN|undefined|null/.test(allText(d)), `${id}：解释、表格与说明里没有 NaN 或 undefined`);
    for (const k of [...d.notes.map((n) => n.key), ...d.rows.map((r) => r.label.key).filter(Boolean)])
        run.check(keyOk(k), `${id}：词条键 ${k} 存在`);
    if (d.rows.length)
        run.check(
            d.rows.some((r) => r.hl),
            `${id}：表格里有高亮行`,
        );
    run.check(
        d.cols === undefined || d.rows.every((r) => !r.rel || d.cols.length > 1),
        `${id}：只有一列数值时不给相对值`,
    );
}
{
    const lv = detailOf("level", measured());
    run.eq(
        [lv.rows[0].label.key, lv.rows[0].hl, lv.cols.length],
        ["detail.r.tp", true, 2],
        "增益：第一行是真峰值并高亮，两列数值",
    );
    run.check(lv.rows[0].rel && /^[+−]/.test(lv.rows[0].rel.text), "增益：相对目标中心带正负号");
    run.eq(detailOf("noise", measured()).rows[0].label.key, "detail.r.nA", "底噪：A 计权的一行在最前并高亮");
}

// ---- ② 按钮、方向 ----
{
    const st = detailOf("sib", staled(SCENES.ready(), "gain"));
    run.eq(
        [st.cta && st.cta.key, st.cta && st.cta.steps, st.cta && st.cta.prep, st.cta && !!st.cta.first],
        ["flow.btn.retest.pos", ["position"], false, false],
        "过期的齿音卡：按钮写“重测位置”，重测它所属的整个位置步，不需要先去准备页",
    );
    const dirStale = detailOf("dir", staled(base, "position"));
    run.eq(
        [
            dirStale.card.stale,
            dirStale.cta && dirStale.cta.key,
            dirStale.cta && dirStale.cta.steps,
            dirStale.cta && dirStale.cta.prep,
        ],
        [true, "flow.btn.retest.dir", ["direction"], true],
        "方向过期卡：按钮是“重测方向”，先开准备页（要用户先转话筒）",
    );
    run.eq(
        [dict.zh["detail.dir.go"], dict.en["detail.dir.go"]],
        ["去测话筒指向", "Test the mic direction"],
        "“去测方向”词条",
    );
    // 有结果的卡都有重测按钮（有效的也有），和卡角的图标是同一个动作
    const ready = withDir(SCENES.ready());
    run.eq(
        CARD_ORDER.map((id) => {
            const c = detailOf(id, ready).cta;
            return [id, c && c.step, c && c.key];
        }),
        CARD_ORDER.map((id) => [id, STEP_OF[id], cardRetest(id, ready).key]),
        "每张有结果的卡（都有效）：详情里都有重测按钮，重测它所属的那一步",
    );
    for (const id of CARD_ORDER)
        run.eq(detailOf(id, ready).cta, cardRetest(id, ready), `${id}：详情的按钮和卡角的图标是同一个动作`);
    const fresh = detailOf("level", measured());
    run.eq(
        [fresh.cta && fresh.cta.key, fresh.cta && fresh.cta.steps],
        ["flow.btn.retest.gain", ["gain"]],
        "有效的卡也有重测按钮",
    );
    const lowc = detailOf("noise", SCENES.lowConfidence());
    run.eq(lowc.cta && lowc.cta.key, "flow.btn.retest.quiet", "要再测的卡也给重测按钮，写“重测底噪”");
    // 底噪要用增益步留下的说话电平：增益过期时只重测底噪必然是“再测”，详情的按钮先带上增益
    const gainStale = staled(SCENES.ready(), "gain");
    run.eq(
        [detailOf("noise", gainStale).cta.steps, detailOf("hum", gainStale).cta.steps],
        [
            ["gain", "quiet"],
            ["gain", "quiet"],
        ],
        "增益过期：底噪与电流声详情的按钮先重测增益再重测底噪",
    );
    run.eq(
        [detailOf("noise", gainStale).cta.key, detailOf("hum", gainStale).cta.key],
        ["flow.btn.retest.gainQuiet", "flow.btn.retest.gainQuiet"],
        "增益过期：底噪与电流声详情的按钮写“重测增益和底噪”（先开始的是增益步）",
    );
    run.check(
        lowc.notes.some((n) => n.key.startsWith("flow.cf.why.")),
        "要再测的卡把原因写在说明里",
    );
    const none = detailOf("dir", measured());
    run.eq(
        [
            none.expl.key,
            none.cta && none.cta.key,
            none.cta && none.cta.prep,
            none.cta && none.cta.first,
            none.rows.length,
        ],
        ["detail.dir.none", "detail.dir.go", true, true, 0],
        "方向没测：一句说明加“去测方向”，去的是准备页，不直接开始",
    );
    const miss = detailOf("room", buildMissingRoom());
    run.eq(
        [miss.expl.key, miss.cta.key, miss.cta.prep, miss.cta.first],
        ["detail.none", "detail.go", true, true],
        "没测过的卡：写“还没测”并给“去测”，走准备页（照常的流程）",
    );
    const dir = detailOf("dir", base);
    run.eq(dir.rows.length, 4, "方向：四行");
    run.eq(dir.rows.filter((r) => r.hl).length, 1, "方向：最响的一行高亮");
    run.check(dir.radar && dir.radar.rel.length === 4, "方向：有四点雷达");
    run.eq(
        dir.rows.map((r) => r.label.key),
        ["flow.dir.front", "flow.dir.side", "flow.dir.back", "flow.dir.other"],
        "方向：按话筒哪一面朝你叫，第一行是开始时的方向（正面朝你），不写角度",
    );
    {
        const turned = structuredClone(base);
        turned.results.direction = { ...turned.results.direction, currentIndex: 2 };
        const rows = detailOf("dir", turned).rows.map((r) => r.label.key);
        run.eq(
            rows,
            ["flow.dir.back", "flow.dir.other", "flow.dir.front", "flow.dir.side"],
            "方向：当前方向排第一行，叫法跟着录音的先后，不按当前方向重数",
        );
    }
    // 并列最响：只亮原下标最小的那一行（turn 把当前方向转到了第一位，所以要在原下标上比较）
    const tie = (levelDb, currentIndex) =>
        detailOf(
            "dir",
            withSection(base, "direction", { levelDb, brightnessDb: [-1, -2, -3, -4], currentIndex }),
        ).rows.map((r) => r.hl);
    run.eq(tie([-3, -2, -2, -9], 0), [false, true, false, false], "方向并列最响：只高亮第一个");
    run.eq(
        tie([-6, -2, -2, -9], 2),
        [false, false, false, true],
        "方向并列最响：当前方向转到第一位后仍按原下标取第一个",
    );
    run.eq(tie([0, -2, 0, -9], 0), [true, false, false, false], "方向并列最响：当前方向自己就是最响之一时亮它");
}
function buildMissingRoom() {
    const s = measured();
    delete s.results.reverb;
    return s;
}

// ---- ③ 缺口 ----
{
    const nb = measured();
    delete nb.bands;
    const d = detailOf("level", nb);
    run.eq([d.expl.key, d.rows[0].rel], ["detail.level.e0", null], "缺 bands：增益不写目标区间，也没有相对值");
    run.check(!detailOf("noise", nb).notes.some((n) => n.key === "detail.n.noise"), "缺 bands：底噪不写档位边界");
    const z = withSection(measured(), "click", { count: 0, perMinute: 0, loudestRelDb: 0, loudestDbfs: 0 });
    const m = detailOf("mouth", z);
    run.eq(
        [m.expl.key, m.rows.some((r) => r.label.key === "detail.r.loud")],
        ["detail.mouth.0", false],
        "口水音 0 次：不写最响一次",
    );
    const hit = detailOf(
        "mouth",
        noClickRef(withSection(measured(), "click", { count: 3, perMinute: 6, loudestRelDb: -24, loudestDbfs: -32.4 })),
    );
    run.eq(
        [hit.rows.find((r) => r.label.key === "detail.r.loud").label.vars.f, hit.notes.at(-1)],
        ["2", { key: "detail.mouth.loud", vars: { f: "2" } }],
        "口水音：最响一次只在详情里，说明只看 2 kHz 以上；频率取常量，不写在文案里",
    );
    run.eq(
        [hit.expl, hit.rows.find((r) => r.label.key === "detail.r.secs").abs],
        [
            { key: "detail.mouth.e", vars: { n: 6, s: "20" } },
            { text: "20", unit: "s", unitKey: undefined },
        ],
        "口水音：解释句与表里写按多少秒录音算的",
    );
    const noSecs = detailOf("mouth", withSection(measured(), "click", { count: 0, perMinute: 0, analysedSeconds: 0 }));
    run.eq(
        [noSecs.expl.key, noSecs.rows.some((r) => r.label.key === "detail.r.secs")],
        ["detail.mouth.none", false],
        "说话时长为 0：不写秒数",
    );
    run.eq([m.expl.key, m.expl.vars.s], ["detail.mouth.0", "20"], "口水音 0 次：写多少秒录音里没有检出");
    const hitNoSecs = detailOf(
        "mouth",
        withSection(measured(), "click", { count: 2, perMinute: 6, analysedSeconds: 0 }),
    );
    run.eq(
        [hitNoSecs.expl.key, hitNoSecs.expl.vars, hitNoSecs.rows.some((r) => r.label.key === "detail.r.secs")],
        ["detail.mouth.e0", { n: 6 }, false],
        "有次数但没有说话时长（旧的原生端、数据不全）：解释句不写秒数，也不画说话时长一行",
    );
    const tinySecs = detailOf(
        "mouth",
        withSection(measured(), "click", { count: 2, perMinute: 6, analysedSeconds: 0.4 }),
    );
    run.eq(tinySecs.expl, hitNoSecs.expl, "说话时长取整后是 0：同样不写秒数，和没有时长一样");
    run.eq(
        hit.notes.map((n) => n.key),
        ["detail.n.graded", "detail.mouth.loud"],
        "口水音的线缺失（旧的原生端）：只是不写线，仍按分了档写经验值说明",
    );
    // 相对值带符号：比说话电平高是 +，低是 −；说明句不写死高或低
    const loudSnap = (rel) =>
        withSection(measured(), "click", { count: 3, perMinute: 6, loudestRelDb: rel, loudestDbfs: -5 });
    const relOf = (d) => d.rows.find((r) => r.label.key === "detail.r.loud").rel.text;
    run.eq([relOf(detailOf("mouth", loudSnap(2.5))), relOf(hit)], ["+2.5", "−24.0"], "口水音：相对值带正负号");
    run.check(
        !/低于|高于/.test(dict.zh["detail.mouth.loud"] + dict.zh["detail.col.peak"]) &&
            !/\b(above|below) your/.test(dict.en["detail.col.peak"]),
        "口水音：列标题不写死高或低，正负由数字的符号表达",
    );
    const narrow = detailOf(
        "sib",
        withSection(measured(), "sibilance", { highBandDisabled: true, effectiveBandwidthHz: 8000 }),
    );
    run.eq(
        [narrow.expl.key, narrow.rows[1].abs.text],
        ["detail.sib.n", "—"],
        "齿音高频段不可测：写带宽原因，那一格是“—”",
    );
    const gated = detailOf(
        "room",
        withSection(measured(), "reverb", { gated: true, reliability: "retest", retestReason: "none", tone: "none" }),
    );
    run.eq([gated.expl.key, gated.rows.length], ["detail.room.none", 0], "T20 作废：只写原因，不画表");
    const humNone = detailOf(
        "hum",
        withSection(measured(), "hum", { kind: "none", overFloorDb: 0, energySharePct: 0 }),
    );
    run.eq([humNone.expl.key, humNone.rows.length], ["detail.hum.none", 0], "没检出电流声：一句话，没有表");
    const lower = detailOf("dr", withSection(measured(), "directRatio", { lowerBoundOnly: true }));
    run.check(lower.rows[0].abs.text.startsWith("≥"), "D/R 只报下限：数字前写“≥”");
    run.eq(
        lower.notes.map((n) => n.key),
        ["flow.cd.dr.lower", "flow.lines.dr"],
        "D/R 下限已到优秀的线：照样分档，先写只报下限，再写三档的线（同一句说明线是经验值）",
    );
    const lowerLow = detailOf(
        "dr",
        withSection(measured(), "directRatio", { lowerBoundOnly: true, drDb: 7, graded: false, tone: "none" }),
    );
    run.eq(
        lowerLow.notes.map((n) => n.key),
        ["detail.n.dr.lower"],
        "D/R 下限低于优秀的线：不分档，不写线，只写为什么不分档",
    );
    // D/R 拍手太少：详情的第一句是原因，“不到几次”取判拍手太少的那条线。按三种语言真的填一遍占位符：
    // 少传这个数时 JSON 会把 undefined 的值丢掉，只看键查不出来
    const few = detailOf("dr", SCENES.drFewClaps());
    const need = thresholds.direct_ratio.min_clean_claps.value;
    run.eq(
        few.notes[0],
        { key: "flow.cf.why.fewclaps", vars: { need } },
        "D/R 拍手太少：详情先写原因，需要几次取 direct_ratio.min_clean_claps",
    );
    for (const lang of ["zh", "en", "fr"]) {
        const line = format(flowDict[lang][few.notes[0].key], few.notes[0].vars);
        run.check(
            line.includes(String(need)) && !/undefined|NaN|\{\w+\}/.test(line),
            `${lang}：D/R 拍手太少的原因写出数字（${line}）`,
        );
    }
    run.check(
        /undefined/.test(format(flowDict.zh["flow.cf.why.fewclaps"], { need: undefined })),
        "反例：少传需要几次会写出 undefined，上面的检查查得出来",
    );
}

// ---- ③b 三档的线与较差时的提示：详情里写全 ----
{
    const keys = (d) => d.notes.map((n) => n.key);
    const over = SCENES.voicePoor();
    run.eq(
        keys(detailOf("dr", over)),
        ["flow.lines.dr", "flow.tip.dr"],
        "D/R 较差：三档的线（带经验值说明，不再单独写一句）、界面给的提示",
    );
    run.eq(
        keys(detailOf("plosive", over)),
        ["flow.lines.plosive", "detail.plosive.over", "flow.tip.pop-filter-or-back-off", "flow.rd.r"],
        "喷麦较差：线、超过线的字数、完整提示、推荐距离（提示里说“推荐距离范围”）",
    );
    run.eq(detailOf("plosive", over).notes[1].vars, { n: 18, k: 3, v: "+15" }, "喷麦较差：数超过较差那条线的字");
    run.eq(
        [detailOf("plosive", SCENES.voiceFair()).notes[1], detailOf("plosive", measured()).notes[1]],
        [
            { key: "detail.plosive.over", vars: { n: 20, k: 2, v: "+9" } },
            { key: "detail.plosive.over0", vars: { n: 6, k: 0, v: "+9" } },
        ],
        "喷麦一般、优秀：数超过一般那条线的字；一下都没有时写“没有一下超过”",
    );
    run.eq(
        detailOf("plosive", { ...over, bands: undefined }).notes.map((n) => n.key),
        ["flow.tip.pop-filter-or-back-off", "flow.rd.r", "detail.n.graded"],
        "缺 bands（旧的原生端）：不写线，也不数超过线的字",
    );
    run.eq(
        keys(detailOf("sib", over)),
        ["flow.lines.db", "flow.tip.angle-soften-de-ess", "detail.sib.lv"],
        "齿音较差：不说退后，所以不带推荐距离；最后说明两个频段的电平只用来和上次比",
    );
    run.eq(
        keys(detailOf("mouth", over)),
        ["flow.lines.mouth", "flow.tip.back-off-a-little", "flow.rd.r", "detail.mouth.loud"],
        "口水音较差：退后一点，带推荐距离；最后说明最响一次",
    );
    const head = SCENES.voiceMixedHeadset();
    run.eq(
        [keys(detailOf("plosive", head)), keys(detailOf("mouth", head))],
        [
            ["flow.lines.plosive", "detail.plosive.over", "flow.tip.pop-filter"],
            ["flow.lines.mouth", "flow.tip.back-off-a-little.nodist", "detail.mouth.loud"],
        ],
        "耳机麦：提示不涉及距离，也不写推荐距离",
    );
    run.eq(
        keys(detailOf("sib", SCENES.voiceMixed())),
        ["flow.lines.db", "detail.sib.lv"],
        "齿音一般：只有线，没有提示",
    );
    run.eq(
        keys(
            detailOf(
                "plosive",
                withSection(over, "plosive", { reliability: "retest", retestReason: "too-short", tone: "none" }),
            ),
        ).filter((k) => k.startsWith("flow.lines") || k.startsWith("detail.n.")),
        [],
        "喷麦要再测：没有结论，不写线，也不写“线是经验值”或“不分档”",
    );
    run.eq(
        keys(detailOf("sib", SCENES.sibNarrow())),
        ["detail.n.nograde", "detail.sib.lv"],
        "齿音比不了：不分档，不写线，说这一次不分档",
    );
    run.eq(
        keys(detailOf("mouth", noClickRef(measured()))),
        ["detail.n.graded", "detail.mouth.loud"],
        "口水音的线为 null：没有线，也没有提示",
    );
    const so = detailOf("sib", over);
    run.eq(
        so.rows.map((r) => [r.label.key, r.label.vars && r.label.vars.b, r.abs.text, r.hl]).slice(0, 3),
        [
            ["detail.r.vowel", "6–12 kHz", "+4.2", true],
            ["detail.r.lv", "3–6 kHz", "−12.0", false],
            ["detail.r.lv", "6–12 kHz", "−18.0", false],
        ],
        "齿音详情：比元音在第一行、高亮（和卡上的主数字一致），两个频段的电平在后",
    );
    run.eq(
        [so.expl.key, so.expl.vars],
        ["detail.sib.e", { b: "6–12 kHz", v: "+4.2", n: 6 }],
        "齿音详情：解释句写比元音和取了几处齿音的中位数",
    );
    const nv = detailOf("sib", withSection(over, "sibilance", { vowelEvents: 0 }));
    run.eq(
        [nv.expl.key, nv.rows.filter((r) => r.hl).map((r) => r.label.vars.b)],
        ["detail.sib.v0", ["6–12 kHz"]],
        "没有元音可比：写原因，高亮 6-12 kHz 的电平（卡上的数）",
    );
    const off = detailOf("sib", withSection(over, "sibilance", { highBandDisabled: true, effectiveBandwidthHz: 8000 }));
    run.eq(
        off.rows.some((r) => r.label.key === "detail.r.vowel"),
        false,
        "高频项关闭：不写对元音的比值",
    );
    const tipKeys = [
        "pop-filter-or-back-off",
        "pop-filter",
        "angle-soften-de-ess",
        "back-off-a-little",
        "back-off-a-little.nodist",
        "drink-water",
        "dr",
    ];
    run.check(
        tipKeys.every((k) =>
            [`flow.tip.${k}`, `flow.tip.s.${k}`].every((key) => key in flowDict.zh && key in flowDict.en),
        ),
        "每个提示 id 都有中英文词条，完整的与短句各一条",
    );
    run.check(
        ["flow.tip.angle-soften-de-ess", "flow.tip.s.angle-soften-de-ess"].every(
            (k) => !/再测对比|退后/.test(flowDict.zh[k]) && !/compare|step back/i.test(flowDict.en[k]),
        ),
        "齿音提示不说退后，也不说再测对比",
    );
}

// ---- ④ 首次测量 ----
// 快照的 previous 只含被重测换掉的区段；每一步另有 runs（做完过几次）。标“首次测量”要两条同时成立：
// 这一步 runs 不少于 2，且这张卡所在的区段没有 previous。
{
    const firsts = (s) =>
        cardsOf(s)
            .filter((c) => c.first)
            .map((c) => c.id);
    const s = measured();
    run.eq(firsts(s), [], "第一次整套测试（runs 都不超过 1）：谁都不标首次测量");
    for (const id of ["gain", "quiet", "room", "position"]) s.steps[id].runs = 1;
    s.steps.gain.runs = 2;
    s.steps.quiet.runs = 2;
    s.previous = { gain: structuredClone(s.results.gain) };
    const by = Object.fromEntries(cardsOf(s).map((c) => [c.id, c]));
    run.check(!!by.level.prev && !by.level.first, "增益重测过且有上次：走“上次 → 现在”，不标首次");
    run.eq(
        firsts(s),
        ["noise", "hum"],
        "底噪那一步 runs 为 2 而 previous 里没有它：底噪与电流声标首次测量；runs 为 1 的步骤不标",
    );
    s.previous.noise = structuredClone(s.results.noise);
    run.eq(firsts(s), [], "previous 里有底噪（电流声与它同一步）：两张卡都不标");
    // 上次有这个区段、只是那次读数不可用（要再测）：卡上没有“上次 → 现在”，但也不是首次测量
    s.previous = {
        noise: withSection(measured(), "noise", { reliability: "retest", retestReason: "voice-detected", tone: "none" })
            .results.noise,
    };
    run.eq(
        firsts(s),
        ["level"],
        "上次有底噪区段但那次读数不可用：底噪与电流声不标首次测量（增益 runs 为 2 且没有上次，仍标）",
    );
    s.previous = {};
    s.steps.quiet.runs = 1;
    run.eq(firsts(s), ["level"], "反例：底噪那一步 runs 回到 1，底噪与电流声不再标；增益 runs 为 2 且没有上次，仍标");
    const old = measured();
    old.steps.quiet.runs = 3;
    old.results.noise.stale = true;
    old.results.hum.stale = true;
    run.eq(firsts(old), [], "过期的卡没有结论，不标首次测量");
}
{
    const bad = withSection(withDir(SCENES.ready()), "direction", { levelDb: [1, 2, 3] });
    const d = detailOf("dir", bad);
    run.eq(
        [d.expl.key, d.rows.length, d.radar],
        ["detail.dir.none", 0, undefined],
        "方向数组长度不对：不画表，也不抛错",
    );
    const nan = detailOf(
        "dir",
        withSection(withDir(SCENES.ready()), "direction", { brightnessDb: [1, 2, Number.NaN, 4] }),
    );
    run.eq(nan.rows.length, 0, "方向数组里有非有限数：不画表");
}

// ---- ⑤ 证据画布的配置 ----
{
    const snap = (patch) => {
        const s = measured();
        for (const [id, rev] of Object.entries(patch)) s.steps[id].evidenceRev = rev;
        return s;
    };
    run.eq(Object.keys(EVIDENCE_OF).sort(), ["level", "mouth", "plosive", "sib"], "只有增益、喷麦、齿音、口水音画证据");
    for (const id of CARD_ORDER)
        run.eq(detailOf(id, measured()).evidence, null, `${id}：这一步没有证据（evidenceRev 为 0）不画`);
    const pl = detailOf("plosive", snap({ position: 3 })).evidence;
    run.eq(
        [pl.step, pl.rev, pl.focus, pl.kinds],
        ["position", 3, "plosive", ["plosive", "sibilance", "mouth"]],
        "喷麦：取位置步，三种事件都画，当前类是喷麦",
    );
    run.eq(detailOf("sib", snap({ position: 1 })).evidence.focus, "sibilance", "齿音：当前类是齿音");
    run.eq(detailOf("mouth", snap({ position: 1 })).evidence.focus, "mouth", "口水音：当前类是口水音");
    const lv = detailOf("level", snap({ gain: 2 })).evidence;
    run.eq([lv.step, lv.kinds, lv.focus], ["gain", [], null], "增益：取增益步，只有包络没有事件标记");
    for (const id of ["noise", "hum", "room", "dr"])
        run.eq(
            detailOf(id, snap({ gain: 1, quiet: 1, room: 1, position: 1 })).evidence,
            null,
            `${id}：证据不在载荷里，只给表格`,
        );
    const gone = snap({ position: 2 });
    delete gone.results.plosive;
    run.eq(detailOf("plosive", gone).evidence, null, "没测过的卡不画");
    run.eq(
        detailOf("plosive", staled(snap({ position: 1 }), "position")).evidence !== null,
        true,
        "过期的卡仍画那一次的证据（整块转灰由样式负责）",
    );
}

// ---- 增益没过关：存疑的三张卡在说明的最前面写原因，和结果页同一句 ----
{
    for (const [scene, key, want = ["noise", "room", "dr"]] of [
        ["doubtHigh", "flow.doubt.bad"],
        ["doubtUntested", "flow.doubt.untested"],
        // 过期的底噪写已过期，不写存疑
        ["doubtStale", "flow.doubt.stale", ["room", "dr"]],
        ["doubtBefore", "flow.doubt.before"],
    ]) {
        const s = SCENES[scene]();
        const noted = CARD_ORDER.filter((id) => detailOf(id, s).notes.some((n) => /^flow\.(doubt|qr)\./.test(n.key)));
        run.eq(noted, want, `${scene}：只有存疑的几项（${want}）的详情写为什么存疑`);
        run.eq(
            noted.map((id) => [detailOf(id, s).notes[0].key, detailOf(id, s).card.word]),
            want.map(() => [key, "flow.w.doubt"]),
            `${scene}：原因写在说明的最前面，卡上是存疑`,
        );
        run.eq(
            noted.map((id) => [Object.keys(detailOf(id, s).notes[0]), "doubtWhy" in detailOf(id, s).card]),
            want.map(() => [["key", "vars"], false]),
            `${scene}：详情和报告的卡一样只写存疑，不带结果页的原因和颜色`,
        );
    }
    const low = withSection(SCENES.ready(), "gain", { band: "quiet", tone: "amber" });
    run.eq(
        [detailOf("noise", low).notes[0].key, detailOf("room", low).card.word],
        ["flow.qr.lowgain", "flow.w.normal"],
        "增益偏低：底噪的详情写增益偏低，房混不受影响",
    );
    run.eq(detailOf("noise", SCENES.doubtLow()).notes[0].key, "flow.qr.toolowgain", "增益过低：底噪的详情写增益过低");
}

// ---- ⑥ 反例 ----
{
    const d = detailOf("level", measured());
    const broke = { ...d, rows: d.rows.map((r) => ({ ...r, abs: { text: "NaN" } })) };
    run.check(/NaN/.test(allText(broke)), "反例：表格里写出 NaN 会被查出");
    run.check(!/NaN/.test(allText(d)), "正例：正常读数没有 NaN");
    run.check(detailOf("level", measured()).cta !== null, "正例：有效的卡也给重测按钮");
}

run.finish();

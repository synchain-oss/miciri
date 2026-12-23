// SPDX-License-Identifier: GPL-3.0-or-later
//
// 词条检查：zh、en、fr 三种语言的键完全一致、占位符一致、en 与 fr 里没有汉字、没有 emoji 或字符图标；
// fr 的排版（冒号等标点前与书名号内侧是窄不换行空格，数字与单位之间是不换行空格，撇号是弯的）；
// 合并时键不重名；源码里用到的词条键都存在。再用坏样例证明这些检查会变红。
//
// 用法：node web-preview/tests/smoke-i18n.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";
import { listFiles, readText } from "./lib/files.mjs";
import { NBSP, NNBSP, frenchTypographyProblems, renderedFrenchProblems } from "./lib/french.mjs";

const ROOT = repoRoot();
const run = createRun("词条（zh、en 与 fr）");
const load = async (rel) => (await import(pathToFileURL(path.join(ROOT, rel)).href)).default;

// 汉字之外还要拦全角标点（：，（ 等）：en 词条里混进一个全角冒号，肉眼在等宽字体里很难发现
const FULLWIDTH_PUNCT = /[\u3000-\u303f\uff00-\uffef]/;
const HAN = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;
// © 与 ® 在 Unicode 里也算 Extended_Pictographic，但它们是文字符号（关于框的版权行要用 ©），不是图标
const PICTO = /(?![©®])[\p{Extended_Pictographic}✓✔⚠]/u;
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** 返回错误列表；空表表示通过。fr 缺省（旧调用方式）时只比 zh 与 en。 */
export function checkDict(zh, en, fr = null) {
    const errors = [];
    const zk = Object.keys(zh);
    const ek = Object.keys(en);
    for (const k of zk) if (!(k in en)) errors.push(`en 缺键 ${k}`);
    for (const k of ek) if (!(k in zh)) errors.push(`zh 缺键 ${k}`);
    if (fr) {
        const fk = Object.keys(fr);
        for (const k of zk) if (!(k in fr)) errors.push(`fr 缺键 ${k}`);
        for (const k of fk) if (!(k in zh)) errors.push(`zh 缺键 ${k}（fr 里有）`);
    }
    for (const k of zk.filter((x) => x in en)) {
        if (typeof zh[k] !== "string" || typeof en[k] !== "string" || !zh[k] || !en[k])
            errors.push(`${k} 必须是非空字符串`);
        if (placeholders(zh[k]).join() !== placeholders(en[k]).join()) errors.push(`${k} 两种语言的占位符不一致`);
        if (HAN.test(en[k])) errors.push(`${k} 的 en 里有汉字`);
        if (PICTO.test(zh[k]) || PICTO.test(en[k])) errors.push(`${k} 里有 emoji 或字符图标，图标一律用描边 SVG`);
        if (fr && k in fr) {
            if (typeof fr[k] !== "string" || !fr[k]) {
                errors.push(`${k} 的 fr 必须是非空字符串`);
                continue;
            }
            if (placeholders(zh[k]).join() !== placeholders(fr[k]).join()) errors.push(`${k} 的 fr 占位符与 zh 不一致`);
            if (HAN.test(fr[k])) errors.push(`${k} 的 fr 里有汉字`);
            if (PICTO.test(fr[k])) errors.push(`${k} 的 fr 里有 emoji 或字符图标`);
            for (const p of frenchTypographyProblems(fr[k])) errors.push(`${k} 的 fr 排版：${p}`);
        }
    }
    return errors;
}

/** 去掉行尾的 // 注释；引号里的 // 不算注释（按引号配对逐字符扫，认反斜杠转义）。 */
export function stripLineComment(line) {
    let quote = null;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote) {
            if (c === "\\") i++;
            else if (c === quote) quote = null;
        } else if (c === '"' || c === "'" || c === "`") {
            quote = c;
        } else if (c === "/" && line[i + 1] === "/") {
            return line.slice(0, i);
        }
    }
    return line;
}

/**
 * 页面层源码（非词条文件）里，字符串字面量不得夹全角标点：面向用户的标点要随语言走，必须在词条里。
 * 先去掉整行注释与行尾注释再扫；只用在外壳页面层，开发者向的报错文案不在此列。
 * @returns {string[]} 命中的行
 */
export function findFullwidthLiterals(src) {
    const hits = [];
    for (const raw of src.split("\n")) {
        const line = stripLineComment(raw);
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
        for (const m of line.matchAll(/"[^"\n]*"|`[^`\n]*`|'[^'\n]*'/g)) {
            if (FULLWIDTH_PUNCT.test(m[0])) hits.push(raw.trim());
        }
    }
    return hits;
}

/**
 * 维护者审阅后定下的用语：词条里不再出现旧说法。返回违反的规则列表（每条带键与规则名）。
 * 中文：左右两个声道一律叫“声道”，不用“路”“通道”；界面不预设用户在唱歌；步骤名是“连接”与“底噪”，不再是“接通”与“安静”；
 *   峰值不写“真峰值”（detail.r.tp 与采样峰值同表对照，要区分，是唯一例外）。
 * 英文与法语：不再有步骤名 Quiet 与 Silence，不再让人 sing 与 chanter，法语的左右两个声道写 canal，不写 voie。
 * 目标范围写“目标区间”（zh）、target range（en）、plage cible（fr），不写 目标区、目标区域、target zone、zone cible；
 *   话筒写“话筒”（zh）、mic（en）、micro（fr），不写 麦克风、microphone；电平表写“电平表”（zh）、level meter（en）、
 *   indicateur de niveau（fr，整个控件），不写 电平条、level bar、barre de niveau。
 * 三种语言都管：左栏信号药丸（meter.sig.*）里不写省略号字符 …（U+2026）。药丸用 10 px 的等宽字、字距 1 px，1× 下 … 糊成一条
 *   6 px 的实线，读成下划线；维护者写的就是三个句点，在 1× 下是清楚的三个点。
 * allow：规则的 allow 列出允许的键；keys 限定规则只管哪些键。“保持安静”“安静下来”是形容词，“已接通”是动词，都不算步骤名。
 */
const PILL_ELLIPSIS = {
    name: "药丸里的省略号写三个句点（… 在 1× 的等宽小字里糊成下划线）",
    re: /…/,
    keys: /^meter\.sig\./,
};
/**
 * 第二批的用语（维护者第二次审阅）：
 * 中文：步骤与测量叫“房混”“距离”“指向”，实际的屋子才写“房间”、人站的地方才写“位置”；指向这一步是“可选”，不是“进阶”；
 *   朗读，不是“念”（口语里的“s 念轻一点”与要念出来的那段话是例外）；测试素材，不是“字表”；背景噪声，不是“本底”（也不写“标准”）；
 *   样本波形、最显著的样本，不是“证据波形”“最重的一下”；A 加权，不是“计权”；档位词：优秀、良好、房混较大、房混严重、
 *   无法得出结论、指向正确、话筒可能指向错误、未测试。
 * 英文与法语：按同样的意思，步骤名是 Room reverb / Distance / Mic direction（法语 Réverbération / Distance / Orientation），
 *   不再有 Optional 之外的 Advanced（法语 Avancé）；档位词 good 只给增益，噪声、喷麦、齿音、口水音、D/R 的最高档叫 Excellent。
 * strip：先把这些说法去掉再查（正当用法）；keys：规则只管这些键。
 */
const ROOM_OK =
    /换个房间|换了房间|已更换房间|房间已更换|这个房间|房间里|先处理房间|多的房间|房间越干|我换了房间|软家具和窗帘多的房间/g;
// 报告页顶“工程里存的上次结果”那一行：“动过增益、位置或房间”说的是实际的动作，三个词对着下面“做了调整？”格里的三个按钮
// （我调了增益、我挪了位置、我换了房间），不是步骤名，位置与房间照写
const RESTORED_KEYS = ["report.restored", "report.restored.range", "report.restored.undated"];
// 距离卡上“调整位置后请重测”两句：叫人实际动一动再测，说的是动作，位置照写
const DIST_RETEST_KEYS = ["report.dist.compare-hint", "report.dist.s.pending"];
const HUM_KEYS = /^(?:flow\.(?:cd\.hum\.note|qr\.hum\.e|qr\.humweak\.e)|detail\.(?:hum\.e|col\.floor))$/;
const GRADE_LINE_KEYS = /^flow\.lines\.|^detail\.n\.(?:noise|dr\.lower)$/;
// 大字页“位置”的自然朗读那一页：{sec} 是这一段的总秒数（倒计时是旁边的大数字），不是剩余秒数，所以句子里不能说“还剩”
const POS_NATURAL_KEY = /^flow\.rm\.pos\.n$/;
// 方向页大字页的指令：话筒朗读写 Read、Lisez（和准备页、“保持距离和音量”那一句一致）
const DIR_RUN_KEYS = /^flow\.rm\.dir\./;
// 用话筒的哪一面造句的大字页指令，要说清是这一面“朝向你”（正面、侧面、背面只是面的名字）
const FACE_YOU_KEYS = /^flow\.rm\.dir\.(?:at|back|redo|cf\.1)$/;
// 法语界面一律用 vous：不出现 tu 的代词与物主词，句首也不出现 tu 形的命令式（Vérifie、Clique、Lis……）
// 增益这一步的例子：用户要“尽可能大声地发声”，只在录音大字页明说“也可以唱或读你自己的内容”，这里的“唱”是给用户的选项，
// 不是预设用户在唱歌，其余词条仍不写
const GAIN_SING_KEYS = ["flow.rm.gain.also"];
// “别动位置”那一句（连接页与增益准备页）与报告页调整格的确认框标题：说的是人站的地方、实际挪动，位置照写
const STAY_KEYS = ["flow.pp.stay", "report.chg.t.pos"];
const FR_TU =
    /(?<![\p{L}])(?:tu|toi|ton|ta|tes)(?![\p{L}])|(?:^|[.!?:;»]\s*|\u202f[:;?!]\s*)(?:Vérifie|Clique|Lis|Choisis|Teste|Regarde|Utilise|Mets|Place|Reste|Fais|Prends|Active|Désactive|Ajoute|Retire|Essaie|Réessaie|Ouvre|Ferme|Garde|Évite|Éteins|Attends|Parle|Lance|Tourne|Rapproche|Éloigne|Baisse|Augmente|Règle|Sélectionne|Relis|Refais)(?![\p{L}-])/u;
export const TERM_RULES = {
    zh: [
        PILL_ELLIPSIS,
        { name: "左路、右路、两路、一路、每路、{ch}路（应写声道）", re: /[左右两一每]路|\}路/ },
        { name: "通道（应写声道）", re: /通道/ },
        { name: "真峰值（应写峰值）", re: /真峰值/ },
        { name: "步骤名接通（应写连接）", re: /(?<!已)接通/ },
        {
            name: "步骤名安静（应写底噪）",
            re: /(?<!保持)安静(?!下来|时)/,
            allow: ["phrase.result.insufficient-points"],
        },
        {
            name: "唱（不预设用户在唱歌，应写发声或录音）",
            re: /唱/,
            allow: ["phrase.preset.singing", ...GAIN_SING_KEYS],
        },
        { name: "目标区、目标区域（应写目标区间）", re: /目标区(?!间)/ },
        { name: "麦克风（应写话筒）", re: /麦克风/ },
        { name: "电平条（应写电平表）", re: /电平条/ },
        {
            name: "房间（步骤、测量与结果应写房混；实际的屋子才写房间）",
            re: /房间/,
            strip: ROOM_OK,
            allow: RESTORED_KEYS,
        },
        {
            name: "位置（步骤与结果应写距离；人站的地方、实际挪动才写位置）",
            re: /位置/,
            allow: [
                "flow.pp.gain.1",
                "flow.pp.room.l",
                "flow.pp.room.1",
                "flow.pp.dir.3",
                "flow.pp.pos.l",
                ...STAY_KEYS,
                "flow.rm.room.sub",
                "flow.pr.e.unknown",
                "flow.tip.s.pop-filter",
                "report.chg.pos",
                ...DIST_RETEST_KEYS,
                ...RESTORED_KEYS,
                "report.fx.rs2.h",
                "detail.ev.aria.ev",
                "phrase.action.try-again",
            ],
        },
        {
            name: "方向（话筒方向检查这一步、卡与结果应写指向；四个朝向的“方向”不动）",
            re: /方向检查|测一下方向|重测方向|去测方向|看方向结果|话筒方向|(?:检查|查)方向|^方向$|下一步：方向/,
        },
        { name: "进阶（指向这一步是“可选”）", re: /进阶/ },
        { name: "念（应写朗读）", re: /念/, allow: ["flow.rm.natural", "flow.tip.angle-soften-de-ess"] },
        { name: "字表（应写测试素材、爆破音素材、齿音素材）", re: /字表/ },
        { name: "本底（应写背景噪声）", re: /本底/ },
        { name: "电流声那几行不写“标准”（应写背景噪声）", re: /标准/, keys: HUM_KEYS },
        { name: "电流声那几行不评价底噪好坏（会和卡上的档位矛盾）", re: /底噪(?:不错|一般)/, keys: HUM_KEYS },
        { name: "证据波形（应写样本波形）", re: /证据/ },
        { name: "最重的一下（应写最显著的样本）", re: /最重/ },
        { name: "计权（应写加权）", re: /计权/ },
        { name: "{sec} 是这一段的总秒数，不是剩余秒数，不写“还剩”", re: /剩/, keys: POS_NATURAL_KEY },
        { name: "话筒的哪一面造句，要写“朝向你”", re: /^(?!.*朝向你)/, keys: FACE_YOU_KEYS },
        {
            name: "档位词按第二批：优秀、良好、房混较大、房混严重、无法得出结论、指向正确、话筒可能指向错误、未测试",
            re: /^(?:好|合适|偏混|很混|不确定|方向对|可能放反|未测)$/,
            keys: /^flow\.(?:w|cf)\./,
        },
    ],
    en: [
        PILL_ELLIPSIS,
        {
            name: "步骤名 Quiet（应写 Noise floor）",
            re: /\bQuiet\b|\bquiet (?:re-?)?test\b|(?:[Tt]est|[Gg]ain,?(?: and)?|\band) quiet\b/,
        },
        {
            name: "sing（不预设用户在唱歌）",
            re: /\bsing(?:s|ing)?\b|\bsang\b/i,
            allow: ["phrase.preset.singing", ...GAIN_SING_KEYS],
        },
        { name: "target zone（应写 target range）", re: /\btarget zone\b/i },
        { name: "microphone（应写 mic）", re: /\bmicrophone\b/i },
        { name: "level bar（应写 level meter）", re: /\blevel bar\b/i },
        {
            name: "room（步骤、测量与结果应写 room reverb；实际的屋子才写 room）",
            re: /\broom\b(?! reverb)/i,
            strip: /(?:[Tt]his|another|a|the|in the) room(?! reverb)|I changed the room|Room changed|The room has been changed|deal with the room/g,
            allow: RESTORED_KEYS,
        },
        {
            name: "position（步骤与结果应写 distance；人站的地方、实际挪动才写 position）",
            re: /\bposition\b/i,
            strip: /recording position|The position was adjusted|I moved my position|between positions|(?:last|current) position/g,
            allow: [...RESTORED_KEYS, ...DIST_RETEST_KEYS, ...STAY_KEYS],
        },
        {
            name: "direction（话筒方向检查应写 mic direction；四个朝向的 directions 不动）",
            re: /(?<!mic )\b[Dd]irection check|\b(?:[Cc]heck|[Tt]est|[Ss]ee) (?:the )?direction\b|\bRe-test (?:only )?(?:the )?direction\b|^Direction$|^Direction \(/,
        },
        { name: "advanced（指向这一步是 Optional）", re: /\badvanced\b/i },
        { name: "word list（应写 test material 或 words）", re: /\bword lists?\b/i },
        { name: "evidence（应写 sample waveform）", re: /\bevidence\b/i },
        { name: "heaviest（应写 most prominent sample）", re: /\bheaviest\b/i },
        {
            name: "电流声那几行写 background noise，不写 noise floor",
            re: /\bnoise floor\b/i,
            keys: HUM_KEYS,
        },
        {
            name: "档位词：最高档叫 Excellent，Good 只给增益",
            re: /^Good$/,
            keys: /^flow\.w\.(?:v|snr)\.good$/,
        },
        { name: "阈值句里最高档写 excellent", re: /\bgood\b/i, keys: GRADE_LINE_KEYS },
        {
            name: "{sec} 是这一段的总秒数，不是剩余秒数，不写 left、remaining",
            re: /\bleft\b|\bremaining\b/i,
            keys: POS_NATURAL_KEY,
        },
        { name: "方向页的指令写 Read，不写 Speak（中文是朗读）", re: /\bSpeak\b/, keys: DIR_RUN_KEYS },
        {
            name: "档位词按第二批：Strong reverb、Severe reverb、Inconclusive、Aimed correctly",
            re: /^(?:Echoey|Very echoey|Not sure|Facing well|May be reversed)$/,
            keys: /^flow\.w\./,
        },
    ],
    fr: [
        PILL_ELLIPSIS,
        {
            name: "步骤名 silence（应写 bruit de fond）",
            re: /\bsilence\b/i,
        },
        { name: "voie（应写 canal）", re: /\bvoies?\b/i },
        {
            name: "chanter（不预设用户在唱歌）",
            re: /\bchant(?:e|ez|ons|er|ent|ant)?\b/i,
            allow: ["phrase.preset.singing", ...GAIN_SING_KEYS],
        },
        { name: "zone cible（应写 plage cible）", re: /\bzone cible\b/i },
        { name: "microphone（应写 micro）", re: /\bmicrophone\b/i },
        { name: "barre de niveau（整个控件叫 indicateur de niveau）", re: /\bbarre de niveau\b/i },
        {
            name: "pièce（步骤、测量与结果应写 réverbération；实际的屋子才写 pièce）",
            re: /\bpièce\b/i,
            strip: /[Cc]ette pièce|dans (?:cette|la|une) pièce|de pièce|La pièce a été changée|Pièce modifiée|la pièce est plus sèche|d’abord de la pièce/g,
            allow: RESTORED_KEYS,
        },
        {
            name: "position（步骤与结果应写 distance；人站的地方、实际挪动才写 position）",
            re: /\bposition\b/i,
            strip: /position d’enregistrement|La position a été ajustée|de position|entre les positions|position (?:précédente|actuelle)/g,
            allow: [...RESTORED_KEYS, ...DIST_RETEST_KEYS, ...STAY_KEYS, "phrase.action.try-again"],
        },
        {
            name: "orientation（话筒方向检查的句子写 l’orientation du micro）",
            re: /vérification d’orientation|(?:Vérifier|Vérifiez|Tester|Retester|retestez) (?:seulement )?l’orientation(?! du micro)|résultat d’orientation(?! du micro)/,
        },
        { name: "avancé（指向这一步是 facultatif）", re: /\bavancée?\b/i },
        { name: "liste de mots（应写 texte de test 或 mots）", re: /\blistes? de mots\b/i },
        { name: "电流声那几行写 bruit ambiant", re: /au-dessus du bruit de fond/i, keys: HUM_KEYS },
        { name: "电流声那几行不评价底噪好坏", re: /bruit de fond est (?:bon|moyen)/i, keys: HUM_KEYS },
        {
            name: "档位词：最高档叫 Excellent，Bien 只给增益",
            re: /^Bien$/,
            keys: /^flow\.w\.(?:v|snr)\.good$/,
        },
        { name: "阈值句里最高档写 excellent", re: /\bbien\b|« bien »/i, keys: GRADE_LINE_KEYS },
        {
            name: "{sec} 是这一段的总秒数，不是剩余秒数，不写 encore、restant",
            re: /\bEncore\b|\brestants?\b|\brestent\b/i,
            keys: POS_NATURAL_KEY,
        },
        { name: "方向页的指令写 Lisez，不写 Parlez（中文是朗读）", re: /\bParlez\b/, keys: DIR_RUN_KEYS },
        { name: "法语界面一律用 vous，不写 tu 的代词、物主词与命令式", re: FR_TU },
        {
            name: "档位词按第二批：Réverbération forte、Réverbération sévère、Non concluant",
            re: /^(?:Réverbérante|Très réverbérante|Peut-être à l’envers)$/,
            keys: /^flow\.w\./,
        },
        { name: "Incertain 只用于底噪存疑", re: /^Incertain$/, keys: /^flow\.w\./, allow: ["flow.w.doubt"] },
    ],
};
/** @returns {string[]} 违反的规则，每条形如 “键：规则名” */
export function termProblems(dict, rules = TERM_RULES) {
    const out = [];
    for (const lang of Object.keys(rules)) {
        for (const [k, v] of Object.entries(dict[lang] || {})) {
            for (const r of rules[lang]) {
                if ((r.allow || []).includes(k) || (r.keys && !r.keys.test(k))) continue;
                if (r.re.test(r.strip ? v.replace(r.strip, "") : v)) out.push(`${lang} ${k}：${r.name}`);
            }
        }
    }
    return out;
}

/**
 * 中文文档里的用语也跟界面一致：左右两个声道不写“两路”“一路”“每路”“通道”，步骤名是“连接”，不是“接通”（“已接通”是动词）。
 * 只管面向读者的用语；算法文档里作为技术术语的“真峰值”与标定数据来源“唱歌位置”不在这里。CHANGELOG 记着旧说法的改名，不扫。
 * @returns {string[]} 命中的行，每条形如 “行号：规则名”
 */
export const DOC_TERM_RULES = [
    { name: "声道写“声道”，不写“两路”“一路”“每路”“通道”", re: /[左右两一每哪]一?路|\}路|通道/ },
    { name: "步骤名是“连接”，不是“接通”", re: /(?<!已)接通/ },
    { name: "电平读数的目标范围写“目标区间”，不写“目标区”“目标区域”", re: /目标区(?!间)/ },
    { name: "话筒写“话筒”，不写“麦克风”", re: /麦克风/ },
    { name: "电平表写“电平表”，不写“电平条”", re: /电平条/ },
];
/** 英文文档（含中英同页的 KNOWN_ISSUES 与 DAW_COMPATIBILITY）里的同一组用语：目标范围写 target range，电平表写 level meter。 */
export const DOC_TERM_RULES_EN = [
    { name: "目标范围写 target range，不写 target zone", re: /\btarget zone\b/i },
    { name: "电平表写 level meter，不写 level bar", re: /\blevel bar\b/i },
];
/**
 * 第二批的步骤名与用语，只管面向用户的文档（README、使用指南、已知问题）：算法与架构文档里的“房间”“位置”是技术说法，不在此列。
 * 步骤叫房混、距离、指向（可选）；素材不叫字表；朗读不叫念；按钮是“重测上一项”“重测最后一项”；波形叫样本波形。
 */
export const DOC_UI_RULES = [
    {
        name: "步骤名是房混、距离、指向，不是房间、位置、方向",
        re: /房间步|位置步|方向步|房间、位置、方向|\| (?:房间|位置|方向)|### \d\. (?:房间|位置|方向)/,
    },
    { name: "指向这一步是“可选”，不是“进阶”", re: /进阶/ },
    { name: "测试素材，不是字表", re: /字表/ },
    { name: "按钮是“重测上一项”“重测最后一项”", re: /回到上一个[”“]|重测最后一个/ },
    { name: "样本波形，不是证据波形", re: /证据波形/ },
    // 文档里引用界面上的字，要和界面一致：报告页的按钮问句、喷麦卡上的“几个字超过线”、档位词
    { name: "报告页的问句是“做了调整？”", re: /做了改动/ },
    {
        name: "差一下时大字写“采集到足够的素材后会自动结束”（继续的那段写“测量完成后会自动继续”），不写“再拍一下就自动…”",
        re: /再拍一下就自动/,
    },
    { name: "喷麦卡写“超过最低标准线”，不写“超过较差线”", re: /个字超过较差线/ },
    { name: "档位词是“优秀、一般、较差”，不写“好、一般、差”", re: /好、一般、差/ },
];
export const DOC_UI_RULES_EN = [
    {
        name: "Step names are Room reverb, Distance, Mic direction (optional)",
        re: /Room, Position|\| (?:Room(?! reverb)|Position|Direction)\b|### \d\. (?:Room(?! reverb)|Position|Direction)\b|\b(?:position|direction) step\b(?<!mic direction step)|(?<!mic )\bDirection \((?:advanced|optional)\)/i,
    },
    { name: "Test material, not word lists", re: /\bword lists?\b/i },
    { name: "Sample waveform, not evidence waveform", re: /\bevidence waveform\b/i },
    { name: "Most prominent sample, not heaviest pop", re: /\bheaviest (?:single )?pop\b/i },
    // 文档里引用界面上的字，要和界面一致：报告页的按钮问句、喷麦卡上的“几个字超过线”、档位词、齿音提示、比值的叫法
    { name: "The report asks “Any adjustments?”", re: /Made an? (?:adjustment|change)\?/ },
    { name: "The report button is “I moved my position”", re: /\*I moved\*/ },
    {
        name: "One short of the end the big line says “It finishes by itself once enough audio is collected”",
        re: /one more and it finishes/i,
    },
    { name: "The plosive card says “words over the minimum standard line”", re: /words over the Poor line/ },
    {
        name: "The top grade is excellent, not good (good is only the gain's fit grade)",
        re: /graded good, fair|\bis good(?:,| and (?:under|over|at least|above|below))|"good", "fair"|\band good$/i,
    },
    { name: "It is the direct-to-reverb ratio (D/R), not direct-to-room", re: /direct-to-room/i },
    {
        name: "The step is Distance: re-test the distance, not the position",
        re: /\bre-?test(?:ing)? the position\b|call the position\b/i,
    },
    { name: "The sibilance tip no longer mentions de-essing", re: /de-ess after recording/i },
];
export const DOC_UI_FILES = ["README.zh-CN.md", "docs/USER_GUIDE.zh-CN.md", "docs/KNOWN_ISSUES.md"];
export const DOC_UI_FILES_EN = ["README.md", "docs/USER_GUIDE.md", "docs/KNOWN_ISSUES.md"];
export const DOC_TERM_FILES_EN = [
    "README.md",
    "docs/USER_GUIDE.md",
    "docs/KNOWN_ISSUES.md",
    "docs/DAW_COMPATIBILITY.md",
];
export const DOC_TERM_FILES = [
    "README.zh-CN.md",
    "docs/USER_GUIDE.zh-CN.md",
    "docs/KNOWN_ISSUES.md",
    "docs/DAW_COMPATIBILITY.md",
    "docs/HOST_PROBE.md",
    "docs/ARCHITECTURE.md",
    "docs/ALGORITHMS.md",
    "tests/host/README.md",
];
/**
 * 文档里照抄界面上的字的地方：每一条是 [文件, 语言, 引文, 词条键]。引文必须出现在文件里（折行按一个空格算），并且等于词条（{k}、{n} 当作 1、N 写，
 * 不换行空格当作普通空格，末尾的句号可以省）。界面文字改了而文档没跟上，这里就变红；旧说法的黑名单（DOC_UI_RULES）管不到的新改动靠它兜住。
 */
export const DOC_UI_QUOTES = [
    ["docs/USER_GUIDE.md", "en", "Any adjustments?", "report.acts"],
    ["docs/USER_GUIDE.md", "en", "I changed the gain", "report.chg.gain"],
    ["docs/USER_GUIDE.md", "en", "I moved my position", "report.chg.pos"],
    ["docs/USER_GUIDE.md", "en", "I changed the room", "report.chg.room"],
    ["docs/USER_GUIDE.md", "en", "It finishes by itself once enough audio is collected", "flow.rm.one.end"],
    ["docs/USER_GUIDE.md", "en", "It moves on by itself once the measurement is done", "flow.rm.one.next"],
    ["docs/USER_GUIDE.md", "en", "We already have the audio we need. Press Finish to stop early.", "flow.rm.one.sub"],
    ["docs/USER_GUIDE.md", "en", "Adjust the gain", "flow.gate.fix"],
    ["docs/USER_GUIDE.md", "en", "Continue anyway", "flow.gate.go"],
    ["docs/USER_GUIDE.md", "en", "Uncertain", "flow.w.doubt"],
    ["docs/USER_GUIDE.md", "en", "Uncertain: gain too low", "flow.cf.doubt.low"],
    ["docs/KNOWN_ISSUES.md", "en", "1/N words over the minimum standard line", "flow.cd.plosive.over.h"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "做了调整？", "report.acts"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "我调了增益", "report.chg.gain"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "我挪了位置", "report.chg.pos"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "我换了房间", "report.chg.room"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "采集到足够的素材后会自动结束", "flow.rm.one.end"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "测量完成后会自动继续", "flow.rm.one.next"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "我们已经有了需要的素材，点击“结束”提前退出。", "flow.rm.one.sub"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "去调增益", "flow.gate.fix"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "仍要继续", "flow.gate.go"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "存疑", "flow.w.doubt"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "存疑：增益过低", "flow.cf.doubt.low"],
    ["docs/USER_GUIDE.zh-CN.md", "zh", "存疑：增益偏低", "flow.cf.doubt.quiet"],
    ["docs/KNOWN_ISSUES.md", "zh", "1/N 个字超过最低标准线", "flow.cd.plosive.over.h"],
];
/** @returns {string[]} 问题列表；空表表示这条引文在文件里、并且和词条一致 */
export function docQuoteProblems(docText, dict, [file, lang, quote, key]) {
    const out = [];
    const norm = (t) =>
        t
            .replace(/[\u00a0\u202f]/g, " ")
            .replace(/\{k\}/g, "1")
            .replace(/\{n\}/g, "N");
    const have = dict[lang] && dict[lang][key];
    if (typeof have !== "string") return [`${file}：词条 ${lang} ${key} 不存在`];
    if (norm(have).replace(/[.。]$/, "") !== quote.replace(/[.。]$/, ""))
        out.push(`${file}：引文“${quote}”与词条 ${lang} ${key}（“${norm(have)}”）不一致`);
    // 文档里一句话会折行，按空白折成一个空格再找
    if (!docText.replace(/\s+/g, " ").includes(quote))
        out.push(`${file}：没有找到引文“${quote}”（词条 ${lang} ${key}）`);
    return out;
}
export function docTermProblems(text, rules = DOC_TERM_RULES) {
    const out = [];
    text.split("\n").forEach((line, i) => {
        for (const r of rules) if (r.re.test(line)) out.push(`${i + 1}：${r.name}`);
    });
    return out;
}

/**
 * 句号：完整的句子句末有句号（中文“。”，英文与法语“.”）；按钮、标题、药丸、标签、步骤名、短语式的提示不加。
 * 只靠键名分不出“整句”和“短语”，所以分五层：
 *   0. SENTENCE_SUFFIX：按键名后缀认整句：.e（说明）、.b（正文）、.l（导语）、.sub（副句）、.body（正文）这几类键本来就是整段的话，
 *      三种语言句末都要有句末标点；清单漏掉某一条时，由后缀这一层兜住（大字页的副句 flow.rm.one.sub 三种语言同时漏了，
 *      “三种语言一致”那一层就查不出来）；
 *   1. SENTENCE_KEYS：已定为整句的词条，三种语言句末都要有句末标点（句号、问号或感叹号，后面可跟收尾的引号或括号）；
 *   2. PHRASE_KEYS：按键名认出的按钮、步骤名、标题、药丸、指令行与报告里的动作条（report.fx.*.a1、.a2、.a3），句末不得写句号（药丸的三个句点“...”不算句号）；
 *   3. 中文一条词条里已经有两句（句号后面还有字），末尾就必须也有句末标点，不能只给前一句收尾；读屏名（.aria）是拼接出来的，不管；
 *   4. 英文与法语照中文的意思写：同一个键，中文收句号、英法也收，中文不收、英法也不收。
 * 清单外的短语式提示（准备页的清单项、大字页的状态行、报告的动作条）按短语处理，不要求也不禁止。
 */
export const SENTENCE_KEYS = [
    "phrase.ready",
    "phrase.result.consistent",
    "common.scale.lockedLegacy",
    "flow.cn.lead.first",
    "flow.cn.phones",
    "flow.cn.monitor",
    "flow.pp.stay",
    "flow.rm.dir.relax",
    "flow.qr.lowgain",
    "flow.qr.toolowgain",
    "report.chg.none",
    "flow.cn.mic.hint",
    "flow.cn.blocked",
    "flow.cn.lead.ok",
    "flow.cn.lead.ok.st",
    "flow.pp.gain.l",
    "flow.pp.dir.1",
    "flow.pp.dir.2",
    "flow.pp.dir.3",
    "flow.rm.need.ready",
    "flow.rm.quiet.spoiled",
    "flow.pr.e.unknown",
    "flow.pr.e.conflicting",
    "flow.rs.more",
    "flow.rs.more.one",
];
export const SENTENCE_SUFFIX = /\.(e|b|l|sub|body)$/;
// 维护者定稿时不写句号的说明行：键名带 .sub，但不按后缀当整句查；三种语言的句末仍要一致（第 4 层）
export const SENTENCE_SUFFIX_EXEMPT = ["shell.langpick.sub"];
export const PHRASE_KEYS =
    /^flow\.step\.|^flow\.btn\.|\.t0?$|\.cmd$|\.h$|^meter\.sig\.(?!.*aria)|^common\.(cancel|close|scale\.(title|overflow|keep))$|^flow\.rm\.(start|end|cancel)$|^flow\.rs\.nobands$|^report\.fx\.[\w.-]+\.a\d$/;
// 药丸的三个句点“...”不是句号：句点前面还是句点就不算
const SENT_END = {
    zh: /[。！？][”」）)]*$/,
    en: /(?<!\.)[.!?]["”’)]*$/,
    fr: new RegExp(`(?<!\\.)[.!?](?:[${NNBSP}${NBSP}]?[»”)])*$`),
};
const PLAIN_PERIOD = {
    zh: /。$/,
    en: /(?<!\.)\.$/,
    fr: /(?<!\.)\.$/,
};
// 例词（要用户喊出来的那一声）：感叹号是例词的一部分，不是句末；中文的“哇哈哈哈哈哈哈哈”不带，英法的 Wahahahahahahaha! 带，
// 所以不查三种语言的句末是否一致
export const EXAMPLE_KEYS = ["flow.rm.gain.eg"];
/** @returns {string[]} 违反的规则，每条形如 “语言 键：规则名” */
export function periodProblems(
    dict,
    sentenceKeys = SENTENCE_KEYS,
    phraseKeys = PHRASE_KEYS,
    sentenceSuffix = SENTENCE_SUFFIX,
    exampleKeys = EXAMPLE_KEYS,
    suffixExempt = SENTENCE_SUFFIX_EXEMPT,
) {
    const out = [];
    const LANGS = ["zh", "en", "fr"];
    for (const lang of LANGS) {
        for (const [k, v] of Object.entries(dict[lang] || {})) {
            if (sentenceKeys.includes(k) && !SENT_END[lang].test(v)) out.push(`${lang} ${k}：整句，句末要有句号`);
            else if (sentenceSuffix.test(k) && !suffixExempt.includes(k) && !SENT_END[lang].test(v))
                out.push(`${lang} ${k}：.e .b .l .sub .body 是整段的话，句末要有句号`);
            if (phraseKeys.test(k) && PLAIN_PERIOD[lang].test(v))
                out.push(`${lang} ${k}：按钮、标题、药丸、指令不写句号`);
        }
    }
    for (const [k, v] of Object.entries(dict.zh || {})) {
        // report.cp.join 是复制那一行的拼接模板（前一段数字加后一段结论，后一段自己带句号），不当整句查
        if (!/\.aria|^report\.cp\.join$/.test(k) && /[。！？]./.test(v) && !SENT_END.zh.test(v))
            out.push(`zh ${k}：已经有两句，末尾也要有句号`);
        // 英文与法语照中文的意思写：中文收句号，英法也收；中文不收，英法也不收
        const ends = LANGS.map((l) => SENT_END[l].test((dict[l] || {})[k] ?? ""));
        if (!exampleKeys.includes(k) && new Set(ends).size > 1)
            out.push(`${k}：三种语言的句末句号不一致（zh、en、fr 依次是 ${ends.join("、")}）`);
    }
    return out;
}

const DICT_FILES = [
    "web/shared/strings-common.js",
    "web/app/shell/shell-strings.js",
    "web/app/flow/flow-strings.js",
    "web/app/meter/meter-strings.js",
    "web/app/report/report-strings.js",
    "web/app/phrase/phrase-strings.js",
    "web/app/detail/detail-strings.js",
    "web/app/guide/guide-strings.js",
];
const parts = [];
for (const f of DICT_FILES) {
    const d = await load(f);
    parts.push(d);
    run.eq(checkDict(d.zh, d.en, d.fr), [], `${f}：三种语言的词条应一致，fr 排版正确`);
    run.eq(termProblems(d), [], `${f}：词条里不应再有维护者审阅后淘汰的旧说法`);
    run.eq(periodProblems(d), [], `${f}：整句要有句号，按钮、标题、药丸、指令不写句号`);
}

for (const f of DOC_TERM_FILES)
    run.eq(
        docTermProblems(readText(ROOT, f)),
        [],
        `${f}：中文文档里不应再有“两路”“一路”“通道”“接通”“目标区”“麦克风”“电平条”这些旧说法`,
    );
for (const f of DOC_TERM_FILES_EN)
    run.eq(
        docTermProblems(readText(ROOT, f), DOC_TERM_RULES_EN),
        [],
        `${f}：英文文档里不应再有 target zone、level bar`,
    );
for (const f of DOC_UI_FILES)
    run.eq(
        docTermProblems(readText(ROOT, f), DOC_UI_RULES),
        [],
        `${f}：面向用户的中文文档里步骤名与用语跟界面一致（房混、距离、指向（可选）、素材、样本波形）`,
    );
for (const f of DOC_UI_FILES_EN)
    run.eq(
        docTermProblems(readText(ROOT, f), DOC_UI_RULES_EN),
        [],
        `${f}：面向用户的英文文档里步骤名与用语跟界面一致（Room reverb、Distance、Mic direction、test material）`,
    );

const allDict = { zh: {}, en: {}, fr: {} };
for (const d of parts) for (const l of Object.keys(allDict)) Object.assign(allDict[l], d[l]);
for (const l of ["zh", "en", "fr"])
    for (const k of SENTENCE_SUFFIX_EXEMPT)
        run.check(allDict[l][k] && !SENT_END[l].test(allDict[l][k]), `${l} ${k}：维护者定稿不写句号`);
// 增益偏低或过低时，几处提示都写同样两件事：先把增益调好，再重测底噪。增益自己的重测由旁边的“重测增益和底噪”带上，句子里不写
const ADJUST_THEN_RETEST = {
    zh: /请调好增益后重测底噪/,
    en: /adjust (?:the gain|it), then re-test (?:the )?noise floor/i,
    fr: /réglez(?: le gain|-le), puis retestez le bruit de fond/i,
};
for (const [l, re] of Object.entries(ADJUST_THEN_RETEST))
    for (const k of [
        "flow.qr.lowgain",
        "flow.qr.toolowgain",
        "report.cd.noise.low",
        "report.cd.noise.toolow",
        "report.fx.lowgain",
    ])
        run.check(re.test(allDict[l][k]), `${l} ${k}：增益偏低时请用户先调好增益，再重测底噪`);
// 报告顶部说增益是哪一档的标题：写明要调的是增益，不只说音量
for (const [l, name] of Object.entries({ zh: "输入音量增益（Gain）", en: "the input gain", fr: "le gain d’entrée" }))
    for (const band of ["toolow", "low", "high", "toohigh"])
        run.check(
            allDict[l][`report.fx.gain.${band}.h`].includes(name),
            `${l} report.fx.gain.${band}.h：写明要调的是“${name}”`,
        );
// 偏低与过低、偏高与过高是两档：写到增益是哪一档的句子，用的词和增益卡、档位图上的一致，不混用
const GAIN_BAND_TEXT = [
    [
        "flow.w.low",
        "flow.w.toolow",
        ["flow.qr.lowgain", "flow.cf.doubt.quiet", "report.cd.noise.low", "report.fx.lowgain", "report.fx.gain.low.h"],
    ],
    [
        "flow.w.toolow",
        "flow.w.low",
        ["flow.qr.toolowgain", "flow.cf.doubt.low", "report.cd.noise.toolow", "report.fx.gain.toolow.h"],
    ],
    ["flow.w.hot", "flow.w.over", ["report.fx.gain.high.h"]],
    ["flow.w.over", "flow.w.hot", ["flow.cf.doubt.high", "report.fx.gain.toohigh.h"]],
];
for (const l of ["zh", "en", "fr"])
    for (const [own, other, keys] of GAIN_BAND_TEXT)
        for (const k of keys) {
            const [text, a, b] = [allDict[l][k], allDict[l][own], allDict[l][other]].map((v) => v.toLowerCase());
            // 英法里“过低”（Too low）包着“偏低”（Low）：先去掉本档的词，剩下的里面不能再有另一档的
            run.check(text.includes(a), `${l} ${k}：写的是增益卡上的“${a}”`);
            run.check(!(b.includes(a) ? text : text.replaceAll(a, "")).includes(b), `${l} ${k}：没有写成另一档“${b}”`);
        }
// 结果页卡底的“可能削波”和增益卡同一个说法；已经削波的那句不带“可能”
for (const l of ["zh", "en", "fr"]) {
    const [maybe, clip, card] = ["flow.cf.doubt.flat", "flow.cf.doubt.clip", "flow.w.clip.maybe"].map((k) =>
        allDict[l][k].toLowerCase(),
    );
    run.check(maybe.endsWith(card), `${l} flow.cf.doubt.flat：写的是增益卡上的“${card}”`);
    run.check(!clip.includes(card), `${l} flow.cf.doubt.clip：不写成“${card}”`);
}
// 存疑的摘要：比平常的那条只多一个“存疑”，用的就是卡上的那个词
for (const l of ["zh", "en", "fr"])
    for (const k of ["flow.sum.quiet", "flow.sum.room"])
        run.eq(
            allDict[l][`${k}.doubt`].replace(` · ${allDict[l]["flow.w.doubt"].toLowerCase()}`, ""),
            allDict[l][k],
            `${l} ${k}.doubt：只多一个存疑`,
        );
for (const q of DOC_UI_QUOTES)
    run.eq(
        docQuoteProblems(readText(ROOT, q[0]), allDict, q),
        [],
        `${q[0]}：引文“${q[2]}”与界面词条 ${q[3]}（${q[1]}）一致`,
    );

// 合并：键重名要抛错
const { mergeDicts } = await import(pathToFileURL(path.join(ROOT, "web/shared/i18n.js")).href);
let merged = null;
try {
    merged = mergeDicts(...parts);
} catch (e) {
    run.check(false, `共享与外壳的词条合并失败：${e.message}`);
}
run.check(merged !== null, "词条合并成功");
let threw = false;
try {
    mergeDicts(parts[0], parts[0]);
} catch {
    threw = true;
}
run.check(threw, "同一个键出现在两份里，mergeDicts 应当抛错");
let missingFr = false;
try {
    mergeDicts({ zh: { a: "好" }, en: { a: "ok" } });
} catch {
    missingFr = true;
}
run.check(missingFr, "某一份缺 fr，mergeDicts 应当抛错");

// 源码里的词条键必须存在：外壳与共享件用 common.、shell.、about.，流程页用 flow.，左栏输入卡用 meter.
if (merged) {
    const files = listFiles(ROOT, ["web/shared", "web/app"], [".js"]).filter((f) => !DICT_FILES.includes(f));
    const used = new Set();
    const prefixes = new Set();
    for (const f of files) {
        for (const m of readText(ROOT, f).matchAll(
            /"((?:common|shell|about|flow|meter|report|detail|guide|phrase)\.[A-Za-z0-9.-]+)"(\s*\+)?/g,
        ))
            (m[2] && m[1].endsWith(".") ? prefixes : used).add(m[1]);
    }
    run.check(used.size > 0, "应当能在源码里找到词条键");
    // 动态拼接的键只取到末尾带点的前缀，也要能在词条表里找到对应项。
    for (const prefix of prefixes)
        run.check(
            Object.keys(merged.zh).some((key) => key.startsWith(prefix)),
            `没有以 ${prefix} 开头的词条`,
        );
    for (const k of used) run.check(k in merged.zh, `源码用到的词条键 ${k} 不在词条表里`);
    run.eq(Object.keys(merged.fr).sort(), Object.keys(merged.zh).sort(), "合并后 fr 与 zh 的键集合相同");
    run.eq(Object.keys(merged.en).sort(), Object.keys(merged.zh).sort(), "合并后 en 与 zh 的键集合相同");

    // 关于框的版权行：三种语言同文，年份与持有人跟插件元数据（COMPANY_COPYRIGHT）和 REUSE 兜底登记一致
    const metaCopyright = /COMPANY_COPYRIGHT\s+"Copyright ([^"]+)"/.exec(
        readText(ROOT, "src/plugin/CMakeLists.txt"),
    )?.[1];
    const reuseCopyright = /path = "\*\*"\s*SPDX-FileCopyrightText = "([^"]+)"/.exec(readText(ROOT, "REUSE.toml"))?.[1];
    run.check(
        !!metaCopyright && metaCopyright === reuseCopyright,
        `插件元数据与 REUSE 登记的版权应一致：${metaCopyright} / ${reuseCopyright}`,
    );
    for (const lang of ["zh", "en", "fr"])
        run.eq(
            merged[lang]["about.copyright"],
            `© ${metaCopyright}`,
            `${lang}：关于框的版权行应是“© 年份 持有人”，三种语言同文`,
        );
    for (const k of SENTENCE_KEYS) run.check(k in merged.zh, `整句清单里的键 ${k} 应当存在`);
    // 距离页右栏“另有 N 条建议”：复数句带 {n}，单数句（英文要分单复数）不带；两个键三种语言都要有
    for (const [k, hasN] of [
        ["flow.rs.more", true],
        ["flow.rs.more.one", false],
    ])
        for (const lang of ["zh", "en", "fr"]) {
            const v = merged[lang][k];
            run.check(
                typeof v === "string" && v.length > 0 && v.includes("{n}") === hasN,
                `${lang} ${k} 应当存在${hasN ? "并带 {n}" : "，不带 {n}"}`,
            );
        }
}

// 页面层源码里不夹全角标点（联系行的全角冒号就是这样漏进去的）
for (const f of [
    "web/app/shell/shell-app.js",
    "web/app/shell/shell-main.js",
    "web/app/shell/lang-pick.js",
    "web/app/flow/flow-ui.js",
    "web/app/flow/flow-main.js",
    "web/app/flow/remote-ui.js",
    "web/app/flow/flow-core.js",
    "web/app/meter/meter-ui.js",
    "web/app/meter/meter-core.js",
    "web/app/report/report-ui.js",
    "web/app/report/report-core.js",
    "web/app/report/report-copy.js",
    "web/app/report/report-change.js",
    "web/app/phrase/phrase-ui.js",
    "web/app/phrase/phrase-core.js",
    "web/app/detail/detail-ui.js",
    "web/app/detail/detail-core.js",
    "web/app/detail/evidence-canvas.js",
    "web/app/detail/evidence-core.js",
    "web/app/guide/guide-ui.js",
    "web/app/guide/guide-core.js",
]) {
    run.eq(findFullwidthLiterals(readText(ROOT, f)), [], `${f}：字符串字面量里不应有全角标点，标点放进词条`);
}

// 源码里不放字面的不可见空格（不换行空格、窄不换行空格、数字空格、细空格、零宽空格）：肉眼看和普通空格一样，
// 编辑器一旦把它们规整成普通空格，法语排版的断言会悄悄变味。一律写转义（U+00A0、U+202F）或用常量。
const INVISIBLE = new RegExp(
    `[${NBSP}${NNBSP}${String.fromCodePoint(0x2007)}${String.fromCodePoint(0x2009)}${String.fromCodePoint(0x200b)}]`,
);
/** @returns {number[]} 含字面不可见空格的行号（从 1 起） */
export function findInvisibleSpaces(src) {
    return src.split("\n").flatMap((line, i) => (INVISIBLE.test(line) ? [i + 1] : []));
}
for (const f of listFiles(ROOT, ["web", "web-preview"], [".js", ".mjs", ".css", ".html"])) {
    run.eq(findInvisibleSpaces(readText(ROOT, f)), [], `${f}：源码里不应有字面的不可见空格，写转义`);
}

// 开窗前（还没有快照）按浏览器语言选界面语言：zh 开头中文，fr 开头法语（含地区后缀与大小写），其余英文
const { defaultLang, systemLang } = await import(pathToFileURL(path.join(ROOT, "web/app/shell/shell-app.js")).href);
const langOf = (language) => defaultLang({ navigator: { language } });
run.eq(langOf("fr-FR"), "fr", "浏览器语言 fr-FR 选法语");
run.eq(langOf("fr-CA"), "fr", "浏览器语言 fr-CA 选法语");
run.eq(langOf("FR"), "fr", "浏览器语言 FR（大写）选法语");
run.eq(langOf("zh-CN"), "zh", "浏览器语言 zh-CN 选中文");
run.eq(langOf("en-US"), "en", "浏览器语言 en-US 选英文");
run.eq(langOf("de-DE"), "en", "浏览器语言 de-DE 不是支持的语言，选英文");
run.eq(langOf(""), "en", "没有语言时选英文");
run.eq(defaultLang(undefined), "en", "没有 window 时选英文");
// 选语言页的“系统语言”小标：浏览器语言是三种界面语言之一才算数，别的语言（界面退到英文）不算
const sysOf = (language) => systemLang({ navigator: { language } });
run.eq(sysOf("en-US"), "en", "浏览器语言 en-US：系统语言是英文");
run.eq(sysOf("zh-Hans-CN"), "zh", "浏览器语言 zh-Hans-CN：系统语言是中文");
run.eq(sysOf("FR"), "fr", "浏览器语言 FR（大写）：系统语言是法语");
run.eq(sysOf("de-DE"), null, "浏览器语言 de-DE：不是三种界面语言之一");
run.eq(sysOf(""), null, "没有浏览器语言时不算任何一种");
run.eq(systemLang(undefined), null, "没有 window 时不算任何一种");

// 反例：检查要能变红
run.check(findInvisibleSpaces(`const a = "x${NBSP}y";`).length > 0, "反例：源码里字面的不换行空格应当被查出");
run.check(findInvisibleSpaces(`const a = "x${NNBSP}y";`).length > 0, "反例：源码里字面的窄不换行空格应当被查出");
run.check(findInvisibleSpaces('const a = "x y";\nconst b = "\\u202f";').length === 0, "正例：普通空格与转义不算");
run.check(checkDict({ a: "你好" }, {}).length > 0, "反例：en 缺键应当被查出");
run.check(checkDict({ a: "共 {n} 项" }, { a: "items" }).length > 0, "反例：占位符不一致应当被查出");
run.check(checkDict({ a: "好" }, { a: "好 ok" }).length > 0, "反例：en 里有汉字应当被查出");
run.check(checkDict({ a: "好" }, { a: "Contact：x" }).length > 0, "反例：en 里有全角冒号应当被查出");
run.check(findFullwidthLiterals('el("span", { text: `：${C}` });').length > 0, "反例：字面量里的全角冒号应当被查出");
run.check(findFullwidthLiterals('const a = "a // b：c";').length > 0, "反例：字符串里带 // 的字面量不能被当成注释截掉");
run.check(
    findFullwidthLiterals('// 注释里的，没关系\nconst a = "ok"; // 行尾，也没关系').length === 0,
    "正例：注释里的全角标点不算",
);
run.check(checkDict({ a: "好 ✓" }, { a: "ok" }).length > 0, "反例：字符图标应当被查出");
run.check(checkDict({ a: "好 😀" }, { a: "ok" }).length > 0, "反例：emoji 应当被查出");
run.check(checkDict({ a: "© 2026 Synchain" }, { a: "© 2026 Synchain" }).length === 0, "正例：版权符号 © 不算图标");
run.check(checkDict({ a: "好" }, { a: "ok" }).length === 0, "正例：干净的词条不应报错");

// fr 的反例：每条规则都要能变红
const OK = { zh: { a: "共 {n} 项", b: "好" }, en: { a: "{n} items", b: "ok" } };
const fr = (a, b = "bon") => checkDict(OK.zh, OK.en, { a, b });
run.check(fr("{n} éléments").length === 0, "正例：干净的 fr 词条不应报错");
run.check(checkDict(OK.zh, OK.en, { a: "{n} éléments" }).length > 0, "反例：fr 缺键应当被查出");
run.check(fr("éléments").length > 0, "反例：fr 占位符缺失应当被查出");
run.check(fr("{x} éléments").length > 0, "反例：fr 占位符写错应当被查出");
run.check(fr("{n} 个").length > 0, "反例：fr 里有汉字应当被查出");
run.check(fr(`Attention : {n}`).length > 0, "反例：冒号前是普通空格应当被查出");
run.check(fr(`Attention: {n}`).length > 0, "反例：冒号前没有空格应当被查出");
run.check(fr(`Vraiment{n}?`).length > 0, "反例：问号前没有空格应当被查出");
run.check(fr(`Attention${NNBSP}: {n}`).length === 0, "正例：冒号前是窄不换行空格");
run.check(fr(`« bon${NNBSP}» {n}`).length > 0, "反例：书名号内侧是普通空格应当被查出");
run.check(fr(`«${NNBSP}bon${NNBSP}» {n}`).length === 0, "正例：书名号内侧是窄不换行空格");
run.check(fr("{n} dB").length > 0, "反例：占位符与单位之间是普通空格应当被查出");
run.check(fr("{n} s").length > 0, "反例：数字与秒之间是普通空格应当被查出");
run.check(fr(`{n}${NBSP}dB`).length === 0, "正例：占位符与单位之间是不换行空格");
run.check(fr("{n} secondes").length === 0, "正例：secondes 不是单位缩写，不要求不换行空格");
run.check(fr("l'écho {n}").length > 0, "反例：直撇号应当被查出");
run.check(fr("l’écho {n}").length === 0, "正例：弯撇号");
run.check(fr("deux  espaces {n}").length > 0, "反例：连续空格应当被查出");

// 旧说法的反例：每条规则都要能变红，形容词与动词的正当用法不能误报
const tp = (zh, en = "ok", fr = "bon", key = "a") =>
    termProblems({ zh: { [key]: zh }, en: { [key]: en }, fr: { [key]: fr } });
run.check(tp("只有左路有声音").length > 0, "反例：左路应当被查出");
run.check(tp("两路相位相反").length > 0, "反例：两路应当被查出");
run.check(tp("只有一路有声音").length > 0, "反例：一路应当被查出");
run.check(tp("每路一根").length > 0, "反例：每路应当被查出");
run.check(tp("{ch}路有声音，{other}路是空的").length > 0, "反例：{ch}路与{other}路应当被查出");
run.check(tp("两个通道是同一个声音").length > 0, "反例：通道应当被查出");
run.check(tp("真峰值").length > 0, "反例：真峰值应当被查出");
run.check(
    tp("真峰值，最响处", "ok", "bon", "detail.r.tp").length > 0,
    "反例：detail.r.tp 也不再写真峰值（与采样峰值并列时写“峰值最响处”）",
);
run.check(tp("峰值最响处", "True peak, loudest point", "bon", "detail.r.tp").length === 0, "正例：峰值最响处不报");
run.check(tp("回到接通页").length > 0, "反例：步骤名接通应当被查出");
run.check(tp("已接通，但电平几乎不动").length === 0, "正例：已接通是动词，不是步骤名");
run.check(tp("下一步：安静").length > 0, "反例：步骤名安静应当被查出");
run.check(tp("安静：保持安静 {sec} 秒").length > 0, "反例：开头的步骤名安静应当被查出");
run.check(tp("保持安静").length === 0, "正例：保持安静是指令，不是步骤名");
run.check(tp("等周围安静下来再拍").length === 0, "正例：安静下来是形容词，不是步骤名");
run.check(tp("安静时的底噪频谱形状").length === 0, "正例：安静时描述测量条件");
run.check(tp("用最大音量唱").length > 0, "反例：唱应当被查出");
run.check(
    tp("也可以唱或读你自己的内容", "you can also sing", "vous pouvez aussi chanter", "flow.rm.gain.also").length === 0,
    "正例：增益录音时明说“也可以唱或读你自己的”（清单里的键）不报",
);
run.check(
    tp("也可以唱或读你自己的", "you can also sing", "vous pouvez aussi chanter", "flow.pp.gain.2").length === 3,
    "反例：增益准备页不再给唱或读的例子",
);
run.check(
    tp("也可以唱或读你自己的", "you can also sing", "vous pouvez aussi chanter", "flow.pp.dir.1").length === 3,
    "反例：清单外的键写唱、sing、chanter 仍应当被查出，每种语言各报一条",
);
run.check(
    tp("话筒和支架不要再动，留在录音的位置", "stay in your position", "restez à votre position", "flow.pp.stay")
        .length === 0,
    "正例：“别动位置”那一句（清单里的键）写位置不报",
);
run.check(
    tp("你挪了位置", "you moved your position", "vous avez changé de position", "report.chg.t.pos").length === 0,
    "正例：确认框标题“你挪了位置”（清单里的键）不报",
);
run.check(
    tp("你挪了位置", "you moved your position", "restez à votre position", "x.other").length === 3,
    "反例：清单外的键写位置、position 仍应当被查出，每种语言各报一条",
);
run.check(tp("左声道和右声道，峰值，连接，底噪，发声").length === 0, "正例：新用语不报");
run.check(tp("好", "Next: Quiet").length > 0, "反例：en 步骤名 Quiet 应当被查出");
run.check(tp("好", "Re-test quiet").length > 0, "反例：en 的 re-test quiet 应当被查出");
run.check(tp("好", "Re-test gain and quiet").length > 0, "反例：en 的 gain and quiet 应当被查出");
run.check(tp("好", "Gain, quiet and room are in range").length > 0, "反例：en 的 Gain, quiet 应当被查出");
run.check(tp("好", "Sing at your loudest").length > 0, "反例：en 的 sing 应当被查出");
run.check(
    tp("好", "Wait until the surroundings are quiet; the sound is too quiet; using the mic").length === 0,
    "正例：en 里 quiet 作形容词不报",
);
run.check(tp("好", "ok", "Suivant : Silence").length > 0, "反例：fr 步骤名 silence 应当被查出");
run.check(tp("好", "ok", "La voie gauche").length > 0, "反例：fr 的 voie 应当被查出");
run.check(tp("好", "ok", "Chantez à pleine voix").length > 0, "反例：fr 的 chanter 应当被查出");
run.check(tp("好", "ok", "Le canal gauche, le bruit de fond, votre voix").length === 0, "正例：fr 的新用语不报");
run.check(tp("目标区").length > 0, "反例：目标区应当被查出");
run.check(tp("已偏离目标区域").length > 0, "反例：目标区域应当被查出");
run.check(tp("峰值目标区间，目标区间 {lo}..{hi}").length === 0, "正例：目标区间不报");
run.check(tp("请出声测试麦克风").length > 0, "反例：麦克风应当被查出");
run.check(tp("喷麦较差，耳机麦，话筒类型").length === 0, "正例：话筒、喷麦、耳机麦不报");
run.check(tp("电平条动了").length > 0, "反例：电平条应当被查出");
run.check(tp("电平表，输入电平，目标电平").length === 0, "正例：电平表不报");
run.check(tp("好", "Inside the target zone").length > 0, "反例：en 的 target zone 应当被查出");
run.check(tp("好", "Peak target range, Target range").length === 0, "正例：en 的 target range 不报");
run.check(tp("好", "Check the microphone").length > 0, "反例：en 的 microphone 应当被查出");
run.check(tp("好", "Check the mic").length === 0, "正例：en 的 mic 不报");
run.check(tp("好", "Watch the level bar").length > 0, "反例：en 的 level bar 应当被查出");
run.check(tp("好", "Watch the level meter").length === 0, "正例：en 的 level meter 不报");
run.check(tp("好", "ok", "Dans la zone cible").length > 0, "反例：fr 的 zone cible 应当被查出");
run.check(tp("好", "ok", "Dans la plage cible").length === 0, "正例：fr 的 plage cible 不报");
run.check(tp("好", "ok", "Vérifiez le microphone").length > 0, "反例：fr 的 microphone 应当被查出");
run.check(tp("好", "ok", "Vérifiez le micro").length === 0, "正例：fr 的 micro 不报");
run.check(tp("好", "ok", "Regardez la barre de niveau").length > 0, "反例：fr 的 barre de niveau 应当被查出");
run.check(tp("好", "ok", "Regardez l’indicateur de niveau").length === 0, "正例：fr 的 indicateur de niveau 不报");

// 第二批的旧说法：每条规则都要能变红，正当用法（实际的屋子、人站的地方、口语里的“念”、档位词的另一种用法）不能误报
const tpz = (zh, key = "a") => tp(zh, "ok", "bon", key);
run.check(tpz("房间：用力拍手").length > 0, "反例：步骤名“房间”应当被查出");
run.check(tpz("重测房间").length > 0, "反例：重测房间应当被查出");
run.check(tpz("增益、底噪和房间都在合格范围").length > 0, "反例：报告里列举的房间应当被查出");
run.check(tpz("所以无法判断房间。").length > 0, "反例：无法判断房间应当被查出");
run.check(
    tpz("换个房间，已更换房间，我换了房间，这个房间可以录，先处理房间，房间里有机器噪音，房间越干").length === 0,
    "正例：实际的屋子仍写房间",
);
run.check(tpz("房混 T20，重测房混，房混较大").length === 0, "正例：房混不报");
run.check(tpz("位置：回到录音的位置").length > 0, "反例：步骤名“位置”应当被查出");
run.check(tpz("重测位置").length > 0, "反例：重测位置应当被查出");
run.check(tpz("位置四项没有较差").length > 0, "反例：位置四项应当被查出");
run.check(tpz("回到录音的位置", "flow.pp.pos.l").length === 0, "正例：人站的地方可以写位置（清单里的键）");
run.check(tpz("距离：重测距离，距离四项").length === 0, "正例：距离不报");
run.check(tpz("重测方向").length > 0, "反例：重测方向应当被查出");
run.check(tpz("测一下方向").length > 0, "反例：测一下方向应当被查出");
run.check(tpz("做方向检查").length > 0, "反例：方向检查应当被查出");
run.check(tpz("话筒方向放反了").length > 0, "反例：话筒方向应当被查出");
run.check(tpz("方向").length > 0, "反例：步骤名“方向”应当被查出");
run.check(
    tpz("话筒朝 {dirs} 个方向朗读，另外 {others} 个方向，四个方向差别很小，指向，重测话筒指向").length === 0,
    "正例：四个朝向的“方向”与指向不报",
);
run.check(tpz("方向（进阶）").length > 0, "反例：进阶应当被查出");
run.check(tpz("指向（可选）：转动话筒").length === 0, "正例：可选不报");
run.check(tpz("再念几个字").length > 0, "反例：念应当被查出");
run.check(
    tpz("s 念轻一点", "flow.tip.angle-soften-de-ess").length === 0,
    "正例：口语里的“s 念轻一点”（清单里的键）不报",
);
run.check(tpz("朗读爆破音素材").length === 0, "正例：朗读与素材不报");
run.check(tpz("念爆破音字表").length > 0, "反例：字表应当被查出");
run.check(tpz("高出本底 {v} dB", "flow.qr.hum.e").length > 0, "反例：本底应当被查出");
run.check(tpz("{f} Hz 高于标准", "flow.cd.hum.note").length > 0, "反例：电流声那几行写“标准”应当被查出");
run.check(tpz("底噪不错。有一点 {f} Hz 的声音", "flow.qr.humweak.e").length > 0, "反例：电流声说明评价底噪应当被查出");
run.check(tpz("高出背景噪声", "detail.col.floor").length === 0, "正例：背景噪声不报");
run.check(tpz("信噪比高于标准", "detail.n.noise").length === 0, "正例：别处的“标准”不报");
run.check(tpz("证据波形").length > 0, "反例：证据波形应当被查出");
run.check(tpz("取最重的一下").length > 0, "反例：最重的一下应当被查出");
run.check(tpz("底噪，A 计权").length > 0, "反例：计权应当被查出");
run.check(tpz("A 加权底噪，未加权底噪，最显著的样本，样本波形").length === 0, "正例：加权、最显著的样本不报");
run.check(tpz("好", "flow.w.snr.good").length > 0, "反例：档位词“好”应当被查出");
run.check(tpz("合适", "flow.w.fit").length > 0, "反例：档位词“合适”应当被查出");
run.check(tpz("偏混", "flow.w.mixed").length > 0, "反例：档位词“偏混”应当被查出");
run.check(tpz("不确定", "flow.w.d.unsure").length > 0, "反例：档位词“不确定”应当被查出");
run.check(tpz("未测", "flow.cf.none").length > 0, "反例：档位词“未测”应当被查出");
run.check(tpz("不确定（可跳过）", "meter.mic.unknown").length === 0, "正例：话筒类型里的“不确定”不是档位词");
run.check(tpz("优秀，良好，房混严重，无法得出结论，指向正确，未测试", "flow.w.fit").length === 0, "正例：新档位词不报");
const tpe = (en, key = "a") => tp("完成", en, "bon", key);
run.check(tpe("Room: clap hard").length > 0, "反例：en 的步骤名 Room 应当被查出");
run.check(tpe("Re-test room").length > 0, "反例：en 的 re-test room 应当被查出");
run.check(tpe("Gain, noise floor and room are in range").length > 0, "反例：en 报告里列举的 room 应当被查出");
run.check(
    tpe("Move to a room with soft furniture; This room is dry; I changed the room; Room changed; deal with the room")
        .length === 0,
    "正例：en 里实际的屋子不报",
);
run.check(tpe("Room reverb T20, Re-test room reverb").length === 0, "正例：en 的 room reverb 不报");
run.check(tpe("Position: go back").length > 0, "反例：en 的步骤名 Position 应当被查出");
run.check(tpe("Re-test position").length > 0, "反例：en 的 re-test position 应当被查出");
run.check(
    tpe("Distance, Re-test distance, your recording position, I moved my position").length === 0,
    "正例：en 的 distance 与实际挪动不报",
);
run.check(tpe("Direction (optional)").length > 0, "反例：en 的 Direction (...) 应当被查出");
run.check(tpe("Re-test direction").length > 0, "反例：en 的 re-test direction 应当被查出");
run.check(tpe("Check the direction").length > 0, "反例：en 的 check the direction 应当被查出");
run.check(
    tpe("Mic direction, Re-test mic direction, Direction 2 of 4, all four directions, Check mic direction").length ===
        0,
    "正例：en 的 mic direction 与四个朝向的 direction 不报",
);
run.check(tpe("Direction (advanced)").length > 0, "反例：en 的 advanced 应当被查出");
run.check(tpe("Read the word lists").length > 0, "反例：en 的 word list 应当被查出");
run.check(tpe("Evidence waveform").length > 0, "反例：en 的 evidence 应当被查出");
run.check(tpe("Heaviest single pop").length > 0, "反例：en 的 heaviest 应当被查出");
run.check(tpe("Sample waveform, Most prominent sample").length === 0, "正例：en 的 sample waveform 不报");
run.check(
    tpe("{v} dB above the noise floor", "flow.qr.hum.e").length > 0,
    "反例：en 电流声那几行写 noise floor 应当被查出",
);
run.check(
    tpe("{v} dB above the background noise", "flow.qr.hum.e").length === 0,
    "正例：en 电流声句里的 background noise 不报",
);
run.check(tpe("Good", "flow.w.v.good").length > 0, "反例：en 的最高档写 Good 应当被查出");
run.check(tpe("Good", "flow.w.fit").length === 0, "正例：en 的增益 Good 不报");
run.check(tpe("good ≥ {a} dB", "flow.lines.dr").length > 0, "反例：en 阈值句里的 good 应当被查出");
run.check(tpe("Echoey", "flow.w.mixed").length > 0, "反例：en 的档位词 Echoey 应当被查出");
run.check(tpe("Not sure", "flow.w.d.unsure").length > 0, "反例：en 的档位词 Not sure 应当被查出");
const tpf = (fr, key = "a") => tp("完成", "ok", fr, key);
run.check(tpf("Pièce : frappez fort").length > 0, "反例：fr 的步骤名 Pièce 应当被查出");
run.check(tpf("Retester la pièce").length > 0, "反例：fr 的 retester la pièce 应当被查出");
run.check(
    tpf("Cette pièce est sèche ; Changez de pièce ; J’ai changé de pièce ; Pièce modifiée ; dans la pièce").length ===
        0,
    "正例：fr 里实际的屋子不报",
);
run.check(tpf("Réverbération : frappez fort").length === 0, "正例：fr 的 réverbération 不报");
run.check(tpf("Position : là où vous enregistrez").length > 0, "反例：fr 的步骤名 Position 应当被查出");
run.check(tpf("Retester la position").length > 0, "反例：fr 的 retester la position 应当被查出");
run.check(
    tpf("Distance, Retester la distance, votre position d’enregistrement, J’ai changé de position").length === 0,
    "正例：fr 的 distance 不报",
);
run.check(tpf("Vérifier l’orientation").length > 0, "反例：fr 的 vérifier l’orientation 应当被查出");
run.check(
    tpf("La vérification d’orientation est facultative").length > 0,
    "反例：fr 的 vérification d’orientation 应当被查出",
);
run.check(
    tpf("Vérifier l’orientation du micro, Orientation : tournez le micro, quatre orientations").length === 0,
    "正例：fr 的 l’orientation du micro 不报",
);
run.check(tpf("Suivant : Orientation (avancée)").length > 0, "反例：fr 的 avancée 应当被查出");
run.check(tpf("Lisez les listes de mots").length > 0, "反例：fr 的 liste de mots 应当被查出");
run.check(
    tpf("{v} dB au-dessus du bruit de fond", "detail.hum.e").length > 0,
    "反例：fr 电流声那几行写 bruit de fond 应当被查出",
);
run.check(
    tpf("{v} dB au-dessus du bruit ambiant", "detail.hum.e").length === 0,
    "正例：fr 电流声那几行写 bruit ambiant 不报",
);
run.check(tpf("Bien", "flow.w.snr.good").length > 0, "反例：fr 的最高档写 Bien 应当被查出");
run.check(tpf("Bien", "flow.w.fit").length === 0, "正例：fr 的增益 Bien 不报");
run.check(tpf("bien ≥ {a} dB", "flow.lines.dr").length > 0, "反例：fr 阈值句里的 bien 应当被查出");
run.check(tpf("Très réverbérante", "flow.w.verymixed").length > 0, "反例：fr 的档位词 Très réverbérante 应当被查出");
run.check(tpf("Incertain", "flow.w.doubt").length === 0, "正例：底噪存疑写 Incertain");
run.check(tpf("Incertain", "flow.w.d.unsure").length > 0, "反例：fr 的档位词 Incertain 应当被查出");

// 审查后补的规则：“还剩”与总秒数、方向页的 Read 与“朝向你”、法语的 vous
run.check(tpz("还剩 {sec} 秒，请循环朗读", "flow.rm.pos.n").length > 0, "反例：{sec} 是总秒数，写“还剩”应当被查出");
run.check(tpz("请循环朗读 {sec} 秒，到时间会自动结束", "flow.rm.pos.n").length === 0, "正例：不说“剩”的写法不报");
run.check(tpz("还剩 {n} 下", "flow.rm.need").length === 0, "正例：别的键里的“剩”不报");
run.check(tpe("{sec} s left: read it on a loop", "flow.rm.pos.n").length > 0, "反例：en 的 left 应当被查出");
run.check(
    tpe("Read it on a loop for {sec} s; it stops by itself when time is up", "flow.rm.pos.n").length === 0,
    "正例：en 不说 left 的写法不报",
);
run.check(tpf("Encore {sec} s : lisez en boucle", "flow.rm.pos.n").length > 0, "反例：fr 的 Encore 应当被查出");
run.check(
    tpf("Lisez en boucle pendant {sec} s ; arrêt automatique", "flow.rm.pos.n").length === 0,
    "正例：fr 不说 encore 的写法不报",
);
run.check(tpz("侧面，朗读 {sec} 秒", "flow.rm.dir.at").length > 0, "反例：用面名造句却没写“朝向你”应当被查出");
run.check(tpz("让{d}朝向你，朗读 {sec} 秒", "flow.rm.dir.cf.1").length === 0, "正例：写了“朝向你”不报");
run.check(tpz("转到{d}，朗读 {sec} 秒", "flow.rm.dir.cf.2").length === 0, "正例：第 2 遍是转过去，不要求“朝向你”");
run.check(
    tpe("“{d}” facing you. Speak for {sec} s", "flow.rm.dir.at").length > 0,
    "反例：en 方向页的 Speak 应当被查出",
);
run.check(
    tp("朝向你", "“{d}” facing you. Read for {sec} s", "bon", "flow.rm.dir.at").length === 0,
    "正例：en 方向页写 Read 不报",
);
run.check(tpf("« {d} » vers vous. Parlez {sec} s", "flow.rm.dir.at").length > 0, "反例：fr 方向页的 Parlez 应当被查出");
run.check(
    tp("朝向你", "ok", "« {d} » vers vous. Lisez {sec} s", "flow.rm.dir.at").length === 0,
    "正例：fr 方向页写 Lisez 不报",
);
run.check(
    tpf("Vérifie si l’orientation du micro est correcte. Lisez le texte de test.", "flow.pp.dir.l").length > 0,
    "反例：fr 句首的 Vérifie（tu 的命令式）应当被查出",
);
run.check(tpf("Clique sur Démarrer").length > 0, "反例：fr 的 Clique 应当被查出");
run.check(tpf("Vérifie ton micro").length > 0, "反例：fr 的 ton 应当被查出");
run.check(
    tpf("Cette étape vérifie si l’orientation du micro est correcte. Vérifiez le micro, cliquez sur Démarrer.")
        .length === 0,
    "正例：fr 的 vous 命令式与第三人称的 vérifie 不报",
);

// 药丸里的省略号：只管 meter.sig.*，别处的省略号不报
const tpk = (k, zh) => termProblems({ zh: { [k]: zh }, en: { [k]: "ok" }, fr: { [k]: "bon" } });
run.check(tpk("meter.sig.idle", "等待输入中…").length > 0, "反例：药丸里的 … 应当被查出");
run.check(tpk("meter.sig.idle", "等待输入中...").length === 0, "正例：药丸里写三个句点");
run.check(tpk("flow.some.key", "稍等…").length === 0, "正例：药丸以外的 … 不报");
run.check(
    termProblems({
        zh: { "meter.sig.idle": "好" },
        en: { "meter.sig.idle": "Waiting…" },
        fr: { "meter.sig.idle": "bon" },
    }).length > 0,
    "反例：en 的药丸 … 应当被查出",
);
run.check(
    termProblems({
        zh: { "meter.sig.idle": "好" },
        en: { "meter.sig.idle": "ok" },
        fr: { "meter.sig.idle": "Attente…" },
    }).length > 0,
    "反例：fr 的药丸 … 应当被查出",
);

// 文档里的旧说法：每条规则都要能变红，动词“已接通”不误报
run.check(docTermProblems("插件收到的主总线仍然是两路").length > 0, "反例：文档里的“两路”应当被查出");
run.check(docTermProblems("收到的是一路极低的噪声").length > 0, "反例：文档里的“一路”应当被查出");
run.check(docTermProblems("每路底噪").length > 0, "反例：文档里的“每路”应当被查出");
run.check(docTermProblems("分析哪一路由界面选").length > 0, "反例：文档里的“哪一路”应当被查出");
run.check(docTermProblems("两个通道是同一个声音").length > 0, "反例：文档里的“通道”应当被查出");
run.check(docTermProblems("回到接通页").length > 0, "反例：文档里的步骤名“接通”应当被查出");
run.check(docTermProblems("已接通，但电平几乎不动").length === 0, "正例：已接通是动词");
run.check(docTermProblems("两个声道相同，只有一个声道有声音，每个声道的底噪").length === 0, "正例：新用语不报");
run.check(docTermProblems("左边的电平条动了").length > 0, "反例：文档里的“电平条”应当被查出");
run.check(docTermProblems("带目标区").length > 0, "反例：文档里的“目标区”应当被查出");
run.check(docTermProblems("目标区域").length > 0, "反例：文档里的“目标区域”应当被查出");
run.check(docTermProblems("对着麦克风说话").length > 0, "反例：文档里的“麦克风”应当被查出");
run.check(docTermProblems("目标区间画在电平表上，对着话筒说话").length === 0, "正例：目标区间、电平表、话筒不报");
run.check(
    docTermProblems("When the level bar moves", DOC_TERM_RULES_EN).length > 0,
    "反例：英文文档里的 level bar 应当被查出",
);
run.check(
    docTermProblems("Inside the Target Zone", DOC_TERM_RULES_EN).length > 0,
    "反例：英文文档里的 target zone 应当被查出",
);
run.check(
    docTermProblems("The level meter shows the target range", DOC_TERM_RULES_EN).length === 0,
    "正例：level meter 与 target range 不报",
);

// 第二批的文档用语：面向用户的文档里，步骤名与界面一致；算法文档里的“房间”“位置”不归这条管
const du = (t) => docTermProblems(t, DOC_UI_RULES);
const duEn = (t) => docTermProblems(t, DOC_UI_RULES_EN);
run.check(du("连接、增益、底噪、房间、位置、方向（进阶）和报告").length > 0, "反例：文档里的步骤条旧写法应当被查出");
run.check(du("### 5. 位置（约 1 分半）").length > 0, "反例：文档里的小标题“位置”应当被查出");
run.check(du("| 房间 | 站在离话筒约 1 米的地方用力拍手 |").length > 0, "反例：文档表格里的步骤名“房间”应当被查出");
run.check(du("比如位置步的轻拍").length > 0, "反例：文档里的“位置步”应当被查出");
run.check(du("（方向步除外：").length > 0, "反例：文档里的“方向步”应当被查出");
run.check(du("进阶项").length > 0, "反例：文档里的“进阶”应当被查出");
run.check(du("把第一张字表念两遍").length > 0, "反例：文档里的“字表”应当被查出");
run.check(du("点“重测最后一个”").length > 0, "反例：文档里的“重测最后一个”应当被查出");
run.check(du("证据波形").length > 0, "反例：文档里的“证据波形”应当被查出");
run.check(
    du("### 4. 房混（约 20 秒）\n### 5. 距离\n### 6. 指向（可选）\n房间里有机器噪音，换个房间，回到录音的位置")
        .length === 0,
    "正例：房混、距离、指向不报，实际的屋子与人站的地方仍可写房间、位置",
);
run.check(
    duEn("Connect, Gain, Noise floor, Room, Position, Direction (advanced) and Report").length > 0,
    "反例：英文文档里的步骤条旧写法应当被查出",
);
run.check(duEn("### 5. Position (about 1.5 minutes)").length > 0, "反例：英文文档里的小标题 Position 应当被查出");
run.check(
    duEn("| Direction (optional) | Speak toward four directions").length > 0,
    "反例：英文文档表格里的 Direction 应当被查出",
);
run.check(duEn("the position step").length > 0, "反例：英文文档里的 position step 应当被查出");
run.check(duEn("Read the first word list twice").length > 0, "反例：英文文档里的 word list 应当被查出");
run.check(duEn("A detail with an evidence waveform").length > 0, "反例：英文文档里的 evidence waveform 应当被查出");
run.check(duEn("Graded on the heaviest pop").length > 0, "反例：英文文档里的 heaviest pop 应当被查出");
run.check(
    duEn(
        "### 4. Room reverb\n| Room reverb | Clap hard |\n| Mic direction (optional) | Read |\nexcept in the mic direction step, the distance step",
    ).length === 0,
    "正例：Room reverb、Distance、Mic direction 不报",
);

// 引文表：引文与词条不一致、文件里找不到引文都要变红；{k}/{n}、不换行空格、末尾句号按约定忽略
const quoteDict = {
    en: { "a.k": "{k}/{n} words over the line", "a.s": "Press\u00a0Finish." },
    zh: { "a.k": "{k}/{n} 个字超过线" },
};
const dq = (text, quote, lang, key) => docQuoteProblems(text, quoteDict, ["x.md", lang, quote, key]);
run.check(
    dq('says "1/N words over the line"', "1/N words over the line", "en", "a.k").length === 0,
    "正例：{k}/{n} 写成 1/N 的引文不报",
);
run.check(
    dq("Press Finish", "Press Finish", "en", "a.s").length === 0,
    "正例：不换行空格与末尾句号按普通空格、可省处理",
);
run.check(
    dq('says "1/N words over the Poor line"', "1/N words over the Poor line", "en", "a.k").length > 0,
    "反例：引文与词条不一致应当被查出",
);
run.check(
    dq("says something else", "1/N words over the line", "en", "a.k").length > 0,
    "反例：文件里没有这句引文应当被查出",
);
run.check(dq("x", "1/N 个字超过线", "zh", "a.nokey").length > 0, "反例：词条键不存在应当被查出");
run.check(du("大字写“再拍一下就自动结束”").length > 0, "反例：中文文档里的旧大字“再拍一下就自动…”应当被查出");
run.check(
    duEn('it says "one more and it finishes (moves on) by itself"').length > 0,
    "反例：英文文档里的旧大字 one more and it finishes 应当被查出",
);
run.check(
    duEn("*I changed the gain*, *I moved*, *I changed the room*").length > 0,
    "反例：英文文档里的按钮名 I moved 应当被查出",
);

// 文档里引用界面上的字：报告页的问句、喷麦卡上的字、档位词、齿音提示与比值的叫法
run.check(du("报告页会问“做了改动？”").length > 0, "反例：中文文档里的“做了改动”应当被查出");
run.check(du("卡上写“1/N 个字超过较差线”").length > 0, "反例：中文文档里的“超过较差线”应当被查出");
run.check(du("“好、一般、差”之间的分界").length > 0, "反例：中文文档里的“好、一般、差”应当被查出");
run.check(
    du("“做了调整？”，卡上写“1/N 个字超过最低标准线”，“优秀、一般、较差”之间的分界").length === 0,
    "正例：与界面一致的引文不报",
);
run.check(
    duEn('you will see "Made an adjustment?" with three buttons').length > 0,
    "反例：英文文档里的 Made an adjustment? 应当被查出",
);
run.check(duEn('you will see "Any adjustments?" with three buttons').length === 0, "正例：Any adjustments? 不报");
run.check(
    duEn('the card is fair and says "1/N words over the Poor line"').length > 0,
    "反例：英文文档里的 the Poor line 应当被查出",
);
run.check(
    duEn('the card says "1/N words over the minimum standard line"; poor needs two words over the poor line').length ===
        0,
    "正例：minimum standard line 与描述性的 the poor line 不报",
);
run.check(
    duEn("Each is graded good, fair or poor against two lines").length > 0,
    "反例：英文文档里的 graded good 应当被查出",
);
run.check(
    duEn("+12 dB or more is good and under +5 dB is poor").length > 0,
    "反例：英文文档里的“is good and under”应当被查出",
);
run.check(
    duEn("  less is good, and at least two words over 15 dB is poor").length > 0,
    "反例：英文文档里换行后的“less is good,”应当被查出",
);
run.check(
    duEn('the cut-offs between "good", "fair" and "poor"').length > 0,
    "反例：英文文档里的 “good”, “fair” 应当被查出",
);
run.check(
    duEn(
        "graded excellent, fair or poor; +12 dB or more is excellent; neither good nor bad; a good margin; excellent, fair and poor",
    ).length === 0,
    "正例：excellent 与别处的 good（neither good nor bad、a good margin）不报",
);
run.check(duEn("The direct-to-room ratio is graded").length > 0, "反例：英文文档里的 direct-to-room 应当被查出");
run.check(duEn("The direct-to-reverb ratio (D/R) is graded").length === 0, "正例：direct-to-reverb 不报");
run.check(
    duEn("so the top of the report does not call the position poor").length > 0,
    "反例：英文文档里的 call the position 应当被查出",
);
run.check(
    duEn("re-test the position to see whether it was a one-off").length > 0,
    "反例：英文文档里的 re-test the position 应当被查出",
);
run.check(
    duEn("retest the distance, it moved; your recording position").length === 0,
    "正例：distance 与人站的地方不报",
);
run.check(
    duEn("say the s a little softer, and de-ess after recording").length > 0,
    "反例：英文文档里的“de-ess after recording”应当被查出",
);

// 句号：整句没有句号、按钮写了句号、中文收了而英法没收，每种都要能变红
const pp = (zh, en = "Ok.", fr = "Bon.", key = "x.sent", sk = ["x.sent"]) =>
    periodProblems({ zh: { [key]: zh }, en: { [key]: en }, fr: { [key]: fr } }, sk);
run.check(pp("请开始").length > 0, "反例：清单里的整句中文没有句号应当被查出");
run.check(pp("请开始。", "Start", "Lancez.").length > 0, "反例：清单里的整句英文没有句号应当被查出");
run.check(pp("请开始。", "Start.", "Lancez").length > 0, "反例：清单里的整句法语没有句号应当被查出");
run.check(pp("请开始。", "Start.", "Lancez.").length === 0, "正例：三种语言都有句号");
run.check(pp("真的吗？", "Really?", `Vraiment${NNBSP}?`).length === 0, "正例：问号也算句末标点");
run.check(pp("说“好。”", "Say “ok.”", `Dites «${NNBSP}bon.${NNBSP}»`).length === 0, "正例：句号后面跟收尾的引号也算");
run.check(pp("开始。", "Start.", "Lancez.", "flow.btn.go", []).length > 0, "反例：按钮写了句号应当被查出");
run.check(pp("开始", "Start", "Lancez", "flow.btn.go", []).length === 0, "正例：按钮不写句号");
run.check(
    pp("下一步：底噪。", "Next.", "Suivant.", "flow.step.quiet", []).length > 0,
    "反例：步骤名写了句号应当被查出",
);
run.check(pp("好", "ok", "bon", "flow.pp.gain.t", []).length === 0, "正例：标题不写句号");
run.check(
    pp("调整后点下面的按钮重测距离。", "Re-test the distance.", "Retestez la distance.", "report.fx.farnoise.a2", [])
        .length === 3,
    "反例：报告里的动作条写了句号应当被查出，每种语言各报一条",
);
run.check(
    pp("调整后点下面的按钮重测距离", "Re-test the distance", "Retestez la distance", "report.fx.farnoise.a2", [])
        .length === 0,
    "正例：报告里的动作条不写句号",
);
run.check(pp("增益。", "Gain", "Gain", "flow.pp.gain.t", []).length > 0, "反例：标题写了句号应当被查出");
run.check(
    pp("等待输入中...", "Waiting...", "Attente...", "meter.sig.idle", []).length === 0,
    "正例：药丸的三个句点不算句号",
);
run.check(pp("等待。", "Waiting.", "Attente.", "meter.sig.idle", []).length > 0, "反例：药丸写了句号应当被查出");
run.check(
    pp("无法分类", "Cannot be classified", "Classement impossible", "flow.rs.nobands", []).length === 0,
    "正例：短语“无法分类”不写句号",
);
run.check(
    pp("先做这个。再做那个", "Do this. Then that", "Faites ceci. Puis cela", "x.two", []).length > 0,
    "反例：中文已有两句、末尾却没有句号应当被查出",
);
run.check(
    pp("先做这个，再做那个", "Do this. Then that", "Faites ceci. Puis cela", "x.two", []).length === 0,
    "正例：中文只有一句且不收句号，英法不收也不报",
);
run.check(
    pp("先做这个，再做那个。", "Do this, then that", "Faites ceci puis cela", "x.two", []).length > 0,
    "反例：中文收句号、英法没收应当被查出",
);
run.check(pp("说明", "Note.", "Note", "x.note", []).length > 0, "反例：中文不收句号、英文收了应当被查出");
run.check(
    pp("哇哈哈哈哈哈哈哈", "Wahahahahahahaha!", `Wahahahahahahaha${NNBSP}!`, "flow.rm.gain.eg", []).length === 0,
    "正例：要喊出来的例词，英法的感叹号是例词的一部分，不查三种语言的句末是否一致",
);
run.check(
    pp("哇哈哈哈哈哈哈哈", "Wahahahahahahaha!", `Wahahahahahahaha${NNBSP}!`, "x.other", []).length > 0,
    "反例：不在例词清单里的键，中文没收、英法收了仍应当被查出",
);
run.check(
    periodProblems(
        {
            zh: { "x.aria": "{base}。结果标记：{marks}" },
            en: { "x.aria": "{base}. Marks: {marks}" },
            fr: { "x.aria": "{base}. Marques : {marks}" },
        },
        [],
    ).length === 0,
    "正例：读屏名是拼接出来的，不查句末",
);

// 按后缀认整句：.e .b .l .sub .body 的键不在清单里也要有句号（三种语言同时漏掉也要能查出）
run.check(
    pp("拍不出来也可以点结束", "You can press Finish", "Cliquez sur Terminer", "x.one.sub", []).length === 3,
    "反例：.sub 键三种语言同时没有句号，每种语言各报一条",
);
run.check(
    pp("拍不出来也可以点结束。", "You can press Finish.", "Cliquez sur Terminer.", "x.one.sub", []).length === 0,
    "正例：.sub 键三种语言都有句号",
);
run.check(
    pp("选择后，右上角可随时切换", "You can change it", "Vous pourrez la changer", "shell.langpick.sub", []).length ===
        0,
    "正例：选语言页的说明行定稿不写句号，三种语言都不写",
);
run.check(
    pp("选择后，右上角可随时切换", "You can change it.", "Vous pourrez la changer", "shell.langpick.sub", []).length >
        0,
    "反例：选语言页的说明行只有英文写了句号仍应当被查出",
);
for (const suf of ["e", "b", "l", "body"])
    run.check(
        pp("没有句号", "No period", "Sans point", `x.y.${suf}`, []).length === 3,
        `反例：.${suf} 键没有句号应当被查出`,
    );
run.check(pp("没有句号", "No period", "Sans point", "x.y.t", []).length === 0, "正例：.t 标题不按后缀查");
run.check(
    pp("没有句号", "No period", "Sans point", "x.y.bar", []).length === 0,
    "正例：后缀要整段匹配（.bar 不是 .b）",
);
run.check(pp("这个要收。", "Ends here.", "Ça finit.", "x.y.e", []).length === 0, "正例：.e 键三种语言都有句号");

// 渲染出来的法语文字：每条规则都要能变红
const rf = renderedFrenchProblems;
run.check(rf("phrase.rm.cmd.check").length > 0, "反例：录音页未翻译的口令应当被查出");
run.eq(
    rf(`Version 0.1.0 · Signal correct${NNBSP}: -8,4${NBSP}dBTP
中文  見切り`),
    [],
    "正例：干净的渲染文字（版本号、语言按钮、字标不算）",
);
run.check(rf("面板").length > 0, "反例：渲染文字里有汉字应当被查出");
run.check(rf("flow.card.mouth").length > 0, "反例：词条键名残留应当被查出");
run.check(rf("Seuil {n}").length > 0, "反例：占位符残留应当被查出");
run.check(rf("valeur undefined").length > 0, "反例：undefined 残留应当被查出");
run.check(rf(`Cible : -9.0${NBSP}dBTP`).length > 0, "反例：小数点是点应当被查出");
run.check(rf(`Cible${NNBSP}: -9,0${NBSP}dBTP`).length === 0, "正例：逗号小数与窄不换行空格");
run.check(rf("Cible : -9,0").length > 0, "反例：冒号前是普通空格应当被查出");
run.check(rf("Cible: -9,0").length > 0, "反例：冒号前没有空格应当被查出");
run.check(rf(`Cible${NNBSP}: https://exemple.fr`).length === 0, "正例：网址里的冒号不算");
run.check(rf("Zoom 1,00 s").length > 0, "反例：数字与单位之间是普通空格应当被查出");
run.check(rf(`Zoom 1,00${NBSP}s`).length === 0, "正例：数字与单位之间是不换行空格");
run.check(rf("Étape 6 sur 7").length === 0, "正例：数字后面跟的不是单位（sur）不算");

run.finish();

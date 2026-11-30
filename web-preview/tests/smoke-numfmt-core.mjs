// SPDX-License-Identifier: GPL-3.0-or-later
//
// 数字显示格式的纯逻辑冒烟（不要浏览器）：小数点与数字单位之间的空格随界面语言走。
//   ① 默认与中文、英文：点号，普通空格，和改动之前逐字相同；
//   ② 法语：小数逗号，数字与单位之间是不换行空格；
//   ③ 公共的数字函数（fmtDb、signed、kHz、rateText、hzRange、详情里的 Hz 与 kHz）都经过它；
//   ④ 负零不出现负号（−0,0 一类），整数不带小数；写进 CSS 与 SVG 的 toFixed 不经本模块；
//   ⑤ 反例：检查要能变红。
//
// 用法：node web-preview/tests/smoke-numfmt-core.mjs [仓库根]

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRun, repoRoot } from "./lib/harness.mjs";

const ROOT = repoRoot();
const run = createRun("数字显示格式");
const at = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const num = await at("web/shared/numfmt.js");
const meter = await at("web/app/meter/meter-core.js");
const flow = await at("web/app/flow/flow-core.js");
const ev = await at("web/app/detail/evidence-core.js");
const { detailOf } = await at("web/app/detail/detail-core.js");
const { measured, withSection } = await at("web-preview/mock/report-fixtures.js");

const NBSP = "\u00a0";

// ---- ① 默认与中英 ----
run.eq(num.decimal("−9.0"), "−9.0", "默认：点号不变");
run.eq(num.fixed(3.14159, 2), "3.14", "默认：fixed 是 toFixed");
run.eq(num.withUnit("5.0", "dB"), "5.0 dB", "默认：数字与单位之间是普通空格");
for (const lang of ["zh", "en"]) {
    num.setNumberLocale(lang);
    run.eq(
        [meter.fmtDb(-9), flow.signed(2.5), flow.kHz(44100), meter.rateText(48000), flow.hzRange([3000, 6000])],
        ["−9.0", "+2.5", "44.1", "48 kHz", "3–6 kHz"],
        `${lang}：公共数字函数保持点号与普通空格`,
    );
}

// ---- ② 法语 ----
num.setNumberLocale("fr");
run.eq(num.decimal("−9.0"), "−9,0", "fr：小数逗号");
run.eq(num.decimal("12"), "12", "fr：整数不变");
run.eq(num.fixed(3.14159, 2), "3,14", "fr：fixed 用逗号");
run.eq(num.withUnit("5,0", "dB"), `5,0${NBSP}dB`, "fr：数字与单位之间是不换行空格");

// 整数分组：法语五位及以上每三位一组（窄不换行空格），四位不分
run.eq(num.integer(16000), "16\u202f000", "fr：一万六千写成 16 000（窄不换行空格分组）");
run.eq(num.integer(9999), "9999", "fr：四位数不分组");
run.eq(num.integer(1234567.4), "1\u202f234\u202f567", "fr：七位数两组");
run.eq(num.integer(-12345), "-12\u202f345", "fr：负数的负号不被分组打断");
run.eq(num.integer(1049.6), "1050", "fr：整数四舍五入");

// ---- ③ 公共函数 ----
run.eq(meter.fmtDb(-9), "−9,0", "fr：fmtDb 负号用 U+2212，小数逗号");
run.eq(meter.fmtDb(-9, 0), "−9", "fr：fmtDb 零位小数是整数");
run.eq(meter.fmtDb(-0.04), "0,0", "fr：舍入后为零不带负号");
run.eq(flow.signed(2.5), "+2,5", "fr：signed 带正负号，小数逗号");
run.eq(flow.signed(-0.04), "+0,0", "fr：signed 舍入后为零不带负号");
run.eq(flow.signed(-3, 0), "−3", "fr：signed 零位小数");
run.eq(flow.kHz(44100), "44,1", "fr：kHz 数字");
run.eq(flow.kHz(48000), "48", "fr：整 kHz 不写小数");
run.eq(meter.rateText(44100), `44,1${NBSP}kHz`, "fr：采样率带单位");
run.eq(flow.hzRange([3000, 6000]), `3–6${NBSP}kHz`, "fr：频段范围");
run.eq(ev.zoomText({ z: 1.25 }), "1,25", "fr：证据画布缩放读数");
run.eq(
    ev.timeTicks(10, [0, 1]).labels.every((s) => !s.includes(".")),
    true,
    "fr：证据画布时间刻度没有点号",
);

// 详情里的数字：频段名与带宽行在渲染时才出文字（不在模块装载时），带宽五位数分组
const sibIn = (lang, bw) => {
    num.setNumberLocale(lang);
    return detailOf("sib", withSection(measured(), "sibilance", { highBandDisabled: true, effectiveBandwidthHz: bw }));
};
const frSib = sibIn("fr", 16000);
run.eq(frSib.expl.vars.a, `3–6${NBSP}kHz`, "fr：详情里的频段名，数字与单位之间是不换行空格");
run.eq(
    frSib.rows.find((r) => r.label.key === "detail.r.bw").abs.text,
    "16\u202f000",
    "fr：详情的带宽是 16 000 Hz，窄不换行空格分组",
);
run.eq(sibIn("zh", 16000).expl.vars.a, "3–6 kHz", "中文：详情里的频段名是普通空格");
run.eq(sibIn("en", 16000).rows.find((r) => r.label.key === "detail.r.bw").abs.text, "16000", "英文：详情的带宽不分组");
num.setNumberLocale("fr");

// ---- ④ 不经本模块的 toFixed 保持点号：CSS 变量与坐标 ----
run.eq(meter.ratio(-20) >= 0, true, "ratio 仍是数");
run.eq(String((0.5).toFixed(2)), "0.50", "CSS 与 SVG 用的 toFixed 保持点号（不经 numfmt）");

num.setNumberLocale("zh");
run.eq(num.integer(16000), "16000", "中文：整数不分组");
num.setNumberLocale("en");
run.eq(num.integer(16000), "16000", "英文：整数不分组");
num.setNumberLocale("fr");

// ---- ⑤ 反例：切回中文后又是点号（状态按语言走，不残留） ----
num.setNumberLocale("zh");
run.eq(meter.fmtDb(-9), "−9.0", "切回中文：点号");
run.check(num.withUnit("1", "s") === "1 s", "切回中文：普通空格");
run.check(num.decimal("1.5") !== "1,5", "反例：中文下不应出现逗号");
num.setNumberLocale("fr");
run.check(num.decimal("1.5") === "1,5", "反例检查：法语下确实换了逗号");
num.setNumberLocale("zh");

run.finish();

// SPDX-License-Identifier: GPL-3.0-or-later
//
// 外壳自己的词条：页脚、关于窗、错误提示。步骤内容、测试面板和报告的词条由各自的页面带来。
// 界面文案全部走词条，不从原生拿句子；两个语言的键必须完全一致，占位符一致（冒烟测试核对）。

export default {
    zh: {
        "shell.hint": "插件不会改变你的声音",
        "shell.version": "Synchain {v}",
        "shell.lang.aria": "界面语言",
        "shell.scale.aria": "窗口缩放",
        "shell.help.aria": "使用指南",
        "shell.about.aria": "Synchain {v}，关于 Miciri",
        "shell.err.scaleLocked": "现在不能缩放窗口，请稍后再试。",
        "shell.err.generic": "操作失败，请再试一次。",
        "about.title": "关于 Miciri",
        "about.body":
            "Miciri 帮你检查你的录音条件：增益、距离、话筒指向、房混和噪声。它在不改变你的声音的情况下进行测量。",
        "about.copyright": "© 2026 Synchain",
        "about.gpl": "Miciri 是免费的开源插件，按 GNU 通用公共许可证（GPL）发布，不提供任何担保。",
        "about.contact": "联系：{mail}",
        "about.license": "查看许可证",
    },
    en: {
        "shell.hint": "The plugin does not change your sound",
        "shell.version": "Synchain {v}",
        "shell.lang.aria": "Language",
        "shell.scale.aria": "Window scale",
        "shell.help.aria": "Guide",
        "shell.about.aria": "Synchain {v}, about Miciri",
        "shell.err.scaleLocked": "The window cannot be scaled right now. Please try again later.",
        "shell.err.generic": "The operation failed. Please try again.",
        "about.title": "About Miciri",
        "about.body":
            "Miciri helps you check your recording conditions: gain, distance, mic direction, room reverb and noise. It measures without changing your sound.",
        "about.copyright": "© 2026 Synchain",
        "about.gpl":
            "Miciri is a free and open-source plugin released under the GNU General Public License (GPL), with no warranty.",
        "about.contact": "Contact: {mail}",
        "about.license": "View license",
    },
    fr: {
        "shell.hint": "Le plugin ne modifie pas votre son",
        "shell.version": "Synchain {v}",
        "shell.lang.aria": "Langue",
        "shell.scale.aria": "Échelle de la fenêtre",
        "shell.help.aria": "Guide",
        "shell.about.aria": "Synchain {v}, à propos de Miciri",
        "shell.err.scaleLocked": "La fenêtre ne peut pas être mise à l’échelle pour le moment. Réessayez plus tard.",
        "shell.err.generic": "L’opération a échoué. Réessayez.",
        "about.title": "À propos de Miciri",
        "about.body":
            "Miciri vous aide à vérifier vos conditions d’enregistrement\u202f: gain, distance, orientation du micro, réverbération et bruit. Il mesure sans modifier votre son.",
        "about.copyright": "© 2026 Synchain",
        "about.gpl":
            "Miciri est un plugin gratuit et open source publié sous la licence publique générale GNU (GPL), sans aucune garantie.",
        "about.contact": "Contact\u202f: {mail}",
        "about.license": "Voir la licence",
    },
};

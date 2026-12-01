// SPDX-License-Identifier: GPL-3.0-or-later
//
// 应用内指南的词条：七步的标题与说明、翻页按钮、提示。文案以已定稿的设计为准；
// 凡是阈值、时长一律不写进词条（目标区、确认时限由界面自己的词条和快照负责）。

export default {
    zh: {
        "guide.hint": "点任意处继续 · Esc 跳过 · ← → 翻页",
        "guide.step": "{n} / {total}",
        "guide.prev": "上一步",
        "guide.next": "下一步",
        "guide.skip": "跳过",
        "guide.done": "完成",
        "guide.input.t": "输入电平表：显示实时音量",
        "guide.input.b": "电平表常驻于页面左侧，反映插件实时接收到的话筒信号强度。",
        "guide.meter.t": "电平表",
        "guide.meter.b": "电平表显示输入电平。浅绿色是目标区间，白线是最近的峰值。上方圆灯表示近期出现过削波。",
        "guide.mic.t": "话筒类型",
        "guide.mic.b": "请选择话筒类型。算法会根据话筒类型提供建议。",
        "guide.main.t": "测试结果",
        "guide.main.b": "每一步的结果显示在这块区域。",
        "guide.cta.t": "开始测试",
        "guide.cta.b": "按下后整个窗口会变成一块大屏幕，确保在远距离也可以看清指示。随时可以点击取消按钮退出。",
        "guide.scale.t": "窗口大小",
        "guide.scale.b": "点击此处修改窗口大小。选择之后需要点击确认，否则会自动退回原大小，以防窗口过大无法操作。",
        "guide.help.t": "再看一遍",
        "guide.help.b": "点这个圆形“?”可以重看引导。",
    },
    en: {
        "guide.hint": "Click anywhere to continue · Esc to skip · ← → to turn pages",
        "guide.step": "{n} / {total}",
        "guide.prev": "Back",
        "guide.next": "Next",
        "guide.skip": "Skip",
        "guide.done": "Done",
        "guide.input.t": "Input level meter: shows the live volume",
        "guide.input.b":
            "The level meter stays on the left of the page and shows the strength of the mic signal the plugin is receiving in real time.",
        "guide.meter.t": "Level meter",
        "guide.meter.b":
            "The level meter shows the input level. The light-green band is the target range and the white line is the recent peak. The round lamp above shows that clipping occurred recently.",
        "guide.mic.t": "Mic type",
        "guide.mic.b": "Please choose your mic type. The algorithm gives advice based on the mic type.",
        "guide.main.t": "Test results",
        "guide.main.b": "Each step’s result is shown in this area.",
        "guide.cta.t": "Start a test",
        "guide.cta.b":
            "After you press it, the whole window turns into one big screen so the instructions can be read from a distance. You can press the cancel button at any time to exit.",
        "guide.scale.t": "Window size",
        "guide.scale.b":
            "Click here to change the window size. After choosing a size you need to confirm it; otherwise it goes back to the original size automatically, so the window cannot end up too large to use.",
        "guide.help.t": "See it again",
        "guide.help.b": "Press this round “?” to replay the guide.",
    },
    fr: {
        "guide.hint": "Cliquez n’importe où pour continuer · Échap pour passer · ← → pour changer de page",
        "guide.step": "{n} / {total}",
        "guide.prev": "Précédent",
        "guide.next": "Suivant",
        "guide.skip": "Passer",
        "guide.done": "Terminé",
        "guide.input.t": "Indicateur de niveau d’entrée\u202f: affiche le volume en direct",
        "guide.input.b":
            "L’indicateur de niveau reste à gauche de la page et montre en temps réel la force du signal du micro reçu par le plugin.",
        "guide.meter.t": "Indicateur de niveau",
        "guide.meter.b":
            "L’indicateur de niveau montre le niveau d’entrée. La bande vert clair est la plage cible et la ligne blanche la crête récente. Le voyant rond au-dessus indique qu’un écrêtage s’est produit récemment.",
        "guide.mic.t": "Type de micro",
        "guide.mic.b": "Choisissez le type de micro. L’algorithme donne des conseils selon le type de micro.",
        "guide.main.t": "Résultats des tests",
        "guide.main.b": "Le résultat de chaque étape s’affiche dans cette zone.",
        "guide.cta.t": "Lancer un test",
        "guide.cta.b":
            "Après avoir cliqué, toute la fenêtre devient un grand écran pour que les consignes restent lisibles de loin. Vous pouvez à tout moment cliquer sur le bouton d’annulation pour quitter.",
        "guide.scale.t": "Taille de la fenêtre",
        "guide.scale.b":
            "Cliquez ici pour modifier la taille de la fenêtre. Après votre choix, il faut confirmer\u202f; sinon la fenêtre revient automatiquement à sa taille d’origine, pour éviter qu’elle devienne trop grande pour être utilisable.",
        "guide.help.t": "Revoir le guide",
        "guide.help.b": "Cliquez sur ce «\u202f?\u202f» rond pour relancer le guide.",
    },
};

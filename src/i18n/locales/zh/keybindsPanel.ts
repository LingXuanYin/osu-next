import type { TranslationTable } from '../../core.ts'

export default {
  'settings.keybinds.tab_ruleset': '游玩动作',
  'settings.keybinds.tab_global': '全局快捷键',
  'settings.keybinds.ruleset_label': '规则集',
  'settings.keybinds.mania_variant_label': 'mania 键数',
  'settings.keybinds.global_category_label': '全局快捷键分类',
  'settings.keybinds.category_general': '通用',
  'settings.keybinds.category_overlays': '浮层',
  'settings.keybinds.category_in_game': '游戏内',
  'settings.keybinds.category_replay': '回放',
  'settings.keybinds.category_song_select': '选歌',
  'settings.keybinds.category_audio': '音频',

  'settings.keybinds.empty': '没有匹配的键位',
  'settings.keybinds.capturing': '按下新键…',
  'settings.keybinds.cancel': '取消',
  'settings.keybinds.clear': '清除',
  'settings.keybinds.reset_category': '恢复本分类全部默认',

  'settings.keybinds.error_wheel_banned': '游玩动作不能绑定鼠标滚轮',
  'settings.keybinds.error_mouse_buttons': '全局快捷键不能绑定鼠标左右键',
  'settings.keybinds.conflict_title': '按键冲突',
  'settings.keybinds.conflict_body': '{key} 已经绑定给「{action}」的第 {slot} 槽。',
  'settings.keybinds.conflict_keep': '保留原绑定',
  'settings.keybinds.conflict_apply': '应用新绑定',
} satisfies TranslationTable

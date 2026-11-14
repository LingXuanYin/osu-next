import type { TranslationTable } from '../../core.ts'

export default {
  'settings.keybinds.tab_ruleset': 'ゲームプレイ操作',
  'settings.keybinds.tab_global': 'グローバルショートカット',
  'settings.keybinds.ruleset_label': 'ルールセット',
  'settings.keybinds.mania_variant_label': 'mania のキー数',
  'settings.keybinds.global_category_label': 'グローバルショートカットの分類',
  'settings.keybinds.category_general': '一般',
  'settings.keybinds.category_overlays': 'オーバーレイ',
  'settings.keybinds.category_in_game': 'ゲーム内',
  'settings.keybinds.category_replay': 'リプレイ',
  'settings.keybinds.category_song_select': '選曲',
  'settings.keybinds.category_audio': 'オーディオ',

  'settings.keybinds.empty': '一致するキー割り当てがありません',
  'settings.keybinds.capturing': 'キーの組み合わせを押して新しい割り当てを設定…',
  'settings.keybinds.cancel': 'キャンセル',
  'settings.keybinds.clear': '割り当てを解除',
  'settings.keybinds.reset_category': 'このセクションの割り当てをすべてリセット',

  'settings.keybinds.error_wheel_banned': 'ゲームプレイ操作にはマウスホイールを割り当てられません',
  'settings.keybinds.error_mouse_buttons': 'グローバルショートカットにはマウスの左右ボタンを割り当てられません',
  'settings.keybinds.conflict_title': 'キー割り当ての競合',
  'settings.keybinds.conflict_body': '{key} はすでに「{action}」のスロット {slot} に割り当てられています。',
  'settings.keybinds.conflict_keep': '既存を維持',
  'settings.keybinds.conflict_apply': '新しい割り当てを適用',
} satisfies TranslationTable

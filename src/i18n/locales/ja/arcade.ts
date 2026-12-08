import type { TranslationTable } from '../../core.ts'

export default {
  'arcade.mode.trace': 'トレース',
  'arcade.mode.dash': 'ダッシュ',
  'arcade.mode.scanline': 'スキャンライン',
  'arcade.mode.bounce': 'バウンス',

  'arcade.toolbar.group': 'アーケードモード',
  'arcade.toolbar.tooltip_sub': 'アーケードモード、どの譜面でも遊べます',
  'arcade.toolbar.official_group': '公式モード',
  'arcade.toolbar.mode_menu': 'ゲームモード：{mode}',

  'arcade.results.gauge_window': 'Great 判定幅 ±{ms}ms',
  'arcade.results.gauge_label': 'ヒットタイミング：UR {ur}、平均 {mean}、Great 判定幅 ±{window}ms',
} satisfies TranslationTable

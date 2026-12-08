import type { TranslationTable } from '../../core.ts'

export default {
  'arcade.mode.trace': '트레이스',
  'arcade.mode.dash': '대시',
  'arcade.mode.scanline': '스캔라인',
  'arcade.mode.bounce': '바운스',

  'arcade.toolbar.group': '아케이드 모드',
  'arcade.toolbar.tooltip_sub': '아케이드 모드, 어떤 비트맵이든 플레이',
  'arcade.toolbar.official_group': '공식 모드',
  'arcade.toolbar.mode_menu': '게임 모드: {mode}',

  'arcade.results.gauge_window': 'Great 판정 범위 ±{ms}ms',
  'arcade.results.gauge_label': '타이밍: UR {ur}, 평균 {mean}, Great 판정 범위 ±{window}ms',
} satisfies TranslationTable

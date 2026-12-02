import type { TranslationTable } from '../../core.ts'

export default {
  'results.heading': 'リザルト',

  'results.card.no_mods': 'Mod なし',
  'results.card.mapped_by': '譜面作者',
  'results.card.local_score': 'ローカルスコア',
  'results.card.played_on': 'プレイ日時 {date}',
  'results.card.accuracy': '精度',
  'results.card.max_combo': '最大コンボ',

  'results.stats.heading': '統計',
  'results.stats.collapse': 'たたむ',
  'results.stats.collapse_title': '統計パネルをたたんで成績カードに戻る',
  'results.stats.hit_distribution': 'ヒット分布',
  'results.stats.average_hit_error_title': '平均ヒットエラー',
  'results.stats.unstable_rate_title': '不安定レート',
  'results.stats.ur_gloss': 'ヒット時刻のずれの標準偏差 ×10。小さいほど安定',
  'results.stats.average_error_abbr': '平均誤差',
  'results.stats.average_error_gloss': 'ヒット誤差の平均値。負は早め、正は遅め',
  'results.stats.timing_empty': 'このプレイには集計できるタイミング判定がありません。',
  'results.stats.heatmap_heading': 'ヒット位置ヒートマップ',
  'results.stats.heatmap_empty': 'このプレイには集計できるサークルのヒット座標がありません。',
  'results.stats.catch_no_stats':
    'catch には追加のリザルト統計グラフがありません。公式の catch 統計パネルは pp の内訳グラフだけで、このプロジェクトは pp を扱わない（プロジェクトの説明を参照）ため、代わりに置くものがありません。判定の内訳（フルーツ・しずく・ミスの数）は上に表示されています。',

  'results.offset.early': '{offset}ms 早い',
  'results.offset.late': '{offset}ms 遅い',

  'results.histogram.label': 'ヒット分布：{parts}',
  'results.histogram.total': '合計 {total} ヒット',
  'results.histogram.early_late': '早め {early}%、遅め {late}%',
  'results.histogram.ur': 'UR {value}',
  'results.histogram.average_error': '平均誤差 {value}',
  'results.list_separator': '、',

  'results.heatmap.label_empty': 'ヒット位置ヒートマップ：集計できるサークルのヒットがありません',
  'results.heatmap.label': 'ヒット位置ヒートマップ：サークルのヒット合計 {total} 回、{percent}% が判定範囲内、最も密集しているのは{where}',
  'results.heatmap.centre': '中央',
  'results.heatmap.off_centre': '{horizontal}{vertical}寄り',
  'results.direction.top': '上',
  'results.direction.bottom': '下',
  'results.direction.left': '左',
  'results.direction.right': '右',

  'results.bar.replay': 'リプレイ',
  'results.bar.replay_title': 'このプレイのリプレイを見る',
  'results.bar.replay_unavailable_title': 'このプレイには見られるリプレイがありません',
  'results.bar.retry': 'リトライ',
  'results.bar.retry_title': '同じ譜面・同じ Mod で最初からやり直す',
  'results.bar.back': '選曲に戻る',
} satisfies TranslationTable

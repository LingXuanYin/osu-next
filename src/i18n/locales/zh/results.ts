import type { TranslationTable } from '../../core.ts'

export default {
  'results.heading': '结算',

  'results.card.no_mods': '无 Mod',
  'results.card.mapped_by': '谱师',
  'results.card.local_score': '本地成绩',
  'results.card.played_on': '游玩于 {date}',
  'results.card.accuracy': '准确率',
  'results.card.max_combo': '最大连击',

  'results.stats.heading': '统计',
  'results.stats.collapse': '收起',
  'results.stats.collapse_title': '收起统计面板，回到成绩卡',
  'results.stats.hit_distribution': '判定分布',
  'results.stats.average_hit_error_title': '平均命中误差',
  'results.stats.unstable_rate_title': '不稳定率',
  'results.stats.ur_gloss': '判定时间偏差的标准差 ×10，越小越稳',
  'results.stats.average_error_abbr': '平均偏差',
  'results.stats.average_error_gloss': '判定偏差的平均值：负为偏早，正为偏晚',
  'results.stats.timing_empty': '本局没有可统计的计时判定。',
  'results.stats.heatmap_heading': '命中位置热力图',
  'results.stats.heatmap_empty': '本局没有可统计的圆圈命中坐标。',
  'results.stats.catch_no_stats':
    'catch 没有额外的结算统计图表——官方 catch 结算统计面板本来就只有 pp 分项对比图这一项内容，本项目不做 pp（见项目说明），所以这里没有替代内容可放。判定明细（果实/水滴/miss 计数）见上方。',

  'results.offset.early': '提前 {offset}ms',
  'results.offset.late': '落后 {offset}ms',

  'results.histogram.label': '判定分布：{parts}',
  'results.histogram.total': '共 {total} 次命中',
  'results.histogram.early_late': '提前 {early}%、落后 {late}%',
  'results.histogram.ur': 'UR {value}',
  'results.histogram.average_error': '平均偏差 {value}',
  'results.list_separator': '，',

  'results.heatmap.label_empty': '命中位置热力图：没有可统计的圆圈命中',
  'results.heatmap.label': '命中位置热力图：共 {total} 次圆圈命中，{percent}% 落在命中区内，最密集处{where}',
  'results.heatmap.centre': '位于正中',
  'results.heatmap.off_centre': '偏{vertical}{horizontal}',
  'results.direction.top': '上',
  'results.direction.bottom': '下',
  'results.direction.left': '左',
  'results.direction.right': '右',

  'results.bar.replay': '回放',
  'results.bar.replay_title': '重看这一局的回放',
  'results.bar.replay_unavailable_title': '这一局没有可以重看的回放',
  'results.bar.retry': '重试',
  'results.bar.retry_title': '同一张谱面、同一组 mods，重新开始',
  'results.bar.back': '返回选歌',
} satisfies TranslationTable

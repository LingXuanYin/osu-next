import type { TranslationTable } from '../../core.ts'

export default {
  'app.errors.no_run_to_save': '没有可以保存的这一局',
  'app.errors.replay_source_missing': '找不到这份谱面的原始数据，无法观看回放',
  'app.errors.replay_difficulty_missing': '这份难度已经不在谱面库里，无法观看回放',
  'app.errors.watch_replay_failed': '观看回放失败：{reason}',
  'app.errors.beatmap_load_failed': '谱面加载失败：{reason}',
  'app.errors.retry_source_missing': '找不到这份谱面的原始数据，无法重试',
  'app.errors.retry_difficulty_missing': '这份难度已经不在谱面库里，无法重试',
  'app.errors.retry_failed': '重试失败：{reason}',
  'app.errors.no_replay_to_watch_again': '这一局没有可以重看的回放',
  'app.stale_bundle.title': '游戏已更新',
  'app.stale_bundle.message': '刷新页面后继续。',
  'app.stale_bundle.refresh': '刷新',
  'app.stale_bundle.later': '稍后',
  'app.stale_bundle.importing': '还有导入没有完成，刷新会中断它。',
} satisfies TranslationTable

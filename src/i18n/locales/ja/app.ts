import type { TranslationTable } from '../../core.ts'

export default {
  'app.errors.no_run_to_save': '保存できるプレイがありません',
  'app.errors.replay_source_missing': 'この譜面の元データが見つからないため、リプレイを視聴できません',
  'app.errors.replay_difficulty_missing': 'この難易度は譜面ライブラリにないため、リプレイを視聴できません',
  'app.errors.watch_replay_failed': 'リプレイの視聴に失敗しました：{reason}',
  'app.errors.beatmap_load_failed': '譜面の読み込みに失敗しました：{reason}',
  'app.errors.retry_source_missing': 'この譜面の元データが見つからないため、リトライできません',
  'app.errors.retry_difficulty_missing': 'この難易度は譜面ライブラリにないため、リトライできません',
  'app.errors.retry_failed': 'リトライに失敗しました：{reason}',
  'app.errors.no_replay_to_watch_again': 'このプレイには見直せるリプレイがありません',
  'app.stale_bundle.title': 'ゲームが更新されました',
  'app.stale_bundle.message': 'ページを再読み込みすると続けられます。',
  'app.stale_bundle.refresh': '再読み込み',
  'app.stale_bundle.later': 'あとで',
  'app.stale_bundle.importing': 'インポートがまだ完了していません。再読み込みするとインポートが中断されます。',
} satisfies TranslationTable

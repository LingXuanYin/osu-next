import type { TranslationTable } from '../../core.ts'

export default {
  'gameplay.menu.continue': '再開',
  'gameplay.menu.retry': 'リトライ',
  'gameplay.menu.quit': '終了',
  'gameplay.menu.paused': '一時停止中',
  'gameplay.menu.failed': '失敗',
  'gameplay.menu.retry_count': 'リトライ回数:',
  'gameplay.menu.song_progress': '曲の進行:',
  'gameplay.menu.accuracy': '精度',

  'gameplay.save.save': 'スコアを保存',
  'gameplay.save.importing': 'インポート中',
  'gameplay.save.watch_replay': 'リプレイを見る',
  'gameplay.save.unavailable': 'リプレイは利用できません',

  'gameplay.hold_for_menu.hold': '長押しでメニュー',
  'gameplay.hold_for_menu.press': '押してメニュー',
  'gameplay.touch.pause': '一時停止',

  'gameplay.resume.message': 'オレンジ色のカーソルをクリックして再開',
  'gameplay.resume.cursor_label': 'クリックしてプレイを再開',

  'gameplay.player_you': 'あなた',

  'gameplay.hud.accuracy': '精度',
  'gameplay.hud.combo': 'コンボ',
  'gameplay.hud.health': 'ライフ',

  'gameplay.break.current_progress': '現在の進行状況',
  'gameplay.break.grade': 'ランク',

  'gameplay.errors.replay_mode_mismatch': 'replay.mode ({replayMode}) と beatmap.general.mode ({beatmapMode}) が一致しません',
  'gameplay.errors.replay_converter_mismatch': 'この {mode} のリプレイは変換バージョン {recorded} で記録されました。現在のバージョンは {current} のため再生できません。',
  'gameplay.errors.time_stretch_worker': 'タイムストレッチ worker でエラーが発生しました：{detail}',
} satisfies TranslationTable

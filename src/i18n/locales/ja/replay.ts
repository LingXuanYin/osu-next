import type { TranslationTable } from '../../core.ts'

export default {
  'replay.banner.text': '{player} が {title} をプレイ中の記録を再生しています（{date}）',
  'replay.progress.label': '曲の進行',

  'replay.fail.title': 'このプレイは失敗と判定されました',
  'replay.fail.go_to_results': 'リザルトへ',

  'replay.panel.collapse': 'リプレイ設定を閉じる',
  'replay.panel.expand': 'リプレイ設定を開く',
  'replay.panel.playback_title': '再生',
  'replay.panel.analysis_title': '分析設定',
  'replay.panel.group_collapse': '「{title}」を折りたたむ',
  'replay.panel.group_expand': '「{title}」を展開',
  'replay.panel.seek_backward': '{seconds} 秒戻る',
  'replay.panel.seek_forward': '{seconds} 秒進む',
  'replay.panel.step_backward': '1 フレーム戻る',
  'replay.panel.step_forward': '1 フレーム進む',
  'replay.panel.resume': '再開',
  'replay.panel.pause': '一時停止',
  'replay.panel.playback_speed': '再生速度',
  'replay.panel.show_click_markers': 'クリックマーカーを表示',
  'replay.panel.show_frame_markers': 'フレームマーカーを表示',
  'replay.panel.show_cursor_path': 'カーソルの軌跡を表示',
  'replay.panel.hide_gameplay_cursor': 'プレイ中のカーソルを隠す',
  'replay.panel.display_length': '表示時間',
} satisfies TranslationTable

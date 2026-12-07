import type { TranslationTable } from '../../core.ts'

export default {
  'gameplay.menu.continue': '继续',
  'gameplay.menu.retry': '重试',
  'gameplay.menu.quit': '退出',
  'gameplay.menu.paused': '已暂停',
  'gameplay.menu.failed': '失败',
  'gameplay.menu.retry_count': '重试次数',
  'gameplay.menu.song_progress': '歌曲进度',
  'gameplay.menu.accuracy': '准确率',

  'gameplay.save.save': '保存成绩',
  'gameplay.save.importing': '导入中',
  'gameplay.save.watch_replay': '观看回放',
  'gameplay.save.unavailable': '回放不可用',

  'gameplay.hold_for_menu.hold': '按住以暂停',
  'gameplay.hold_for_menu.press': '按下以暂停',
  'gameplay.touch.pause': '暂停',

  'gameplay.resume.message': '点击橙色光标以继续',
  'gameplay.resume.cursor_label': '点击以恢复游玩',

  'gameplay.player_you': '你',

  'gameplay.hud.accuracy': '准确率',
  'gameplay.hud.combo': '连击',
  'gameplay.hud.health': '血量',

  'gameplay.break.current_progress': '当前进度',
  'gameplay.break.grade': '评级',

  'gameplay.errors.replay_mode_mismatch': 'replay.mode ({replayMode}) 与 beatmap.general.mode ({beatmapMode}) 不一致',
  'gameplay.errors.replay_converter_mismatch': '这份 {mode} 回放录制时的转谱版本是 {recorded}，当前版本是 {current}，无法回放。',
  'gameplay.errors.time_stretch_worker': '时间伸缩的 worker 出错：{detail}',
} satisfies TranslationTable

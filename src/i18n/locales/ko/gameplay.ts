import type { TranslationTable } from '../../core.ts'

export default {
  'gameplay.menu.continue': '계속',
  'gameplay.menu.retry': '다시 시도',
  'gameplay.menu.quit': '나가기',
  'gameplay.menu.paused': '일시 정지됨',
  'gameplay.menu.failed': '실패',
  'gameplay.menu.retry_count': '재시도 횟수:',
  'gameplay.menu.song_progress': '곡 진행도:',
  'gameplay.menu.accuracy': '정확도',

  'gameplay.save.save': '점수 저장',
  'gameplay.save.importing': '가져오는 중',
  'gameplay.save.watch_replay': '리플레이 보기',
  'gameplay.save.unavailable': '리플레이를 사용할 수 없음',

  'gameplay.hold_for_menu.hold': '길게 눌러 메뉴',
  'gameplay.hold_for_menu.press': '눌러서 메뉴',
  'gameplay.touch.pause': '일시 정지',

  'gameplay.resume.message': '주황색 커서를 클릭해 계속하세요',
  'gameplay.resume.cursor_label': '클릭하여 플레이 재개',

  'gameplay.player_you': '나',

  'gameplay.hud.accuracy': '정확도',
  'gameplay.hud.combo': '콤보',
  'gameplay.hud.health': '체력',

  'gameplay.break.current_progress': '현재 진행 상황',
  'gameplay.break.grade': '등급',

  'gameplay.errors.replay_mode_mismatch': 'replay.mode ({replayMode})와 beatmap.general.mode ({beatmapMode})가 일치하지 않습니다',
  'gameplay.errors.replay_converter_mismatch': '이 {mode} 리플레이는 변환 버전 {recorded}로 기록되었습니다. 현재 버전은 {current}이므로 재생할 수 없습니다.',
  'gameplay.errors.time_stretch_worker': '타임 스트레치 worker 오류: {detail}',
} satisfies TranslationTable

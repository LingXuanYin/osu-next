import type { TranslationTable } from '../../core.ts'

export default {
  'replay.banner.text': '{player} 님이 {title}을(를) 플레이한 기록을 시청 중 ({date})',
  'replay.progress.label': '곡 진행도',

  'replay.fail.title': '이번 플레이는 실패로 판정되었습니다',
  'replay.fail.go_to_results': '결과로 이동',

  'replay.panel.collapse': '리플레이 설정 접기',
  'replay.panel.expand': '리플레이 설정 펼치기',
  'replay.panel.playback_title': '재생',
  'replay.panel.analysis_title': '분석 설정',
  'replay.panel.group_collapse': '"{title}" 접기',
  'replay.panel.group_expand': '"{title}" 펼치기',
  'replay.panel.seek_backward': '{seconds}초 뒤로',
  'replay.panel.seek_forward': '{seconds}초 앞으로',
  'replay.panel.step_backward': '한 프레임 뒤로',
  'replay.panel.step_forward': '한 프레임 앞으로',
  'replay.panel.resume': '계속',
  'replay.panel.pause': '일시 정지',
  'replay.panel.playback_speed': '재생 속도',
  'replay.panel.show_click_markers': '클릭 마커 표시',
  'replay.panel.show_frame_markers': '프레임 마커 표시',
  'replay.panel.show_cursor_path': '커서 경로 표시',
  'replay.panel.hide_gameplay_cursor': '플레이 커서 숨기기',
  'replay.panel.display_length': '표시 길이',
} satisfies TranslationTable

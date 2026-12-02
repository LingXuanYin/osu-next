import type { TranslationTable } from '../../core.ts'

export default {
  'results.heading': '결과',

  'results.card.no_mods': '모드 없음',
  'results.card.mapped_by': '맵퍼',
  'results.card.local_score': '로컬 점수',
  'results.card.played_on': '플레이 일시 {date}',
  'results.card.accuracy': '정확도',
  'results.card.max_combo': '최대 콤보',

  'results.stats.heading': '통계',
  'results.stats.collapse': '접기',
  'results.stats.collapse_title': '통계 패널을 접고 점수 카드로 돌아가기',
  'results.stats.hit_distribution': '히트 분포',
  'results.stats.average_hit_error_title': '평균 히트 오차',
  'results.stats.unstable_rate_title': '불안정도',
  'results.stats.ur_gloss': '히트 타이밍 오차의 표준편차 ×10, 작을수록 안정적',
  'results.stats.average_error_abbr': '평균 오차',
  'results.stats.average_error_gloss': '히트 오차의 평균: 음수는 빠름, 양수는 늦음',
  'results.stats.timing_empty': '이번 플레이에는 집계할 수 있는 타이밍 판정이 없습니다.',
  'results.stats.heatmap_heading': '히트 위치 히트맵',
  'results.stats.heatmap_empty': '이번 플레이에는 집계할 수 있는 서클 히트 좌표가 없습니다.',
  'results.stats.catch_no_stats':
    'catch에는 추가 결과 통계 차트가 없습니다. 공식 catch 통계 패널에는 원래 pp 세부 비교 차트뿐이고, 이 프로젝트는 pp를 다루지 않으므로(프로젝트 설명 참고) 대신 넣을 내용이 없습니다. 판정 내역(과일/물방울/미스 개수)은 위에 있습니다.',

  'results.offset.early': '{offset}ms 빠름',
  'results.offset.late': '{offset}ms 늦음',

  'results.histogram.label': '히트 분포: {parts}',
  'results.histogram.total': '총 {total}회 히트',
  'results.histogram.early_late': '빠름 {early}%, 늦음 {late}%',
  'results.histogram.ur': 'UR {value}',
  'results.histogram.average_error': '평균 오차 {value}',
  'results.list_separator': ', ',

  'results.heatmap.label_empty': '히트 위치 히트맵: 집계할 수 있는 서클 히트가 없습니다',
  'results.heatmap.label': '히트 위치 히트맵: 서클 히트 총 {total}회, {percent}%가 판정 범위 안, 가장 밀집된 곳은 {where}',
  'results.heatmap.centre': '중앙',
  'results.heatmap.off_centre': '{horizontal} {vertical}',
  'results.direction.top': '위쪽',
  'results.direction.bottom': '아래쪽',
  'results.direction.left': '왼쪽',
  'results.direction.right': '오른쪽',

  'results.bar.replay': '리플레이',
  'results.bar.replay_title': '이번 플레이의 리플레이 보기',
  'results.bar.replay_unavailable_title': '이번 플레이에는 볼 수 있는 리플레이가 없습니다',
  'results.bar.retry': '다시 시도',
  'results.bar.retry_title': '같은 비트맵, 같은 모드로 다시 시작',
  'results.bar.back': '선곡으로 돌아가기',
} satisfies TranslationTable

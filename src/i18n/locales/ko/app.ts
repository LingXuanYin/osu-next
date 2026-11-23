import type { TranslationTable } from '../../core.ts'

export default {
  'app.errors.no_run_to_save': '저장할 플레이가 없습니다',
  'app.errors.replay_source_missing': '이 비트맵의 원본 데이터를 찾을 수 없어 리플레이를 볼 수 없습니다',
  'app.errors.replay_difficulty_missing': '이 난이도는 비트맵 라이브러리에 없어 리플레이를 볼 수 없습니다',
  'app.errors.watch_replay_failed': '리플레이 보기에 실패했습니다: {reason}',
  'app.errors.beatmap_load_failed': '비트맵을 불러오지 못했습니다: {reason}',
  'app.errors.retry_source_missing': '이 비트맵의 원본 데이터를 찾을 수 없어 다시 시도할 수 없습니다',
  'app.errors.retry_difficulty_missing': '이 난이도는 비트맵 라이브러리에 없어 다시 시도할 수 없습니다',
  'app.errors.retry_failed': '다시 시도하지 못했습니다: {reason}',
  'app.errors.no_replay_to_watch_again': '이 플레이에는 다시 볼 수 있는 리플레이가 없습니다',
  'app.stale_bundle.title': '게임이 업데이트되었습니다',
  'app.stale_bundle.message': '페이지를 새로고침한 뒤 계속하세요.',
  'app.stale_bundle.refresh': '새로고침',
  'app.stale_bundle.later': '나중에',
  'app.stale_bundle.importing': '가져오기가 아직 끝나지 않았습니다. 새로고침하면 가져오기가 중단됩니다.',
} satisfies TranslationTable

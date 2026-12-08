import type { TranslationTable } from '../../core.ts'

export default {
  'storage.import.beatmap_paused': '플레이 중이라 비트맵 가져오기를 일시 정지했습니다…',
  'storage.import.skin_paused': '플레이 중이라 스킨 가져오기를 일시 정지했습니다…',
  'storage.import.nothing_found': '가져올 수 있는 비트맵을 찾지 못했습니다',
  'storage.import.beatmap_initialising': '비트맵 가져오기 준비 중…',
  'storage.import.beatmap_progress': '비트맵 가져오는 중: {completed}/{total} 완료',
  'storage.import.skin_initialising': '스킨 가져오기 준비 중…',
  'storage.import.skin_progress': '스킨 가져오는 중: {completed}/{total} 완료',
  'storage.import.failed': '가져오기 실패',
  'storage.import.beatmap_imported_one': '가져오기 완료: {name}',
  'storage.import.beatmap_imported_many': '가져오기 완료: 비트맵 세트 {count}개',
  'storage.import.click_to_view': ', 클릭해서 보기',
  'storage.import.complete_with_failures': '가져오기 완료, {count}개 실패',
  'storage.import.imported_partial': '{total}개 중 {count}개를 가져왔습니다',
  'storage.import.bad_files_one': '{count}개 파일을 가져오지 못했습니다(읽을 수 없음, 올바른 .osz가 아님, 또는 분석할 수 있는 난이도 없음)',
  'storage.import.bad_files_other': '{count}개 파일을 가져오지 못했습니다(읽을 수 없음, 올바른 .osz가 아님, 또는 분석할 수 있는 난이도 없음)',

  'storage.skin.read_failed': '스킨을 불러오지 못했습니다({name}): 파일을 읽을 수 없습니다(선택한 뒤 옮겨졌거나 수정되었을 수 있음)',
  'storage.skin.load_failed': '스킨을 불러오지 못했습니다({name}): {reason}',
  'storage.skin.imported_one': '스킨 "{name}"을(를) 가져왔습니다',
  'storage.skin.imported_many': '스킨 {count}개를 가져왔습니다',
  'storage.skin.click_to_use_named': ', 클릭하여 "{name}" 사용',
  'storage.skin.now_using': ', 현재 스킨으로 전환했습니다',

  'storage.reimport.duplicate': '{filename}: 라이브러리에 있는 비트맵 세트와 내용이 완전히 같아 건너뛰었습니다. 점수에는 영향이 없습니다.',

  'storage.failure.quota': '저장 공간이 부족해 데이터가 저장되지 않았습니다. 선곡 화면에서 쓰지 않는 비트맵 세트를 선택하고 하단의 "옵션"에서 "비트맵 세트 전체 삭제"를 누른 뒤 다시 시도하세요.',
  'storage.failure.read_write': '로컬 데이터를 읽거나 쓰는 중 오류가 발생했습니다. 방금 데이터가 저장되지 않았거나 읽히지 않았을 수 있습니다. 페이지를 새로고침한 뒤 다시 시도하세요.',
  'storage.failure.unavailable': '브라우저가 이 사이트의 로컬 저장소 사용을 허용하지 않아 비트맵, 점수, 설정을 저장할 수 없습니다. 브라우저 설정에서 이 사이트의 데이터 저장을 허용한 뒤 페이지를 새로고침하세요.',
  'storage.failure.unknown': '로컬 저장소에서 분류할 수 없는 오류가 발생했습니다. 방금 데이터가 저장되지 않았을 수 있습니다. 페이지를 새로고침한 뒤 다시 시도하세요.',
} satisfies TranslationTable

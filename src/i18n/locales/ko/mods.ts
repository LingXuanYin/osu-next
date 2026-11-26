import type { TranslationTable } from '../../core.ts'

export default {
  'mods.customisation.header': '사용자 지정',
  'mods.customisation.disabled_reason': '사용자 지정할 수 있는 모드가 선택되지 않았습니다.',
  'mods.customisation.follow_beatmap': '비트맵 값 따르기',
  'mods.customisation.follow_beatmap_for': '{label}: 비트맵 값 따르기',
  'mods.customisation.reset': '초기화',
  'mods.customisation.seed_random': '무작위',

  'mods.presets.title': '개인 프리셋',
  'mods.presets.add': '프리셋 추가',
  'mods.presets.edit_title': '프리셋 편집',
  'mods.presets.actions': '프리셋 작업',
  'mods.presets.edit': '편집',
  'mods.presets.delete': '삭제',
  'mods.presets.delete_title': '다음 항목을 삭제하시겠습니까?',
  'mods.presets.name': '이름',
  'mods.presets.description': '설명',
  'mods.presets.use_current_mods': '현재 모드 사용',
  'mods.presets.save': '저장',

  'mods.speed_toast': '모드 사용자 지정: 속도를 {speed}x로 변경({increaseKeys} / {decreaseKeys})',

  'mods.tooltip.incompatible_with': '함께 쓸 수 없는 모드:',
  'mods.tooltip.compatible_with_all': '모든 모드와 함께 쓸 수 있음',
} satisfies TranslationTable

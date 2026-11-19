import type { TranslationTable } from '../../core.ts'

export default {
  'settings.offset.hint_none': '비트맵을 몇 개 플레이하면 권장 오프셋을 알려 드립니다!',
  'settings.offset.hint_correct_one': '최근 {count}번의 플레이를 보면 오프셋이 올바르게 설정되어 있습니다!',
  'settings.offset.hint_correct_many': '최근 {count}번의 플레이를 보면 오프셋이 올바르게 설정되어 있습니다!',
  'settings.offset.hint_suggest_one': '최근 {count}번의 플레이를 보면 권장 오프셋은 {offset}입니다.',
  'settings.offset.hint_suggest_many': '최근 {count}번의 플레이를 보면 권장 오프셋은 {offset}입니다.',
  'settings.offset.explain_earlier': '{offset}(오브젝트가 더 일찍 나타남)',
  'settings.offset.explain_later': '{offset}(오브젝트가 더 늦게 나타남)',

  'settings.offset.wizard_title': '오프셋 마법사',
  'settings.offset.wizard_lead': '메트로놈에 맞춰 탭하여 기기 지연을 측정하고 권장 오프셋을 구합니다.',
  'settings.offset.wizard_step_1': '평소 게임할 때 쓰는 헤드폰이나 스피커를 준비하세요.',
  'settings.offset.wizard_step_2': '"시작"을 누르면 먼저 {count}박의 준비 박자가 나옵니다.',
  'settings.offset.wizard_step_3': '그다음 박자마다 아무 키나 누르거나 원을 클릭하세요. 총 {count}번 기록합니다.',
  'settings.offset.wizard_note': '현재 오프셋 {offset}(으)로 측정합니다. 결과는 확인한 뒤에만 설정에 저장됩니다.',
  'settings.offset.wizard_blocked_while_playing': '오프셋 마법사는 게임을 일시정지한 상태에서 사용할 수 있습니다. 먼저 맵을 일시정지한 뒤 여기서 여세요.',
  'settings.offset.wizard_start': '시작',

  'settings.offset.wizard_warming_up': '먼저 박자를 듣고, 익숙해지면 언제든 탭을 시작하세요',
  'settings.offset.wizard_tapping': '박자마다 탭하세요',
  'settings.offset.wizard_pad_label': '탭 영역: 박자마다 클릭하거나 아무 키나 누르세요',
  'settings.offset.wizard_progress': '기록됨 {count} / {target}회',
  'settings.offset.wizard_last_tap': '최근 탭 {value}',
  'settings.offset.wizard_last_tap_ignored': '최근 탭 {value}(집계 제외)',
  'settings.offset.wizard_cancel': '취소',

  'settings.offset.bias_none': '거의 오차가 없습니다',
  'settings.offset.bias_late': '평균 {ms} ms 늦습니다',
  'settings.offset.bias_early': '평균 {ms} ms 빠릅니다',
  'settings.offset.wizard_result': '측정이 끝났습니다. {bias}(유효한 탭 {count}번의 중앙값).',
  'settings.offset.wizard_suggestion': '현재 오프셋 {current} → 권장 오프셋 {suggested}. "적용"을 누를 때만 설정에 저장됩니다.',
  'settings.offset.wizard_apply': '{offset} 적용',
  'settings.offset.wizard_retry': '다시 측정',
  'settings.offset.wizard_failed': '유효한 탭이 {count}번뿐이라 결과를 내려면 최소 {min}번이 필요합니다.',
  'settings.offset.wizard_failed_note': '처음 {warmup}박은 집계되지 않습니다. 박자마다 탭하면 되고, 정확히 맞추려 서두를 필요는 없습니다.',
} satisfies TranslationTable

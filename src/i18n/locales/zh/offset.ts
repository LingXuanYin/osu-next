import type { TranslationTable } from '../../core.ts'

export default {
  'settings.offset.hint_none': '玩几张图，就能得到建议偏移！',
  'settings.offset.hint_correct_one': '根据最近 {count} 局，你的偏移设置是正确的！',
  'settings.offset.hint_correct_many': '根据最近 {count} 局，你的偏移设置是正确的！',
  'settings.offset.hint_suggest_one': '根据最近 {count} 局，建议偏移为 {offset}。',
  'settings.offset.hint_suggest_many': '根据最近 {count} 局，建议偏移为 {offset}。',
  'settings.offset.explain_earlier': '{offset}（物件提前出现）',
  'settings.offset.explain_later': '{offset}（物件延后出现）',

  'settings.offset.wizard_title': '偏移向导',
  'settings.offset.wizard_lead': '跟着节拍器敲击，测出你的设备延迟，得到一个建议偏移。',
  'settings.offset.wizard_step_1': '戴上平时玩游戏用的耳机或扬声器。',
  'settings.offset.wizard_step_2': '点「开始」，先听 {count} 拍预热。',
  'settings.offset.wizard_step_3': '随后跟着每一拍按任意键（或点击圆圈），共记录 {count} 次。',
  'settings.offset.wizard_note': '按当前偏移 {offset} 测量，结果要你确认之后才会写进设置。',
  'settings.offset.wizard_start': '开始',

  'settings.offset.wizard_warming_up': '先听拍子，跟上之后随时开始敲',
  'settings.offset.wizard_tapping': '跟着每一拍敲击',
  'settings.offset.wizard_pad_label': '敲击区：跟着节拍点击或按任意键',
  'settings.offset.wizard_progress': '已记录 {count} / {target} 次',
  'settings.offset.wizard_last_tap': '最近一次 {value}',
  'settings.offset.wizard_last_tap_ignored': '最近一次 {value}（不计入）',
  'settings.offset.wizard_blocked_while_playing': '偏移向导要在暂停时使用：先暂停这一局，再从这里打开。',
  'settings.offset.wizard_cancel': '取消',

  'settings.offset.bias_none': '几乎没有偏差',
  'settings.offset.bias_late': '平均偏晚 {ms} ms',
  'settings.offset.bias_early': '平均偏早 {ms} ms',
  'settings.offset.wizard_result': '测完了。{bias}（中位数，{count} 次有效敲击）。',
  'settings.offset.wizard_suggestion': '当前偏移 {current} → 建议偏移 {suggested}。点「应用」才会写进设置。',
  'settings.offset.wizard_apply': '应用 {offset}',
  'settings.offset.wizard_retry': '重新测试',
  'settings.offset.wizard_failed': '有效敲击只有 {count} 次，至少要 {min} 次才能给出结果。',
  'settings.offset.wizard_failed_note': '前 {warmup} 拍不计；跟着每一拍敲，不用急着对准。',
} satisfies TranslationTable

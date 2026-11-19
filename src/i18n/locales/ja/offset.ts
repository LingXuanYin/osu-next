import type { TranslationTable } from '../../core.ts'

export default {
  'settings.offset.hint_none': 'いくつか譜面をプレイすると、推奨オフセットが表示されます！',
  'settings.offset.hint_correct_one': '直近 {count} 回のプレイから見て、オフセットは正しく設定されています！',
  'settings.offset.hint_correct_many': '直近 {count} 回のプレイから見て、オフセットは正しく設定されています！',
  'settings.offset.hint_suggest_one': '直近 {count} 回のプレイから、推奨オフセットは {offset} です。',
  'settings.offset.hint_suggest_many': '直近 {count} 回のプレイから、推奨オフセットは {offset} です。',
  'settings.offset.explain_earlier': '{offset}（オブジェクトが早く出現）',
  'settings.offset.explain_later': '{offset}（オブジェクトが遅く出現）',

  'settings.offset.wizard_title': 'オフセットウィザード',
  'settings.offset.wizard_lead': 'メトロノームに合わせてタップし、お使いのデバイスの遅延を測定して推奨オフセットを求めます。',
  'settings.offset.wizard_step_1': '普段プレイに使っているヘッドホンまたはスピーカーを用意してください。',
  'settings.offset.wizard_step_2': '「開始」を押すと、まず {count} 拍のウォームアップが流れます。',
  'settings.offset.wizard_step_3': 'その後は拍に合わせて任意のキーを押す（または円をクリックする）操作を、合計 {count} 回記録します。',
  'settings.offset.wizard_note': '現在のオフセット {offset} で測定します。結果は確認するまで設定に書き込まれません。',
  'settings.offset.wizard_blocked_while_playing': 'オフセットウィザードはゲームを一時停止しているときに使えます。先にマップを一時停止してから、ここで開いてください。',
  'settings.offset.wizard_start': '開始',

  'settings.offset.wizard_warming_up': 'まず拍を聴いて、慣れたらいつでもタップを始めてください',
  'settings.offset.wizard_tapping': '拍に合わせてタップ',
  'settings.offset.wizard_pad_label': 'タップエリア：拍に合わせてクリックするか任意のキーを押してください',
  'settings.offset.wizard_progress': '記録済み {count} / {target} 回',
  'settings.offset.wizard_last_tap': '直近のタップ {value}',
  'settings.offset.wizard_last_tap_ignored': '直近のタップ {value}（カウント外）',
  'settings.offset.wizard_cancel': 'キャンセル',

  'settings.offset.bias_none': 'ほとんどずれていません',
  'settings.offset.bias_late': '平均 {ms} ms 遅れています',
  'settings.offset.bias_early': '平均 {ms} ms 早いです',
  'settings.offset.wizard_result': '測定が終わりました。{bias}（{count} 回の有効タップの中央値）。',
  'settings.offset.wizard_suggestion': '現在のオフセット {current} → 推奨オフセット {suggested}。「適用」を押すまで設定には書き込まれません。',
  'settings.offset.wizard_apply': '{offset} を適用',
  'settings.offset.wizard_retry': 'もう一度測定',
  'settings.offset.wizard_failed': '有効なタップは {count} 回のみで、結果を出すには最低 {min} 回必要です。',
  'settings.offset.wizard_failed_note': '最初の {warmup} 拍はカウントされません。拍に合わせてタップすれば十分で、無理に合わせようとしなくて構いません。',
} satisfies TranslationTable

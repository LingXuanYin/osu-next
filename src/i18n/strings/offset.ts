// 33 段 C：音频偏移的提示文字（`src/settings/offset/offsetControlView.ts`，官方 `AudioOffsetAdjustControl.cs` 的 `updateHintText`、`BeatmapOffsetControl.GetOffsetExplanatoryText`）与偏移向导（`src/settings/OffsetWizard.svelte`）的文案。
// 英文原文：提示文字照官方 `AudioSettingsStrings.cs` / `BeatmapOffsetControlStrings.cs`（含官方的单复数两种写法）；向导官方没有（只有一个没接上的 `AudioSettingsStrings.OffsetWizard`「Offset wizard」），自写。`zh` 是迁移前界面上的中文，ja / ko 自译。
// 含数字的行（已记录次数、最近一次的读数）里的数字是定宽文本组件，所以占位符在组件里取到后按占位符位置切开：`{count}` 这一类参数传一个哨兵，`.split` 之后前后各一段（见 `OffsetWizard.svelte`）。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/offset.ts'
import ko from '../locales/ko/offset.ts'
import zh from '../locales/zh/offset.ts'

export const OffsetStrings = {
  // ---- 偏移控件的提示（`updateHintText`：没有历史 / 偏移正确 / 建议偏移）与滑条的解释文字 ----
  hintNone: msg('settings.offset.hint_none', 'Play a few beatmaps to receive a suggested offset!'),
  hintCorrectOne: msg('settings.offset.hint_correct_one', 'Based on the last {count} play, your offset is set correctly!'),
  hintCorrectMany: msg('settings.offset.hint_correct_many', 'Based on the last {count} plays, your offset is set correctly!'),
  hintSuggestOne: msg('settings.offset.hint_suggest_one', 'Based on the last {count} play, the suggested offset is {offset}.'),
  hintSuggestMany: msg('settings.offset.hint_suggest_many', 'Based on the last {count} plays, the suggested offset is {offset}.'),
  explainEarlier: msg('settings.offset.explain_earlier', '{offset} (hit objects appear earlier)'),
  explainLater: msg('settings.offset.explain_later', '{offset} (hit objects appear later)'),

  // ---- 偏移向导：介绍页 ----
  wizardTitle: msg('settings.offset.wizard_title', 'Offset wizard'),
  wizardLead: msg('settings.offset.wizard_lead', 'Tap along with the metronome to measure your device latency and get a suggested offset.'),
  wizardStep1: msg('settings.offset.wizard_step_1', 'Put on the headphones or speakers you normally play with.'),
  wizardStep2: msg('settings.offset.wizard_step_2', 'Press "Start" and listen to {count} warm-up beats first.'),
  wizardStep3: msg('settings.offset.wizard_step_3', 'Then press any key (or click the circle) on every beat, {count} taps in total.'),
  wizardNote: msg('settings.offset.wizard_note', 'Measured with the current offset {offset}; the result is written to your settings only after you confirm.'),
  wizardBlockedWhilePlaying: msg('settings.offset.wizard_blocked_while_playing', 'The offset wizard needs the game paused. Pause the map first, then open it from here.'),
  wizardStart: msg('settings.offset.wizard_start', 'Start'),

  // ---- 偏移向导：敲击页 ----
  wizardWarmingUp: msg('settings.offset.wizard_warming_up', 'Listen to the beat, then start tapping whenever you are ready'),
  wizardTapping: msg('settings.offset.wizard_tapping', 'Tap along with every beat'),
  wizardPadLabel: msg('settings.offset.wizard_pad_label', 'Tap area: click or press any key on every beat'),
  // #159：触屏设备上的说法（没有键盘，只点圆圈）。
  wizardStep3Touch: msg('settings.offset.wizard_step_3_touch', 'Then tap the circle on every beat, {count} taps in total.'),
  wizardPadLabelTouch: msg('settings.offset.wizard_pad_label_touch', 'Tap area: tap on every beat'),
  wizardProgress: msg('settings.offset.wizard_progress', 'Recorded {count} / {target} taps'),
  wizardLastTap: msg('settings.offset.wizard_last_tap', 'Last tap {value}'),
  wizardLastTapIgnored: msg('settings.offset.wizard_last_tap_ignored', 'Last tap {value} (not counted)'),
  wizardCancel: msg('settings.offset.wizard_cancel', 'Cancel'),

  // ---- 偏移向导：结果页与失败页 ----
  biasNone: msg('settings.offset.bias_none', 'almost no deviation'),
  biasLate: msg('settings.offset.bias_late', 'on average {ms} ms late'),
  biasEarly: msg('settings.offset.bias_early', 'on average {ms} ms early'),
  wizardResult: msg('settings.offset.wizard_result', 'Done: {bias} (median of {count} valid taps).'),
  wizardSuggestion: msg('settings.offset.wizard_suggestion', 'Current offset {current} → suggested offset {suggested}. It is written to your settings only when you click "Apply".'),
  wizardApply: msg('settings.offset.wizard_apply', 'Apply {offset}'),
  wizardRetry: msg('settings.offset.wizard_retry', 'Test again'),
  wizardFailed: msg('settings.offset.wizard_failed', 'Only {count} valid taps; at least {min} are needed to give a result.'),
  wizardFailedNote: msg('settings.offset.wizard_failed_note', 'The first {warmup} beats do not count; tap along with every beat, there is no need to rush to line up.'),
}

registerTranslations({ zh, ja, ko })

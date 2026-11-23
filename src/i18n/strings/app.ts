// 33 段 A：`App.svelte`（屏幕编排）发出的、可能到达界面的错误通知文案。英文原文自写（官方没有对应元素）。
// 只进通知 / 错误卡的文案在这里；只进 console 的诊断文字（`console.warn`）改成英文，不进文案表。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/app.ts'
import ko from '../locales/ko/app.ts'
import zh from '../locales/zh/app.ts'

export const AppStrings = {
  noRunToSave: msg('app.errors.no_run_to_save', 'There is no run to save'),
  replaySourceMissing: msg('app.errors.replay_source_missing', 'The original data of this beatmap could not be found, so the replay cannot be watched'),
  replayDifficultyMissing: msg('app.errors.replay_difficulty_missing', 'This difficulty is no longer in the beatmap library, so the replay cannot be watched'),
  watchReplayFailed: msg('app.errors.watch_replay_failed', 'Failed to watch the replay: {reason}'),
  beatmapLoadFailed: msg('app.errors.beatmap_load_failed', 'Failed to load the beatmap: {reason}'),
  retrySourceMissing: msg('app.errors.retry_source_missing', 'The original data of this beatmap could not be found, so it cannot be retried'),
  retryDifficultyMissing: msg('app.errors.retry_difficulty_missing', 'This difficulty is no longer in the beatmap library, so it cannot be retried'),
  retryFailed: msg('app.errors.retry_failed', 'Retry failed: {reason}'),
  noReplayToWatchAgain: msg('app.errors.no_replay_to_watch_again', 'This run has no replay to watch again'),
  // 335：分包加载失败后的刷新提示（确认框）。
  staleBundleTitle: msg('app.stale_bundle.title', 'The game has been updated'),
  staleBundleMessage: msg('app.stale_bundle.message', 'Refresh the page to continue.'),
  staleBundleRefresh: msg('app.stale_bundle.refresh', 'Refresh'),
  staleBundleLater: msg('app.stale_bundle.later', 'Later'),
  staleBundleImporting: msg('app.stale_bundle.importing', 'An import is still in progress. Refreshing will interrupt it.'),
}

registerTranslations({ zh, ja, ko })

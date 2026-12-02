// 41：首次运行向导（`src/shell/FirstRunSetup.svelte`）的文案。
// 英文原文：官方 `osu.Game/Localisation/FirstRunSetupOverlayStrings.cs`、`FirstRunSetupBeatmapScreenStrings.cs` 有同名元素的照抄（MIT；出处写在条目上，品牌名 `osu!` 换成 `su!webo`），
// 官方没有或事实不同的（第二步改成本地导入）自写。`zh` / `ja` / `ko` 一律自译，官方译文在 osu-resources 的 resx 里，永不可抄。
// 单复数：见 `strings/scores.ts` 头注释（`…One` / `…Many` 两条 key）。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/firstRun.ts'
import ko from '../locales/ko/firstRun.ts'
import zh from '../locales/zh/firstRun.ts'

export const FirstRunStrings = {
  // ---- 浮层头与底栏（`FirstRunSetupOverlayStrings.FirstRunSetupTitle` / `FirstRunSetupDescription` / `GetStarted`、`CommonStrings.Finish`）----
  title: msg('firstRun.header.title', 'First-run setup'),
  description: msg('firstRun.header.description', 'Set up su!webo to suit you'),
  /** 头部关闭钮的读屏名（官方是只有图标的 `IconButton`）。 */
  close: msg('firstRun.header.close', 'Close first-run setup'),
  getStarted: msg('firstRun.footer.get_started', 'Get started'),
  finish: msg('firstRun.footer.finish', 'Finish'),
  /** 中途关掉时发的通知（`FirstRunSetupOverlayStrings.ClickToResumeFirstRunSetupAtAnyPoint`）。 */
  resumeNotification: msg('firstRun.notification.resume', 'Click to resume first-run setup at any point'),

  // ---- 第一步：欢迎 + 语言（`ScreenWelcome`；`FirstRunSetupOverlayStrings.WelcomeTitle` / `WelcomeDescription`，官方描述是两段，这里拆成两条）----
  welcomeTitle: msg('firstRun.welcome.title', 'Welcome'),
  welcomeIntro: msg('firstRun.welcome.intro', 'Welcome to the first-run setup guide!'),
  welcomeBody: msg(
    'firstRun.welcome.body',
    'Before you play there are two things to get out of the way: the language you want to read this in, and your first beatmaps. This guide will help you get the important choices out of the way to ensure a great first experience!',
  ),

  // ---- 第二步：导入引导（`ScreenBeatmaps` 的本地化替身；`FirstRunSetupBeatmapScreenStrings.Header` / `Description` / `CurrentlyLoadedBeatmaps` / `DownloadingInBackground` / `ObtainMoreBeatmaps`）----
  beatmapsTitle: msg('firstRun.beatmaps.title', 'Obtaining Beatmaps'),
  beatmapsDescription: msg(
    'firstRun.beatmaps.description',
    '"Beatmaps" are what we call sets of playable levels. su!webo doesn\'t come with any beatmaps pre-loaded. This step will help you get started on your beatmap collection.',
  ),
  loadedOne: msg('firstRun.beatmaps.loaded_one', 'You currently have {count} beatmap loaded!'),
  loadedMany: msg('firstRun.beatmaps.loaded_many', 'You currently have {count} beatmaps loaded!'),
  importDescription: msg(
    'firstRun.beatmaps.import_description',
    'Beatmaps come as .osz files. Choose the files you have downloaded (picking several at once is fine), or choose a folder that holds your beatmap sets.',
  ),
  importFiles: msg('firstRun.beatmaps.import_files', 'Import beatmap files (.osz)'),
  importFolder: msg('firstRun.beatmaps.import_folder', 'Import a beatmap folder'),
  importingInBackground: msg('firstRun.beatmaps.importing_in_background', 'Beatmaps will be imported in the background. You can continue with setup while this happens!'),
  browseDescription: msg('firstRun.beatmaps.browse_description', 'Or find new beatmaps online: the beatmap listing searches a public mirror and downloads straight into your library.'),
  browseListing: msg('firstRun.beatmaps.browse_listing', 'Browse the beatmap listing'),
  obtainMore: msg('firstRun.beatmaps.obtain_more', 'You can also import more beatmaps at any time by dropping files onto the page, or from “{options}” in the song select footer.'),
}

registerTranslations({ zh, ja, ko })

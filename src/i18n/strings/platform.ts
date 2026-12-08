// #159：移动端底座的文案——模式与设备不合时的提示条（`src/platform/ModeFitBanner.svelte`）与触屏设备专用的设置项（`src/platform/TouchSettings.svelte`）。
// 官方没有对应物（官方客户端不在手机浏览器里），英文原文自写；zh / ja / ko 自译。`{mode}` 是模式的品牌名（osu!、osu!catch 等，不翻译）。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/platform.ts'
import ko from '../locales/ko/platform.ts'
import zh from '../locales/zh/platform.ts'

export const PlatformStrings = {
  // ---- 模式与设备不合的提示条 ----
  modeFitRegion: msg('platform.mode_fit.region', 'Device tip'),
  modeFitRotateLandscape: msg('platform.mode_fit.rotate_landscape', '{mode} plays best in landscape. Rotate your device.'),
  modeFitRotatePortrait: msg('platform.mode_fit.rotate_portrait', '{mode} plays best in portrait. Rotate your device.'),
  modeFitLandscapeOnly: msg('platform.mode_fit.landscape_only', '{mode} only works in landscape. Rotate your device to play.'),
  modeFitPortraitOnly: msg('platform.mode_fit.portrait_only', '{mode} only works in portrait. Rotate your device to play.'),
  modeFitNeedsKeyboard: msg('platform.mode_fit.needs_keyboard', "{mode} doesn't support touch input yet. Connect a keyboard to play."),
  modeFitDismiss: msg('platform.mode_fit.dismiss', 'Dismiss'),
  /** #160: desktop players entering a mode made for portrait touch screens (`desktop: 'framed'` in `modeFit.ts`). Gentle, never blocks play. */
  modeFitDesktopFramed: msg('platform.mode_fit.desktop_framed', '{mode} is made for portrait touch screens. Here it plays in a portrait frame: tap with {keys}.'),

  // ---- 设置：图形 > 渲染里只在触屏设备上出现的两项 ----
  touchPerformance: msg('platform.settings.touch_performance', 'Smooth performance on touch devices'),
  touchPerformanceNote: msg('platform.settings.touch_performance_note', 'Caps the rendering resolution at 2x and skips storyboard videos so gameplay holds 60 fps.'),
  touchPerformanceTerms: msg('platform.settings.terms.touch_performance', 'mobile|touch|performance|fps|quality|resolution|video|battery'),
  fullscreen: msg('platform.settings.fullscreen', 'Fullscreen'),
  fullscreenEnter: msg('platform.settings.fullscreen_enter', 'Enter fullscreen'),
  fullscreenExit: msg('platform.settings.fullscreen_exit', 'Exit fullscreen'),
  fullscreenDenied: msg('platform.settings.fullscreen_denied', "This browser didn't allow fullscreen."),
  fullscreenTerms: msg('platform.settings.terms.fullscreen', 'fullscreen|screen|display'),
}

registerTranslations({ zh, ja, ko })

// 33 段 D：玩法层与引擎层里会到达界面的文案——mania 流速滑块的标签（`scrollSpeed.ts`）、
// 内置皮肤与「随机皮肤」的显示名（`skin/skinLibrary.ts`）、游玩画面没有 WebGL 时的错误（`engine/PixiApp.ts`，经游玩屏的错误条显示）。
// 英文原文：官方有同名界面元素的照官方 `osu.Game/Localisation/*Strings.cs`（出处写在条目上），没有的自写；`zh` 逐字等于迁移前界面上的中文。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/modes.ts'
import ko from '../locales/ko/modes.ts'
import zh from '../locales/zh/modes.ts'

export const ModesStrings = {
  /** 官方 `RulesetSettingsStrings.ScrollSpeedTooltip`：`{0}ms (speed {1:N1})`（`ManiaSettingsSubsection.cs:44`）。 */
  scrollSpeedLabel: msg('modes.mania.scroll_speed_label', '{ms}ms (speed {speed})'),

  /** 内置皮肤的显示名（官方 Argon 皮肤名是 `osu! "argon" (2022)`，`ArgonSkin.cs:29`；本仓内置的是自绘的默认外观）。 */
  skinBuiltinName: msg('modes.skin.builtin_name', 'Built-in default'),
  /** 「随机」占位的显示名（官方 `GlobalActionKeyBindingStrings` 的 `Random skin`；`SkinManager.cs:73` 的字面是 `<Random Skin>`）。 */
  skinRandomName: msg('modes.skin.random_name', 'Random skin'),

  webglUnavailable: msg(
    'modes.engine.webgl_unavailable',
    'Gameplay needs a WebGL renderer, but Pixi came up with renderer type {actual} after initialising (RendererType: WEBGL={webgl}, WEBGPU={webgpu}, CANVAS={canvas})',
  ),
}

registerTranslations({ zh, ja, ko })

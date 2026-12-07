// 33 段 D：主菜单（`src/screens/menu/`）的文案——按钮、logo 的读屏名、主菜单提示。
// 英文原文：照官方 `osu.Game/Localisation/ButtonSystemStrings.cs` / `MenuTipStrings.cs`（出处写在条目上）；`zh` / `ja` / `ko` 是自写译文。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/menu.ts'
import ko from '../locales/ko/menu.ts'
import zh from '../locales/zh/menu.ts'

export const MenuStrings = {
  // ---- 按钮（官方 `ButtonSystemStrings.Settings` / `Play`，官方是小写的样式）----
  settings: msg('menu.button.settings', 'Settings'),
  play: msg('menu.button.play', 'Play'),
  // #87：Play 子菜单（官方 `ButtonSystemStrings.Solo` / `Back`，`ButtonSystemStrings.cs:15`、`:50`；Roam 是本仓新增，官方没有）。
  solo: msg('menu.button.solo', 'Solo'),
  roam: msg('menu.button.roam', 'Roam'),
  back: msg('menu.button.back', 'Back'),
  // #192 U2：竖屏主菜单的「找谱」入口（打开谱面列表浮层）与四个主入口那一列的读屏名。官方没有竖屏主菜单，本仓新增。
  browse: msg('menu.button.browse', 'Browse beatmaps'),
  portraitActionsLabel: msg('menu.portrait.actions_label', 'Main menu'),
  logoLabel: msg('menu.logo_label', 'osu!next logo, click to expand or collapse the menu'),

  // ---- 主菜单提示的标题（官方 `MenuTipStrings.MenuTipTitle`：`a tip for you:`，冒号在标题里；本仓标题半粗、冒号不粗，所以拆成标题与分隔两条）----
  tipTitle: msg('menu.tip.title', 'A tip for you'),
  /** 标题与提示正文之间的分隔（含冒号）：中文是全角冒号、后面不留空格，英文与韩文是半角冒号加一个空格。 */
  tipSeparator: msg('menu.tip.separator', ': '),

  // ---- 提示池：英文逐字等于官方 `MenuTipStrings.cs`（行号是该文件的行；case 号是官方 `MenuTipDisplay.getRandomTip()` 的）。带按键的句子里 `{0}` 等改成具名占位。
  //      只放本仓有对应功能的条目；没有对应功能的 case（4 5 6 8 9 10 12 13 14 15 19 20 29）不放，理由见 `screens/menu/tips.ts` 头注释。 ----
  /** case 0：官方 `ToggleToolbarShortcut`（`MenuTipStrings.cs:15`） */
  tipToolbar: msg('menu.tip.toolbar', 'Press {chord} anywhere in the game to toggle the toolbar!'),
  /** case 1：官方 `GameSettingsShortcut`（`:20`） */
  tipSettings: msg('menu.tip.settings', 'Press {chord} anywhere in the game to access settings!'),
  /** case 2：官方 `DynamicSettings`（`:25`） */
  tipDynamicSettings: msg('menu.tip.dynamic_settings', 'All settings are dynamic and take effect in real-time. Try changing the skin while watching autoplay!'),
  /** case 3：官方 `NewFeaturesAreComingOnline`（`:30`） */
  tipNewFeatures: msg('menu.tip.new_features', 'New features are coming online every update. Make sure to stay up-to-date!'),
  /** case 7：官方 `ReplaySeeking`（`:50`） */
  tipReplaySeeking: msg(
    'menu.tip.replay_seeking',
    'Seeking in replays is available by dragging on the progress bar at the bottom of the screen or by using the left and right arrow keys!',
  ),
  /** case 11：官方 `BeatmapRightClick`（`:65`） */
  tipBeatmapRightClick: msg('menu.tip.beatmap_right_click', 'Get more details, hide or delete a beatmap by right-clicking on its panel at song select!'),
  /** case 16：官方 `ReplayPausing`（`:80`） */
  tipReplayPausing: msg('menu.tip.replay_pausing', 'You can pause during a replay by pressing {chord}!'),
  /** case 17：官方 `ConfigurableHotkeys`（`:85`） */
  tipConfigurableHotkeys: msg(
    'menu.tip.configurable_hotkeys',
    'Most of the hotkeys in the game are configurable and can be changed to anything you want. Check the bindings panel under input settings!',
  ),
  /** case 18：官方 `PeekHUDWhenHidden`（`:145`） */
  tipPeekHud: msg('menu.tip.peek_hud', 'When your gameplay HUD is hidden, you can press and hold {chord} to view it temporarily!'),
  /** case 21：官方 `ModPresets`（`:95`） */
  tipModPresets: msg('menu.tip.mod_presets', 'You can create mod presets to make toggling your favourite mod combinations easier!'),
  /** case 22：官方 `ModCustomisationSettings`（`:100`） */
  tipModCustomisation: msg(
    'menu.tip.mod_customisation',
    'Many mods have customisation settings that drastically change how they function. Click the Customise button in mod select to view settings!',
  ),
  /** case 23：官方 `SkinChangeShortcuts`（`:105`），三个键依次是随机、上一个、下一个皮肤 */
  tipSkinShortcuts: msg(
    'menu.tip.skin_shortcuts',
    'Press {random} to switch to a random skin! You can also use {previous} and {next} to cycle through skins.',
  ),
  /** case 24：官方 `ToggleReplaySettingsShortcut`（`:110`） */
  tipReplaySettings: msg('menu.tip.replay_settings', 'While watching a replay, press {chord} to toggle replay settings!'),
  /** case 25：官方 `CopyModsFromScore`（`:115`） */
  tipCopyMods: msg('menu.tip.copy_mods', 'You can easily copy the mods from scores on a leaderboard by right-clicking on them!'),
  /** case 26：官方 `AutoplayBeatmapShortcut`（`:120`） */
  tipAutoplayShortcut: msg('menu.tip.autoplay_shortcut', 'Ctrl-Enter at song select will start a beatmap in autoplay mode!'),
  /** case 27：官方 `LazerIsNotAWord`（`:125`） */
  tipLazer: msg('menu.tip.lazer', '"Lazer" is not an English word. The correct spelling for the bright light is "laser".'),
  /** case 28：官方 `RightMouseAbsoluteScroll`（`:155`） */
  tipAbsoluteScroll: msg('menu.tip.absolute_scroll', 'Try holding your right mouse button near the beatmap carousel to quickly scroll to an absolute position!'),

  // ---- 348 / #153：主菜单常驻的归属块（`MenuUnofficialNotice.svelte`）。项目名是插值 `{name}`，渲染时传 `APP_NAME`（`settings/buildInfo.ts`）。
  // 英文免责句逐字取自 `LICENSE` 第 2 节归属块的 Disclaimer；`zh` / `ja` / `ko` 是同义译文。四条地址不是文案，不进翻译表（`settings/projectLinks.ts`）。
  disclaimer: msg(
    'menu.notice.disclaimer',
    '{name} is an independent, unofficial project and is not affiliated with or endorsed by ppy Pty Ltd. "osu!" is a trademark of ppy Pty Ltd.',
  ),
  /** 四条链接的列表名（读屏用）。 */
  linksLabel: msg('menu.notice.links_label', 'Project links'),
  // #153：不在官方域名上时，归属块上方的第三方部署提示（导流到官网，地址是可见的原文）。
  thirdPartyTitle: msg('menu.notice.third_party_title', 'Third-party deployment'),
  thirdPartyBody: msg('menu.notice.third_party_body', 'This copy of {name} is hosted by someone else, not by the {name} project.'),
  thirdPartyOfficial: msg('menu.notice.third_party_official', 'Official site:'),
}

registerTranslations({ zh, ja, ko })

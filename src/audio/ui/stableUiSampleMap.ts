// #198「对齐 stable」：本仓的界面音效事件 → 旧版（stable）皮肤里的音效文件名。
//
// 只在 `stableLegacyActive` 为真（导入的 `.osk` + 设置为 stable）时查；皮肤里有这个文件就播皮肤的，没有就照常播本仓的合成音（`uiSounds.ts`）。
// 官方 lazer 不从旧皮肤读这些界面音效（所有者裁定的「档 3」）。下面的名字是 stable 皮肤包里的文件名（玩家自备的 `.osk` 里的文件），
// 不是 `osu-resources` 的资源名；用途按 osu! wiki「Skinning/Sounds」页的说明对应到本仓的出声点：
//   - 悬停在可选的框、按钮上：`click-short`；点下去确认：`click-short-confirm`。悬停在选歌转盘的谱面上：`menuclick`。
//   - 返回钮：悬停 `back-button-hover`、点击 `back-button-click`；回到上一屏：`menuback`。
//   - 勾选框、mod 开关：`check-on` / `check-off`。
//   - 换屏的确认（选歌页开始游玩、主菜单点 logo 展开）：`menuhit`。
//   - 选歌：展开一组谱面、打开下拉框：`select-expand`；选难度：`select-difficulty`。
//   - 游玩里暂停 / 失败菜单的按钮各有一对：继续 `pause-continue-*`、重来 `pause-retry-*`、退出 `pause-back-*`（悬停 `-hover`、点击 `-click`）。
//   - 主菜单按钮各有一对：`menu-play-*`、`menu-freeplay-*`（Solo）、`menu-multiplayer-*`（本仓 Roam 占它的位置）、`menu-options-*`、`menu-back-*`、`menu-direct-*`（找谱）。
//   - 悬停主菜单 logo 时的心跳：`heartbeat`。拖滑条：`sliderbar`。打字：`key-press-1..4`、`key-delete`、`key-confirm`、`key-movement`。
//   - 关掉一条通知：`click-close`（wiki：关掉聊天标签页；本仓没有聊天，通知卡的关闭是最近的同类动作）。
// 不在表里的事件（浮层弹出收起、通知、结算页、OSD 等）stable 没有对应的皮肤文件，照常用本仓的合成音。

import type { UiSampleId } from './uiSamples.ts'

/** 按样本 id 对应（与触发来源无关）。 */
const BY_SAMPLE: Partial<Record<UiSampleId, string>> = {
  'hover:default': 'click-short',
  'hover:button': 'click-short',
  'hover:sidebar': 'click-short',
  'hover:tab': 'click-short',
  'hover:dialogOk': 'click-short',
  'hover:dialogCancel': 'click-short',
  'hover:menuOpen': 'click-short',
  'select:default': 'click-short-confirm',
  'select:button': 'click-short-confirm',
  'select:sidebar': 'click-short-confirm',
  'select:tab': 'click-short-confirm',
  'select:dialogOk': 'click-short-confirm',
  'select:dialogCancel': 'click-short-confirm',
  'select:menuOpen': 'click-short-confirm',
  checkOn: 'check-on',
  checkOff: 'check-off',
  screenBack: 'menuback',
  confirmSelection: 'menuhit',
  menuLogoSelect: 'menuhit',
  carouselExpand: 'select-expand',
  carouselGroup: 'select-expand',
  dropdownOpen: 'select-expand',
  carouselDifficulty: 'select-difficulty',
  menuLogoHeartbeat: 'heartbeat',
  menuLogoDownbeat: 'heartbeat',
  notchTick: 'sliderbar',
  notificationCancel: 'click-close',
  keyPress1: 'key-press-1',
  keyPress2: 'key-press-2',
  keyPress3: 'key-press-3',
  keyPress4: 'key-press-4',
  keyDelete: 'key-delete',
  keyConfirm: 'key-confirm',
  keyMove: 'key-movement',
  menuButtonPlay: 'menu-play-click',
  menuButtonDefault: 'menu-freeplay-click',
  menuBackToTop: 'menu-back-click',
}

/** 主菜单按钮（桌面 `menu-button-<种类>`、悬停 `menu-button-hover:<种类>`、竖屏 `menu-portrait-<种类>`）的种类 → stable 文件名的中段。 */
const MENU_BUTTON_STEM: Readonly<Record<string, string>> = {
  play: 'menu-play',
  solo: 'menu-freeplay',
  roam: 'menu-multiplayer',
  settings: 'menu-options',
  back: 'menu-back',
  browse: 'menu-direct',
}

/** 暂停 / 失败菜单按钮（`GameplayMenu.svelte` 的来源 `gameplay-menu:<id>`，id 见 `gameplayMenu.ts`）→ stable 文件名的中段。失败菜单与暂停菜单同一套。 */
const GAMEPLAY_MENU_STEM: Readonly<Record<string, string>> = {
  continue: 'pause-continue',
  retry: 'pause-retry',
  quit: 'pause-back',
}

const GAMEPLAY_MENU_TAG = /^gameplay-menu:([a-z]+)$/
const MENU_BUTTON_CLICK_TAG = /^menu-(?:button|portrait)-([a-z]+)$/
const MENU_BUTTON_HOVER_TAG = /^menu-button-hover:([a-z]+)$/

/**
 * 一次界面音效该找皮肤里的哪个文件；没有对应的返回 `null`（照常播合成音）。
 * 先按触发来源（`tag`）认主菜单按钮与返回钮（它们的样本与别的控件共用，只有来源分得开），再按样本 id。
 */
export function stableSampleNameFor(sample: UiSampleId, tag: string): string | null {
  const hover = MENU_BUTTON_HOVER_TAG.exec(tag)
  if (hover !== null) {
    const stem = MENU_BUTTON_STEM[hover[1]!]
    return stem === undefined ? null : `${stem}-hover`
  }
  const gameplayMenu = GAMEPLAY_MENU_TAG.exec(tag)
  if (gameplayMenu !== null) {
    const stem = GAMEPLAY_MENU_STEM[gameplayMenu[1]!]
    if (stem !== undefined) {
      if (sample.startsWith('hover:')) return `${stem}-hover`
      if (sample.startsWith('select:')) return `${stem}-click`
    }
  }
  const click = MENU_BUTTON_CLICK_TAG.exec(tag)
  if (click !== null) {
    const stem = MENU_BUTTON_STEM[click[1]!]
    return stem === undefined ? null : `${stem}-click`
  }
  // 选歌转盘里悬停谱面（集合、难度、单张）：`menuclick`（wiki：悬停在难度上；`click-short` 一条写明不含谱面）。分组标题按普通的框算。
  if (sample.startsWith('hover:') && tag.startsWith('carousel-panel:') && tag !== 'carousel-panel:group') return 'menuclick'
  if (tag.startsWith('screen-back:')) {
    if (sample.startsWith('hover:')) return 'back-button-hover'
    if (sample.startsWith('select:')) return 'back-button-click'
  }
  return BY_SAMPLE[sample] ?? null
}

/** 表里出现过的全部 stable 文件名（换皮肤时按它预解码）。 */
export const STABLE_UI_SAMPLE_NAMES: readonly string[] = [
  ...new Set([
    ...Object.values(BY_SAMPLE),
    ...Object.values(MENU_BUTTON_STEM).flatMap((stem) => [`${stem}-hover`, `${stem}-click`]),
    ...Object.values(GAMEPLAY_MENU_STEM).flatMap((stem) => [`${stem}-hover`, `${stem}-click`]),
    'back-button-hover',
    'back-button-click',
    'menuclick',
  ]),
]

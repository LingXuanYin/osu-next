// 44 段 A：主菜单的声音规则（纯函数）。出处与普查补行见 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/rules.md`。
//
// 主菜单按钮不经通用的悬停与点击音，自己载入样本（官方 `MainMenuButton.cs:248-249`）：悬停时播（`:228`，只在按钮展开时，`:220`），触发时播（`:286-287`），
// 都是直接 `Play()`，没有音高随机、没有节流。本仓的按钮悬停门槛（展开且宽度够）与官方 `OnHover` 的前置条件一致，悬停音挂在 `MainMenuButton.svelte` 的 `startHover`。
//
// 同屏的几处普查补行（官方 `ButtonSystem` / `OsuLogo` / `MainMenu`）也在这里：logo 点击、收起时的 swoosh 与「回到 logo」、主菜单重现音。

import type { UiSampleId } from '../../audio/ui/uiSamples.ts'
import type { MenuButtonKind, MenuStage } from './mainMenuState.ts'

/** 悬停样本：官方 `Menu/button-hover`（`MainMenuButton.cs:248`）的对应。 */
export const MENU_BUTTON_HOVER_SAMPLE: UiSampleId = 'menuButtonHover'

/**
 * 触发样本（`MainMenuButton.cs:249`）：构造时 `sampleName` 非空用它，空串用通用的按钮点击样本（`UI/button-select`，即 button 样本集的点击音）。
 * 设置按钮传空串（`ButtonSystem.cs:112`），开始游玩（官方顶层的 Play 按钮）有专属样本（`ButtonSystem.cs:178`）。
 */
export function menuButtonTriggerSample(kind: MenuButtonKind): UiSampleId {
  switch (kind) {
    case 'play':
      return 'menuButtonPlay'
    // #87：Play 子菜单。Solo 官方是 `button-default-select`（`ButtonSystem.cs:152`），Roam 占 Multi 的位置、照它（`:153`）；返回是 `back-to-top`（`:116`）。
    case 'solo':
    case 'roam':
      return 'menuButtonDefault'
    case 'back':
      return 'menuBackToTop'
    case 'settings':
      return 'select:button'
  }
}

/**
 * logo 的点击音（`OsuLogo.OnClick`，`OsuLogo.cs:400-411`）：`Action` 返回真才响。`ButtonSystem.onOsuLogo`（`ButtonSystem.cs:390-417`）只有 Initial 返回真
 * （展开）；TopLevel 返回假（转去触发第一个按钮，由那个按钮自己响）。
 */
export function logoSelectSample(stageBeforeClick: MenuStage): UiSampleId | null {
  return stageBeforeClick === 'initial' ? 'menuLogoSelect' : null
}

export interface StageChange {
  readonly from: MenuStage
  readonly to: MenuStage
  /** 是用户按了返回（官方 `GlobalAction.Back`，`ButtonSystem.goBack`），不是闲置收起或程序收起。 */
  readonly byUserBack: boolean
}

/**
 * 状态切换时的声音：TopLevel → Initial 时 logo 滑回中央，响 swoosh（`ButtonSystem.updateLogoState`，`:477-478`，任何原因）；
 * 用户按返回时另响「回到 logo」（`goBack`，`:361-367`，注释写明「只在响应用户操作时播，不在闲置时播」）。
 */
export function stageChangeSamples(change: StageChange): UiSampleId[] {
  // #87：play 态闲置直接回 Initial 时 logo 同样滑回中央（swoosh 只看「回到 Initial」）；play 态按返回走的是 Back 按钮自己的触发音，到 TopLevel，不经这里。
  if (change.from === 'initial' || change.to !== 'initial') return []
  if (change.from === 'play') return ['menuLogoSwoosh']
  return change.byUserBack ? ['menuLogoSwoosh', 'menuBackToLogo'] : ['menuLogoSwoosh']
}

/**
 * 主菜单重现音：官方 `MainMenu.OnResuming`（`MainMenu.cs:382-388`）在从别的屏回到主菜单时响；第一次进入（Intro 之后）走的是 `OnEntering`，不响。
 * 本仓主菜单每次进入都是重新挂载，所以用一个跨挂载的计数区分第一次与之后。
 */
export class MainMenuEntry {
  #arrived = false

  /** 主菜单到场一次；返回这一次是不是「重现」（第一次为假，之后为真）。 */
  arrive(): boolean {
    const resuming = this.#arrived
    this.#arrived = true
    return resuming
  }
}

/** 全站共用的一份（模块级），`MainMenu.svelte` 挂载时调用。 */
export const mainMenuEntry = new MainMenuEntry()

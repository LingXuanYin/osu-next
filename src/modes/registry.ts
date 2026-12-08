// `ModeRuleset`/`ModeRenderer` 的唯一构造点，镜像 `src/difficulty/registry.ts` 的既有写法：
// `mode → 具体实现`。游玩屏只应该从这里拿实例，不直接 `new`/import 任何模式子类。
//
// 25b 号票：本文件也是**模式专属输入的唯一挂载点**（正文第 6 条）——`attachModeSpecificInput`
// 按 `mode` 分派到 taiko 的 `TaikoPlayfieldRenderer.attachInput()`、catch 的 `attachCatchInput`、
// mania 的 `attachManiaInput`；osu! 只走 `src/engine/InputCapture.ts` 的通用管线，这里返回
// `null`。`Gameplay.svelte` 因此仍然"不 import 任何具体模式"（`ModeRenderer.ts` 头注释的
// 全站不变量）。

import type { Container } from 'pixi.js'
import type { AudioClock } from '../engine/AudioClock.ts'
import { OsuRuleset } from './osu/OsuRuleset.ts'
import { OsuPlayfieldRenderer } from './osu/OsuPlayfieldRenderer.ts'
import { TaikoRuleset } from './taiko/TaikoRuleset.ts'
import { TaikoPlayfieldRenderer } from './taiko/TaikoPlayfieldRenderer.ts'
import { CatchRuleset } from './catch/CatchRuleset.ts'
import { CatchPlayfieldRenderer } from './catch/CatchPlayfieldRenderer.ts'
import { attachCatchInput } from './catch/input.ts'
import { startArgonAtlasBake, type ArgonAtlasBakeDeps } from './catch/argonAtlasBake.ts'
import { ManiaRuleset } from './mania/ManiaRuleset.ts'
import { ManiaPlayfieldRenderer } from './mania/ManiaPlayfieldRenderer.ts'
import { attachManiaInput } from './mania/input.ts'
import type { ModeRuleset } from './types.ts'
import type { ModeRenderer } from '../engine/ModeRenderer.ts'
import type { TaikoSingleTapGate } from '../mods/taikoSingleTapGate.ts'
import type { RendererOptions } from './shared/visibilityWiring.ts'
import { currentSkin } from '../skin/currentSkin.ts'
import type { SkinSource } from '../skin/types.ts'
import { isArcadeMode, type PlayModeId } from './playMode.ts'
import { attachArcadeModeInput, createArcadeRenderer, createArcadeRuleset } from '../arcade/registry.ts'
import type { ArcadeRenderer } from '../arcade/core/types.ts'

export type { RendererOptions } from './shared/visibilityWiring.ts'

/** 唯一构造点：四个模式全部在此注册，不在别处 `new` 具体实现。 */
export function createModeRuleset(mode: PlayModeId): ModeRuleset {
  // #160：街机模式由街机注册表构造，官方分支不动。
  if (isArcadeMode(mode)) return createArcadeRuleset(mode)
  switch (mode) {
    case 'osu':
      return new OsuRuleset()
    case 'taiko':
      return new TaikoRuleset()
    case 'catch':
      return new CatchRuleset()
    case 'mania':
      return new ManiaRuleset()
    default:
      throw new Error(`no ModeRuleset registered for mode "${mode}" yet`)
  }
}

/**
 * 39f 段 C：把皮肤的声明接到刚建好的 ruleset 上（与 `createModeRuleset` 成对，在皮肤层就位之后调用）。目前只有 osu 转盘音的变调开关：
 * 官方 `DrawableSpinner.ApplySkin`（`DrawableSpinner.cs:223-227`）`GetConfig<bool>(SpinnerFrequencyModulate)?.Value ?? true`，没声明就开。
 * 其余模式没有要接的皮肤声明，什么也不做。
 */
export function applySkinToRuleset(mode: PlayModeId, ruleset: ModeRuleset, skin: Pick<SkinSource, 'getConfig'> = currentSkin): void {
  if (mode !== 'osu') return
  ;(ruleset as OsuRuleset).spinnerFrequencyModulate = skin.getConfig<boolean>('SpinnerFrequencyModulate') ?? true
}

/** 渲染器的唯一构造点，与 `createModeRuleset` 成对——两者必须传入相同的 `mode`，游玩屏不需要
 *  也不应该自己判断"这个渲染器认不认识那个 ruleset"。
 *
 *  `playfieldRoot`（36c）：**不是** `app.stage`，是 `GameplayScene.playfieldRoot`——场景树里夹在故事板
 *  （垫层）与故事板 Overlay 层之间的一个空容器（背景 < 故事板 < 玩法根 < Overlay）。各模式渲染器只往里
 *  `addChild` / `addChildAt`（滑条主体 `addChildAt(body, 0)` 的"最底层"因此是玩法根的最底层，不会沉到背景
 *  与故事板之下），不读 `parent`、不变换根；`dispose()` 逐个销毁自己加的子节点，所以渲染器销毁后它是空的。
 *
 *  `options`（22h-2）：渲染器的构造选项，目前只有可见性类 mod 的配置（HD / FL / CO / FI，`VisibilityConfig`）。必填：漏传会让
 *  这四个 mod 静默失效。四个分支原样转发，registry 不解读。 */
export async function createModeRenderer(mode: PlayModeId, playfieldRoot: Container, initialWidth: number, initialHeight: number, options: RendererOptions): Promise<ModeRenderer> {
  if (isArcadeMode(mode)) return createArcadeRenderer(mode, playfieldRoot, initialWidth, initialHeight, options)
  switch (mode) {
    case 'osu':
      return OsuPlayfieldRenderer.create(playfieldRoot, initialWidth, initialHeight, options)
    case 'taiko':
      return TaikoPlayfieldRenderer.create(playfieldRoot, initialWidth, initialHeight, options)
    case 'catch':
      return CatchPlayfieldRenderer.create(playfieldRoot, initialWidth, initialHeight, options)
    case 'mania':
      return ManiaPlayfieldRenderer.create(playfieldRoot, initialWidth, initialHeight, options)
    default:
      throw new Error(`no ModeRenderer registered for mode "${mode}" yet`)
  }
}

/**
 * 184：游玩屏装配一开始就调（早于 Pixi 创建、音轨解码、谱面转换），让模式渲染器把**与谱面、皮肤无关**的重活先动手。
 * 目前只有 catch：Argon 图集烘焙（worker 里跑，一个页面会话一次，`startArgonAtlasBake` 返回缓存的同一个 Promise）。
 * 原先烘焙在 `CatchPlayfieldRenderer.create()` 里才发起，那已经是装配链的最后一段；远端 4090 实测烘焙约 1.8–2.0 s，与前面各段串行，
 * 第一局 catch 的装配 ≈ 4.2 s（热页 2.5 s）。提前发起后两段并行。不等它：渲染器 `create()` 照旧 `await` 同一个 Promise。
 * 203：`App.svelte` 的 `beginPlay` 在点「开始」时就先调一次（比游玩屏挂载早约 0.7–0.9 s），这里的调用拿到的是同一个 Promise；烘焙结果还会落盘，之后的页面会话读盘（`argonAtlasCache.ts`）。
 * 其余模式没有要预热的东西。`bakeDeps` 只给单测注入。
 */
export function warmModeRenderer(mode: PlayModeId, bakeDeps?: ArgonAtlasBakeDeps): void {
  if (mode !== 'catch') return
  // 烘焙整体失败时 `startArgonAtlasBake` 会清掉会话缓存并 reject；这里不接，渲染器 `create()` 里的 `await` 会重试并把错误照常抛给装配链。
  startArgonAtlasBake(bakeDeps).catch(() => undefined)
}

export interface ModeSpecificInputHandle {
  detach(): void
  /** 强制松开当前所有持有中的动作——`Gameplay.svelte` 在真正把 `playState` 转出 `'playing'`
   *  之前调用，见该文件 `dispatch()` 头注释"暂停时必须先松手再关闸"（25b 号票正文第 7 条）。 */
  releaseAll(): void
}

/**
 * 模式专属输入的唯一挂载点（见文件头注释）。`renderer` 必须是与 `ruleset` 同一次
 * `createModeRuleset`/`createModeRenderer` 调用配对构造出的实例——taiko 需要用它转型出
 * `TaikoPlayfieldRenderer` 来调用 `attachInput()`（键盘监听挂在渲染器实例上，要读它的 `inputEnabled` 与 Single Tap 门；
 * 鼓面闪光不在这里，由 ruleset 的输入通知驱动，见 `onRulesetInput`）。osu! 只走 `src/engine/InputCapture.ts` 的通用管线，返回 `null`：
 * `Gameplay.svelte` 对 `null` 应当直接跳过（不需要 detach/releaseAll 任何东西）。
 *
 * 按键计数不经这里（25e）：计数器由 `ModeRuleset.setInputListener` 的通知喂，真实输入、回放、自动游玩同一个入口。
 */
/**
 * 24b 号票：SG（taiko）门的唯一装配点——`Gameplay.svelte` 不 import 任何具体模式（文件头注释
 * 全站不变量），所以由这里做 `renderer as TaikoPlayfieldRenderer` 的转型，与
 * `attachModeSpecificInput` 同一模式。非 taiko 时静默无操作（其余三个模式没有这个门）。
 */
export function setTaikoSingleTapGate(mode: PlayModeId, renderer: ModeRenderer, gate: TaikoSingleTapGate | null): void {
  if (mode !== 'taiko') return
  ;(renderer as TaikoPlayfieldRenderer).setSingleTapGate(gate)
}

export function attachModeSpecificInput(
  mode: PlayModeId,
  target: HTMLElement,
  clock: AudioClock,
  ruleset: ModeRuleset,
  renderer: ModeRenderer,
): ModeSpecificInputHandle | null {
  // #160：`renderer` 是同一局 `createModeRenderer` 造出来的街机渲染器（见上方配对约定）。
  if (isArcadeMode(mode)) return attachArcadeModeInput(mode, target, clock, ruleset, renderer as ArcadeRenderer)
  switch (mode) {
    case 'catch':
      return attachCatchInput(target, clock, ruleset as CatchRuleset)
    case 'mania':
      return attachManiaInput(target, clock, ruleset as ManiaRuleset)
    case 'taiko':
      return (renderer as TaikoPlayfieldRenderer).attachInput(target, clock, ruleset as TaikoRuleset)
    case 'osu':
    default:
      return null
  }
}

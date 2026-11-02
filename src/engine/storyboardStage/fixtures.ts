// 36c 2a：渲染器单测共用的夹具（只被 `*.test.mts` 引用，产品代码不引用）。
// 全部是内存里手搭的最小数据，不读文件、不碰浏览器。

import { BufferImageSource, Texture } from 'pixi.js'
import type { Command, CommandGroup, Storyboard, StoryboardLayer, StoryboardOrigin, StoryboardSprite, Vec2, Colour } from '../../storyboard/types.ts'

export function cmd<T>(startTime: number, endTime: number, startValue: T, endValue: T, easing = 0): Command<T> {
  return { easing, startTime, endTime, startValue, endValue }
}

export function emptyGroup(): CommandGroup {
  return { x: [], y: [], scale: [], vectorScale: [], rotation: [], colour: [], alpha: [], additive: [], flipH: [], flipV: [] }
}

export interface SpriteSpec {
  layer?: string
  kind?: 'sprite' | 'animation'
  origin?: StoryboardOrigin
  path?: string
  at?: Vec2
  commands?: Partial<CommandGroup>
  frameCount?: number
  frameDelayMs?: number
  loopType?: 'LoopForever' | 'LoopOnce'
}

export function makeSprite(spec: SpriteSpec = {}): StoryboardSprite {
  return {
    kind: spec.kind ?? 'sprite',
    layer: spec.layer ?? 'Foreground',
    origin: spec.origin ?? 'Centre',
    path: spec.path ?? 'sb/a.png',
    initialPosition: spec.at ?? { x: 320, y: 240 },
    commands: { ...emptyGroup(), ...(spec.commands ?? {}) },
    loops: [],
    frameCount: spec.frameCount ?? 1,
    frameDelayMs: spec.frameDelayMs ?? 0,
    loopType: spec.loopType ?? 'LoopForever',
  }
}

/** 官方 `Storyboard()` 构造函数里写死的深度（`Storyboard.cs:66-72`）。 */
export const DEFAULT_DEPTHS: Readonly<Record<string, number>> = {
  Video: 4,
  Background: 3,
  Fail: 2,
  Pass: 1,
  Foreground: 0,
  Overlay: -1_000_000,
}

export function makeLayer(name: string, elements: StoryboardSprite[], extra: Partial<Pick<StoryboardLayer, 'depth' | 'visibleWhenPassing' | 'visibleWhenFailing'>> = {}): StoryboardLayer {
  return {
    name,
    depth: extra.depth ?? DEFAULT_DEPTHS[name] ?? 0,
    visibleWhenPassing: extra.visibleWhenPassing ?? name !== 'Fail',
    visibleWhenFailing: extra.visibleWhenFailing ?? name !== 'Pass',
    elements,
  }
}

export function makeStoryboard(layers: StoryboardLayer[], widescreen = false): Storyboard {
  return { layers, useSkinSprites: false, widescreenStoryboard: widescreen, latestEventTime: null, earliestEventTime: null, primaryVideo: null }
}

/** 一个不依赖任何 GPU / DOM 的纹理（RGBA 缓冲）。 */
export function makeTexture(width = 64, height = 32): Texture {
  const source = new BufferImageSource({ resource: new Uint8Array(width * height * 4), width, height, format: 'rgba8unorm' })
  return new Texture({ source })
}

export const WHITE: Colour = { r: 255, g: 255, b: 255 }

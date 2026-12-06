// #159：游玩屏挂不挂触屏层、哪些模式的渲染器要按它改版式（`ModeRenderer.setTouchLayout`）。
// 触屏层只在触屏设备上的真人游玩里挂：回放与自动游玩（`isWatching`）不挂，桌面不挂。
// mania 据此把竖屏单舞台铺满屏宽；taiko 据此挂底部触屏鼓区、纵向时给鼓区留位置。osu! 与 catch 的版式与输入方式无关。

import type { InputProfile } from '../platform/deviceProfile.ts'
import type { PlayModeId } from '../modes/playMode.ts' // #160: arcade modes lay out on their own (false)

export function touchLayerOnFor(input: InputProfile, isWatching: boolean): boolean {
  return input === 'touch' && !isWatching
}

export function touchLayoutFor(mode: PlayModeId, touchLayerOn: boolean): boolean {
  return touchLayerOn && (mode === 'mania' || mode === 'taiko')
}

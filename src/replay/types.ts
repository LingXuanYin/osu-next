// 25 号票：回放的数据形状。**内部专用格式，不与官方 `.osr` 互通**（票面原话："`.osr` 不做互通
// （不导入、不导出），退化为纯内部序列化格式。所以格式只需自洽、可往返。"）——因此这里没有任何字节
// 级 `.osr` 的常量（LZMA 压缩、`osu!` 魔数……），只是一份纯 JSON 结构。
//
// **一帧记的是"动作"，不是物理键**（票面原话）：`action` 原样保存 `ModeRuleset.applyInput()` 的实参
// ——那个类型本来就是各模式自己的语义动作（osu! 是 `{x,y,timeMs,kind}` 光标坐标；taiko 是
// `{type,action,timeMs}`，`action` 是 `centreLeft`/`rimLeft` 这类咚咔语义，不是键盘物理键；
// catch 是 `{action:'moveLeft'|'moveRight'|'dash', pressed, timeMs}`，或接盘的绝对位置 `{action:'position', x, timeMs, glideTo?}`
// （Relax 的鼠标位置与 Autoplay 的官方式位置帧，249；`glideTo` 是下一帧，两帧之间线性插值）；mania 是
// `{column,action:'press'|'release',timeMs}`）。改键（32 号票范围）只改变"哪个物理键映射到哪个
// 动作"这一层，不改变这里存的动作本身，所以旧回放天然不受改键影响——见 `codec.ts` 头注释的
// 结构性证明。
//
// `action` 类型故意留成 `unknown`，与 `ModeRuleset.applyInput(input: unknown)` 的既有契约
// （`src/modes/types.ts`）保持一致：本模块不需要、也不应该 import 任何具体模式的输入事件类型
// （那会破坏"游玩屏/回放系统不认识具体模式"这条 16 号票落地的架构不变量）。

import type { PlayModeId } from '../modes/playMode.ts'
import type { ModSettingsWire } from '../mods/modSettings.ts'

/** 格式 2：加了可选字段 `modSettings`（22i，设置值进回放）。格式 1 没有这个字段，解码时全部取默认。 */
export const REPLAY_FORMAT_VERSION = 2

/** mod 缩写 → 该 mod 的线上设置值（APIMod 的 `settings` 形状，见 `src/mods/modSettings.ts`）。
 *  只有格式 2 携带；缺的缩写、缺的键都取默认。 */
export type ReplayModSettings = Readonly<Record<string, ModSettingsWire>>

export interface ReplayFrame {
  /** 谱面时间（毫秒），与 `action` 内部同名字段（如果有）应当一致——`recorder.ts` 从 `action.timeMs`
   *  派生这个字段，不是独立传入,避免两处不同步。 */
  readonly timeMs: number
  /** `ModeRuleset.applyInput()` 的原始实参，形状随 `mode` 而定。 */
  readonly action: unknown
}

export interface Replay {
  readonly formatVersion: number
  /** #160：放宽到 `PlayModeId`，街机模式的回放记街机 id。 */
  readonly mode: PlayModeId
  /** 原局选中的 mod acronym 集合（如 `['HR','DT']`）——重播时必须先用它重新烤谱面/重设时钟速率，
   *  见 `.scratch/rebuild/issues/25-replay-record-playback.md`："回放必须携带并重新施加原局
   *  mods——不携带 mods 的回放对开了 mod 的局是错的，不是简化"。 */
  readonly mods: readonly string[]
  /** 格式 2 起：原局各 mod 的非默认设置值（mod 缩写 → 线上形状）。`mods` 本身保持字符串数组（brief 中途裁定 2）。
   *  重放时用 `deserializeSelectedModSettings(mode, modSettings)` 还原；缺省 = 全部取默认。 */
  readonly modSettings?: ReplayModSettings
  /** #160：街机回放录制时的转谱器版本（`ArcadeChart.converterVersion`）。观看时与当前版本不一致就报错、不往下播。官方模式的回放没有这个字段。 */
  readonly converterVersion?: number
  /** 按 `timeMs` 升序排列（`recorder.ts`/生成器保证这一点，`codec.ts` 解码时会校验）。 */
  readonly frames: readonly ReplayFrame[]
}

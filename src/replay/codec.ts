// 编解码：内部格式只需要"自洽、可往返"（票面原话），所以选最简单的 JSON 文本，不做 `.osr` 那种
// 字节级/LZMA 压缩格式——那是官方互通格式的形状，本票明确不做互通。
//
// 唯一需要小心的坑：`JSON.stringify` 把 `NaN`/`Infinity`/`-Infinity` 静默转成 `null`
// （ECMA-262 `JSON.stringify` 对非有限数字的规定），这会让"往返无损"这条验收条口头上过、实际上
// 悄悄丢精度——`encodeReplay` 在序列化前递归校验每一个数字字段都是有限数，非法输入直接抛错，而不是
// 序列化出一份看似成功、实际已经损坏的回放。

import type { Replay, ReplayFrame } from './types.ts'
import { REPLAY_FORMAT_VERSION } from './types.ts'

/** 递归校验：结构里出现的每一个 `number` 都必须是有限数——`NaN`/`±Infinity` 会被
 *  `JSON.stringify` 静默改写成 `null`，必须在编码前就地拦截。 */
function assertAllFinite(value: unknown, path: string): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`encodeReplay: 字段 ${path} 不是有限数（${String(value)}），JSON 序列化会静默丢失它`)
    return
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertAllFinite(v, `${path}[${i}]`))
    return
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) assertAllFinite(v, path ? `${path}.${k}` : k)
  }
}

/** 把回放序列化成字符串——内部格式，不追求紧凑，追求"往返无损 + 好调试"。 */
export function encodeReplay(replay: Replay): string {
  assertAllFinite(replay, 'replay')
  return JSON.stringify(replay)
}

class ReplayDecodeError extends Error {}

function isFrame(value: unknown): value is ReplayFrame {
  if (value === null || typeof value !== 'object') return false
  const timeMs = (value as { timeMs?: unknown }).timeMs
  return typeof timeMs === 'number' && Number.isFinite(timeMs) && 'action' in value
}

/**
 * 反序列化，带运行期校验——这是这份格式唯一的"自洽性"防线（没有互通对象要求，但错误的本地存储/
 * 手改文件不应该被静默接受成一份看似合法的回放）。`frames` 必须已按 `timeMs` 升序（`ReplayPlayer`
 * 依赖这个前提做单向游标扫描，见 `player.ts` 头注释）——这里只校验，不重新排序：排序的责任在
 * 生产方（`recorder.ts`/`autoplay/*.ts`），解码时静默重排会掩盖生产端的 bug。
 */
export function decodeReplay(text: string): Replay {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    throw new ReplayDecodeError(`decodeReplay: 不是合法 JSON（${err instanceof Error ? err.message : String(err)}）`)
  }
  if (parsed === null || typeof parsed !== 'object') throw new ReplayDecodeError('decodeReplay: 顶层不是对象')
  const obj = parsed as Record<string, unknown>

  if (obj.formatVersion !== REPLAY_FORMAT_VERSION) {
    throw new ReplayDecodeError(`decodeReplay: 不认识的 formatVersion ${String(obj.formatVersion)}（本模块只认 ${REPLAY_FORMAT_VERSION}）`)
  }
  if (obj.mode !== 'osu' && obj.mode !== 'taiko' && obj.mode !== 'catch' && obj.mode !== 'mania') {
    throw new ReplayDecodeError(`decodeReplay: mode 字段非法（${String(obj.mode)}）`)
  }
  if (!Array.isArray(obj.mods) || !obj.mods.every((m) => typeof m === 'string')) {
    throw new ReplayDecodeError('decodeReplay: mods 必须是字符串数组')
  }
  if (!Array.isArray(obj.frames) || !obj.frames.every(isFrame)) {
    throw new ReplayDecodeError('decodeReplay: frames 必须是 { timeMs:number, action } 数组')
  }
  for (let i = 1; i < obj.frames.length; i++) {
    const prev = (obj.frames[i - 1] as ReplayFrame).timeMs
    const cur = (obj.frames[i] as ReplayFrame).timeMs
    if (cur < prev) throw new ReplayDecodeError(`decodeReplay: frames[${i}].timeMs 早于前一帧，不满足升序前提`)
  }

  return {
    formatVersion: obj.formatVersion,
    mode: obj.mode,
    mods: obj.mods as readonly string[],
    frames: obj.frames as readonly ReplayFrame[],
  }
}

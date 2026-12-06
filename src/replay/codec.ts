// 编解码：内部格式只需要"自洽、可往返"（票面原话），所以选最简单的 JSON 文本，不做 `.osr` 那种
// 字节级/LZMA 压缩格式——那是官方互通格式的形状，本票明确不做互通。
//
// 唯一需要小心的坑：`JSON.stringify` 把 `NaN`/`Infinity`/`-Infinity` 静默转成 `null`
// （ECMA-262 `JSON.stringify` 对非有限数字的规定），这会让"往返无损"这条验收条口头上过、实际上
// 悄悄丢精度——`encodeReplay` 在序列化前递归校验每一个数字字段都是有限数，非法输入直接抛错，而不是
// 序列化出一份看似成功、实际已经损坏的回放。

import type { Replay, ReplayFrame, ReplayModSettings } from './types.ts'
import { REPLAY_FORMAT_VERSION } from './types.ts'
import { PLAY_MODE_IDS } from '../modes/playMode.ts'

/** 格式 1 没有 `modSettings`（22i 之前的回放）；解码照旧接受，设置取默认。 */
const LEGACY_FORMAT_VERSION = 1

/** 递归校验：结构里出现的每一个 `number` 都必须是有限数——`NaN`/`±Infinity` 会被
 *  `JSON.stringify` 静默改写成 `null`，必须在编码前就地拦截。 */
function assertAllFinite(value: unknown, path: string): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`encodeReplay: field ${path} is not a finite number (${String(value)}), JSON serialisation would silently lose it`)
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
  // 格式 1 没有 modSettings；写出去解码时会被拒绝，所以在这里就不让它产生。
  if (replay.formatVersion === LEGACY_FORMAT_VERSION && replay.modSettings !== undefined) {
    throw new Error('encodeReplay: format 1 has no modSettings field, decoding would reject what is written')
  }
  assertAllFinite(replay, 'replay')
  return JSON.stringify(replay)
}

class ReplayDecodeError extends Error {}

function isFrame(value: unknown): value is ReplayFrame {
  if (value === null || typeof value !== 'object') return false
  const timeMs = (value as { timeMs?: unknown }).timeMs
  return typeof timeMs === 'number' && Number.isFinite(timeMs) && 'action' in value
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isWireValue(value: unknown): boolean {
  return typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
}

/** 结构校验：`{ 缩写: { 键: 数字 | 布尔 } }`。键和值的语义（认不认识、钳不钳位）由 `src/mods/modSettings.ts` 负责。 */
function isModSettings(value: unknown): value is ReplayModSettings {
  return isPlainObject(value) && Object.values(value).every((perMod) => isPlainObject(perMod) && Object.values(perMod).every(isWireValue))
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
    throw new ReplayDecodeError(`decodeReplay: not valid JSON (${err instanceof Error ? err.message : String(err)})`)
  }
  if (parsed === null || typeof parsed !== 'object') throw new ReplayDecodeError('decodeReplay: the top level is not an object')
  const obj = parsed as Record<string, unknown>

  if (obj.formatVersion !== LEGACY_FORMAT_VERSION && obj.formatVersion !== REPLAY_FORMAT_VERSION) {
    throw new ReplayDecodeError(`decodeReplay: unknown formatVersion ${String(obj.formatVersion)} (this module only accepts ${LEGACY_FORMAT_VERSION} and ${REPLAY_FORMAT_VERSION})`)
  }
  // #160：街机 id 也是合法的模式（`PLAY_MODE_IDS` = 四个官方模式 + 四个街机模式）。
  const mode = PLAY_MODE_IDS.find((id) => id === obj.mode)
  if (mode === undefined) {
    throw new ReplayDecodeError(`decodeReplay: invalid mode field (${String(obj.mode)})`)
  }
  if (obj.converterVersion !== undefined && (typeof obj.converterVersion !== 'number' || !Number.isInteger(obj.converterVersion))) {
    throw new ReplayDecodeError('decodeReplay: converterVersion must be an integer')
  }
  if (!Array.isArray(obj.mods) || !obj.mods.every((m) => typeof m === 'string')) {
    throw new ReplayDecodeError('decodeReplay: mods must be an array of strings')
  }
  let modSettings: ReplayModSettings | undefined
  if (obj.modSettings !== undefined) {
    if (obj.formatVersion === LEGACY_FORMAT_VERSION) {
      throw new ReplayDecodeError('decodeReplay: format 1 has no modSettings field, its presence means this replay was modified')
    }
    if (!isModSettings(obj.modSettings)) {
      throw new ReplayDecodeError('decodeReplay: modSettings must be { acronym: { key: number or boolean } }')
    }
    modSettings = obj.modSettings
  }
  if (!Array.isArray(obj.frames) || !obj.frames.every(isFrame)) {
    throw new ReplayDecodeError('decodeReplay: frames must be an array of { timeMs:number, action }')
  }
  for (let i = 1; i < obj.frames.length; i++) {
    const prev = (obj.frames[i - 1] as ReplayFrame).timeMs
    const cur = (obj.frames[i] as ReplayFrame).timeMs
    if (cur < prev) throw new ReplayDecodeError(`decodeReplay: frames[${i}].timeMs is earlier than the previous frame, the ascending-order precondition does not hold`)
  }

  return {
    formatVersion: obj.formatVersion,
    mode,
    mods: obj.mods as readonly string[],
    // 只在有值时才带这个键：格式 1 的回放解码出来的对象里没有它，往返 deepEqual 才成立。
    ...(modSettings === undefined ? {} : { modSettings }),
    ...(obj.converterVersion === undefined ? {} : { converterVersion: obj.converterVersion }),
    frames: obj.frames as readonly ReplayFrame[],
  }
}

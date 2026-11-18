// 124 / F-01：.osz 解包与谱面解析的后台线程协议。
//
// 官方选中谱面时，谱面解析在后台线程上做（`WorkingBeatmap.cs:228-253`，`Task.Factory.StartNew(…, LongRunning)`），只解析被选中的那一份难度；
// 音频与背景从导入时就解包好的文件存储读，选中时不解压 .osz。本仓没有文件存储（归档原样落在 IndexedDB），所以解压与解析都挪到 Worker 上（`oszWorker.ts`），
// 主线程只收结果。本文件是两边共用的纯函数与消息形状：Worker 入口与主线程客户端（`oszOffThread.ts`）都 import 它，Node 单测直接调 `handleOszWorkerRequest`。
//
// 解析结果过线程边界：`Beatmap.controlPoints` 是 `ControlPointInfo` 实例，分组上挂着闭包，结构化克隆会抛 `DataCloneError`（34b 踩过，见
// `difficulty/workerClient.ts` 的 `buildWorkerRequest`）。这里照同一个办法：发一个空的占位实例加一份扁平快照，主线程用 `rehydrateParsedBeatmap` 灌回真实例。

import { unzipSync } from 'fflate'
import { parseBeatmap } from './parser.ts'
import { ControlPointInfo, type ControlPoint } from './controlPoints.ts'
import type { Beatmap } from './types.ts'
import { rehydrateBeatmapControlPoints, snapshotControlPoints } from '../difficulty/beatmapWorkerSnapshot.ts'

/** 归档条目名的比较形式：忽略大小写与斜杠方向（`.osu` 里引用的文件名与归档条目名常有出入）。与 `osz.ts` 的 `getArchiveFile` 同一规则。 */
export function normalizeArchiveName(name: string): string {
  return name.replace(/\\/g, '/').toLowerCase()
}

/** 要解出哪些条目。可序列化（过线程边界），所以不是函数。 */
export type EntrySelector =
  | { readonly kind: 'all' }
  /** 名字（已经过 `normalizeArchiveName`）在列表里的条目。 */
  | { readonly kind: 'names'; readonly names: readonly string[] }
  /** 扩展名（小写、带点，如 `.osu`）在列表里的条目。 */
  | { readonly kind: 'extensions'; readonly extensions: readonly string[] }
  /** 名字（已经过 `normalizeArchiveName`）**不在**列表里的条目（152：开局补解试听还没解过的那部分）。 */
  | { readonly kind: 'exceptNames'; readonly names: readonly string[] }

export function selectorMatches(selector: EntrySelector, name: string): boolean {
  switch (selector.kind) {
    case 'all':
      return true
    case 'names':
      return selector.names.includes(normalizeArchiveName(name))
    case 'extensions': {
      const lower = name.toLowerCase()
      return selector.extensions.some((ext) => lower.endsWith(ext))
    }
    case 'exceptNames':
      return !selector.names.includes(normalizeArchiveName(name))
  }
}

/** 过线程边界的解析结果：`controlPoints` 是空占位，真实控制点在 `controlPointSnapshot` 里。 */
export interface ParsedBeatmapPayload {
  readonly beatmap: Beatmap
  readonly controlPointSnapshot: readonly ControlPoint[]
}

export function toParsedPayload(beatmap: Beatmap): ParsedBeatmapPayload {
  return { beatmap: { ...beatmap, controlPoints: new ControlPointInfo(), timingPoints: [] }, controlPointSnapshot: snapshotControlPoints(beatmap) }
}

/** 主线程：把占位换回真正的 `ControlPointInfo`，`timingPoints` 重新指向它的计时点列表（`Beatmap.timingPoints` 是它的只读镜像，`types.ts`）。 */
export function rehydrateParsedBeatmap(payload: ParsedBeatmapPayload): Beatmap {
  const beatmap = rehydrateBeatmapControlPoints(payload.beatmap, payload.controlPointSnapshot)
  beatmap.timingPoints = beatmap.controlPoints.timingPoints
  return beatmap
}

export type OszWorkerRequest =
  | { readonly id: number; readonly op: 'unzip'; readonly data: Uint8Array; readonly selector: EntrySelector }
  | { readonly id: number; readonly op: 'parse'; readonly bytes: Uint8Array }
  /** 只解出 `name`（已规范化）这一个 `.osu` 并解析；找不到时结果为 null。 */
  | { readonly id: number; readonly op: 'parseEntry'; readonly data: Uint8Array; readonly name: string }

export type OszWorkerResult =
  | { readonly kind: 'files'; readonly files: Record<string, Uint8Array> }
  | { readonly kind: 'parsed'; readonly parsed: ParsedBeatmapPayload | null }

export type OszWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: OszWorkerResult }
  | { readonly id: number; readonly ok: false; readonly error: string }

function unzipSelected(data: Uint8Array, selector: EntrySelector): Record<string, Uint8Array> {
  return unzipSync(data, { filter: (file) => selectorMatches(selector, file.name) })
}

function parseBytes(bytes: Uint8Array): Beatmap {
  return parseBeatmap(new TextDecoder('utf-8').decode(bytes))
}

/** 只解出归档里名为 `name`（比较时规范化，见 `normalizeArchiveName`）的那一个 `.osu` 并解析；找不到返回 null。
 *  oszWorker 的 `parseEntry` 与星级 Worker 的归档直算（250，`difficulty/archiveDifficulty.ts`）共用。 */
export function parseArchiveEntry(data: Uint8Array, name: string): Beatmap | null {
  const entry = Object.values(unzipSelected(data, { kind: 'names', names: [normalizeArchiveName(name)] }))[0]
  return entry ? parseBytes(entry) : null
}

/** 一次请求的结果与可以转移（不拷贝）的缓冲区。纯函数：Worker 入口与没有 Worker 时的测试都调它。 */
export function handleOszWorkerRequest(request: OszWorkerRequest): { response: OszWorkerResponse; transfer: ArrayBuffer[] } {
  try {
    switch (request.op) {
      case 'unzip': {
        const files = unzipSelected(request.data, request.selector)
        const transfer = new Set<ArrayBuffer>()
        for (const bytes of Object.values(files)) transfer.add(bytes.buffer as ArrayBuffer)
        return { response: { id: request.id, ok: true, result: { kind: 'files', files } }, transfer: [...transfer] }
      }
      case 'parse':
        return { response: { id: request.id, ok: true, result: { kind: 'parsed', parsed: toParsedPayload(parseBytes(request.bytes)) } }, transfer: [] }
      case 'parseEntry': {
        const beatmap = parseArchiveEntry(request.data, request.name)
        return { response: { id: request.id, ok: true, result: { kind: 'parsed', parsed: beatmap ? toParsedPayload(beatmap) : null } }, transfer: [] }
      }
    }
  } catch (error) {
    return { response: { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) }, transfer: [] }
  }
}

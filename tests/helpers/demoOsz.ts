// 演示谱面的 Playwright 文件载荷：包一层 `src/testing/demoBeatmaps.ts` 的 `demoOsz`（运行时合成，仓库里没有 .osz），
// 只把 `Uint8Array` 换成 Playwright `setInputFiles` 要的 `Buffer`。
import { demoOsz, type DemoMode } from '../../src/testing/demoBeatmaps.ts'

export type { DemoMode }

/** `page.getByTestId('osz-file-input').setInputFiles(...)` 直接吃的载荷。 */
export function demoOszPayload(mode: DemoMode): { name: string; mimeType: string; buffer: Buffer } {
  const osz = demoOsz(mode)
  return { name: osz.name, mimeType: osz.mimeType, buffer: Buffer.from(osz.buffer) }
}

/** 只要字节（交给 `importMap25e` 这类自己包载荷的 helper）。 */
export function demoOszBuffer(mode: DemoMode): Buffer {
  return demoOszPayload(mode).buffer
}

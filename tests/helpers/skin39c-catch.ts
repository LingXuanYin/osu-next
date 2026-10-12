// 39c-catch 专用测试夹具工具——**不导入/不修改** `tests/helpers/` 下任何既有文件（那批归 02b
// 道，正在并发改动），这里把 39b 已经验证过的 PNG 手写编码/解码器复制一份（逐字同构，出处
// `tests/39b-imported-skin-gameplay.spec.ts`），只为满足「复用 39b 的夹具构造代码要复制进自己的
// 新文件」这条硬约束（票面「红线」一节）。

import { deflateSync, inflateSync } from 'node:zlib'
// 43k：`waitForStartClickable`（本文件末尾）需要 Playwright 的 `expect`/`Locator`/`Page`。
import { expect, type Locator, type Page } from '@playwright/test'

// ---------------------------------------------------------------------
// 纯色/透明 PNG 构造（与 `tests/39b-imported-skin-gameplay.spec.ts`/`tests/36b-storyboard-gameplay.spec.ts`
// 同一套手写编码器，逐字复用）
// ---------------------------------------------------------------------

function crc32(buf: Buffer): number {
  let c: number
  const table: number[] = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData), 0)
  return Buffer.concat([len, typeAndData, crc])
}

/** 39c 修复轮 2：四果实形状测试用——同一张贴图内按 2×2 象限各自独立设 alpha（255=不透明/0=全透明），
 *  RGB 固定成白色（无彩色底图，符合 CLAUDE.md「会被 `.tint` 的元素必须画成无彩色底图」——这张贴图
 *  会被 `CatchPlayfieldRenderer.ts` 的 `.tint` 染色）。`opaqueQuadrants` 顺序
 *  `[左上, 右上, 左下, 右下]`，四种果实各给一个不同组合当"指纹"，见 spec 里的用法。
 *  **39c 修复轮 3**：`width`/`height` 分开传——接盘原生贴图是 2:1 非正方形（`CATCHER_NATIVE_W`/
 *  `_H`），早期版本只接受单个 `size` 参数会把接盘象限图案强行拍成正方形，导致
 *  `catcherOriginYFraction` 算出的锚点分数（依赖真实高度）与测试自己预测的锚点/象限采样点错位
 *  ——e2e 实测过：Version 门控与动画帧两条测试的象限断言因此读错象限，云端复核抓到。 */
export function buildQuadrantPatternPng(width: number, height: number, rgb: [number, number, number], opaqueQuadrants: readonly [boolean, boolean, boolean, boolean]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  const ihdr = chunk('IHDR', ihdrData)
  const halfW = width / 2
  const halfH = height / 2
  const [tl, tr, bl, br] = opaqueQuadrants
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) {
    const isTop = y < halfH
    const rowBytes: number[] = [0] // filter type 0（none）
    for (let x = 0; x < width; x++) {
      const isLeft = x < halfW
      const opaque = isTop ? (isLeft ? tl : tr) : isLeft ? bl : br
      rowBytes.push(rgb[0], rgb[1], rgb[2], opaque ? 255 : 0)
    }
    rows.push(Buffer.from(rowBytes))
  }
  const raw = Buffer.concat(rows)
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([sig, ihdr, idat, iend])
}

/** 39c 修复轮 5：p1 探针夹具——外圈 `borderPx` 宽的边框色、中心方块另一种颜色，两者都不透明。
 *  用来区分「裁切」（官方 `WithMaximumSize`：取中心区域 1:1 显示，边框色应该完全消失）与
 *  「整图缩放进小盒子」（修复轮 4 遗留的缺陷：边框色仍然可见，只是和中心一起被压小）——见
 *  `CatchPlayfieldRenderer.ts` `cropTextureToMaxDisplaySize` 头注释。 */
export function buildFramedSquarePng(size: number, borderPx: number, borderRgb: [number, number, number], centerRgb: [number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(size, 0)
  ihdrData.writeUInt32BE(size, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  const ihdr = chunk('IHDR', ihdrData)
  const rows: Buffer[] = []
  for (let y = 0; y < size; y++) {
    const isBorderRow = y < borderPx || y >= size - borderPx
    const rowBytes: number[] = [0]
    for (let x = 0; x < size; x++) {
      const isBorderCol = x < borderPx || x >= size - borderPx
      const rgb = isBorderRow || isBorderCol ? borderRgb : centerRgb
      rowBytes.push(rgb[0], rgb[1], rgb[2], 255)
    }
    rows.push(Buffer.from(rowBytes))
  }
  const raw = Buffer.concat(rows)
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([sig, ihdr, idat, iend])
}

export function buildSolidColorPng(w: number, h: number, rgba: [number, number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(w, 0)
  ihdrData.writeUInt32BE(h, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  const ihdr = chunk('IHDR', ihdrData)
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill(rgba).flat())])
  const raw = Buffer.concat(Array(h).fill(row))
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([sig, ihdr, idat, iend])
}

/** 左右两色拼接（完全不透明）——接盘翻转探针专用：官方接盘按最后移动方向水平镜像
 *  （`Catcher.cs:353-355`），非对称的左右两色贴图截图前后对比就能肉眼/像素判定是否真的镜像了。 */
export function buildLeftRightSplitPng(width: number, height: number, leftRgb: [number, number, number], rightRgb: [number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
  ihdrData[10] = 0
  ihdrData[11] = 0
  ihdrData[12] = 0
  const ihdr = chunk('IHDR', ihdrData)
  const halfW = width / 2
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) {
    const rowBytes: number[] = [0]
    for (let x = 0; x < width; x++) {
      const rgb = x < halfW ? leftRgb : rightRgb
      rowBytes.push(rgb[0], rgb[1], rgb[2], 255)
    }
    rows.push(Buffer.from(rowBytes))
  }
  const raw = Buffer.concat(rows)
  const idat = chunk('IDAT', deflateSync(raw))
  const iend = chunk('IEND', Buffer.alloc(0))
  return Buffer.concat([sig, ihdr, idat, iend])
}

/** Chromium 截图固定用这个形状（8-bit、色彩类型 2/6、非隔行）——与 36b/39b 同一份手写反滤镜解码器。 */
export function decodePng(buf: Buffer): { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] } {
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 6
  const idatChunks: Buffer[] = []
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]!
    } else if (type === 'IDAT') {
      idatChunks.push(Buffer.from(data))
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + len
  }
  const channels = colorType === 2 ? 3 : 4
  const raw = inflateSync(Buffer.concat(idatChunks))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let prevRow = Buffer.alloc(stride)
  let rawOffset = 0
  for (let y = 0; y < height; y++) {
    const filterType = raw[rawOffset]!
    rawOffset += 1
    const row = Buffer.from(raw.subarray(rawOffset, rawOffset + stride))
    rawOffset += stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels]! : 0
      const b = prevRow[x]!
      const c = x >= channels ? prevRow[x - channels]! : 0
      let pred = 0
      if (filterType === 1) pred = a
      else if (filterType === 2) pred = b
      else if (filterType === 3) pred = Math.floor((a + b) / 2)
      else if (filterType === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      row[x] = (row[x]! + pred) & 0xff
    }
    row.copy(pixels, y * stride)
    prevRow = row
  }
  return {
    width,
    height,
    getPixel: (x: number, y: number) => {
      const i = y * stride + x * channels
      return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, channels === 4 ? pixels[i + 3]! : 255]
    },
  }
}

export function dataUriToBytes(dataUri: string): Uint8Array {
  const base64 = dataUri.slice(dataUri.indexOf(',') + 1)
  return Uint8Array.from(Buffer.from(base64, 'base64'))
}
async function dismissImportToasts(page: Page): Promise<void> {
  const dismiss = page.getByTestId('notification-dismiss')
  await expect(page.locator('[data-testid="notification-item"][data-kind="progress"]').filter({ has: dismiss }).first()).toBeVisible({ timeout: 20_000 })
  // `toPass`：点 × 的瞬间卡片恰好被自动消失摘走（click 重试找不到元素）时下一轮也能收敛，不会挂到用例总超时。
  await expect(async () => {
    while ((await dismiss.count()) > 0) {
      await dismiss.first().click({ timeout: 2_000 })
    }
    await expect(page.getByTestId('notification-item')).toHaveCount(0, { timeout: 500 })
  }).toPass({ timeout: 10_000 })
}

/** 等 `.osz` 导入落幕、「开始」可见，并把导入留下的通知全部关掉——之后的 `startButton.click()` 不会被托盘
 *  挡住。调用方在 `setInputFiles` 上传 `.osz` 之后、点「开始」之前调用（理由见上面的头注释）。 */
export async function waitForStartClickable(page: Page, startButton: Locator): Promise<void> {
  await expect(startButton).toBeVisible({ timeout: 20_000 })
  await dismissImportToasts(page)
}

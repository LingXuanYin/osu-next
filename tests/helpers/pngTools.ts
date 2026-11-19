// 36b / 36c 共用的 PNG 工具：脚本生成的 PNG（无第三方素材）与一个最小解码器。
//
// 原先写在 `tests/36b-storyboard-gameplay.spec.ts` 里（36b 修复轮 3，核实方证伪 #1/#2：需要「真实合成后的
// 屏幕像素」而不是 DOM/CSS 属性当证据），36c 的新 spec 也要用，所以搬到这里，36b 改为从这里导入。
// 解码器只支持 8-bit、色彩类型 2/6、非隔行（Chromium 截图固定是这个形状）；不引入任何新依赖。

import { deflateSync, inflateSync } from 'node:zlib'

export function crc32(buf: Buffer): number {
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

/** 脚本生成的纯色 PNG（无损、无第三方素材）——`w`x`h`,每个像素同一个 RGBA。 */
export function buildSolidColorPng(w: number, h: number, rgba: [number, number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(w, 0)
  ihdrData.writeUInt32BE(h, 4)
  ihdrData[8] = 8 // bit depth
  ihdrData[9] = 6 // color type RGBA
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

/** 修复轮 3：核实方证伪 #1/#2——两条新缺陷都需要「真实合成后的屏幕像素」而不是 DOM/CSS 属性
 *  当证据（那正是上一轮已经踩过的"假形状"：读 CSS 数值不等于真的看到了画面）。`page.screenshot()`
 *  是 Chromium 合成器输出的真实 PNG（与 `tools/local/shot.mjs` 视觉验证用的同一条路径），
 *  这里手写一个最小 PNG 解码器（8-bit、色彩类型 2/6、非隔行——Chromium 截图固定用这个形状）
 *  在 Node 侧把它解回像素，不引入任何新依赖（测试辅助不新增依赖，见 CLAUDE.md 的依赖规则）。
 *  逐扫描线反滤镜算法是 PNG 规范标准算法（Sub/Up/Average/Paeth），不是本仓库发明的近似。 */
export function decodePng(buf: Buffer): { width: number; height: number; getPixel: (x: number, y: number) => [number, number, number, number] } {
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idatChunks: Buffer[] = []
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
    } else if (type === 'IDAT') {
      idatChunks.push(Buffer.from(data))
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + len
  }
  if (bitDepth !== 8) throw new Error(`decodePng：不支持的 bit depth ${bitDepth}`)
  if (colorType !== 2 && colorType !== 6) throw new Error(`decodePng：不支持的 color type ${colorType}`)
  const channels = colorType === 6 ? 4 : 3
  const raw = inflateSync(Buffer.concat(idatChunks))
  const stride = width * channels
  const pixels = Buffer.alloc(height * stride)
  let rawOffset = 0
  let prevRow = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const filterType = raw[rawOffset]
    rawOffset += 1
    const row = raw.subarray(rawOffset, rawOffset + stride)
    rawOffset += stride
    const outRow = pixels.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? outRow[x - channels] : 0
      const b = prevRow[x]
      const c = x >= channels ? prevRow[x - channels] : 0
      let value = row[x]
      switch (filterType) {
        case 0:
          break
        case 1:
          value = (value + a) & 0xff
          break
        case 2:
          value = (value + b) & 0xff
          break
        case 3:
          value = (value + ((a + b) >> 1)) & 0xff
          break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
          value = (value + pr) & 0xff
          break
        }
        default:
          throw new Error(`decodePng：不支持的 filter type ${filterType}`)
      }
      outRow[x] = value
    }
    prevRow = outRow
  }
  return {
    width,
    height,
    getPixel(x: number, y: number): [number, number, number, number] {
      const idx = y * stride + x * channels
      return [pixels[idx], pixels[idx + 1], pixels[idx + 2], channels === 4 ? pixels[idx + 3] : 255]
    },
  }
}

/** 逐像素回调生成的 RGBA PNG（脚本生成、无第三方素材）。`pixel(x, y)` 返回 [r, g, b, a]（0..255）。 */
export function buildPng(w: number, h: number, pixel: (x: number, y: number) => [number, number, number, number]): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(w, 0)
  ihdrData.writeUInt32BE(h, 4)
  ihdrData[8] = 8
  ihdrData[9] = 6
  const rows: Buffer[] = []
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 4)
    for (let x = 0; x < w; x++) {
      const p = pixel(x, y)
      row[1 + x * 4] = p[0]
      row[2 + x * 4] = p[1]
      row[3 + x * 4] = p[2]
      row[4 + x * 4] = p[3]
    }
    rows.push(row)
  }
  return Buffer.concat([sig, chunk('IHDR', ihdrData), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))])
}

/** 解码后的一块区域的平均 RGB（`x0,y0` 起、`w×h` 个像素，PNG 像素坐标）。 */
export function meanRgb(png: { getPixel: (x: number, y: number) => [number, number, number, number] }, x0: number, y0: number, w: number, h: number): [number, number, number] {
  let r = 0
  let g = 0
  let b = 0
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const p = png.getPixel(x, y)
      r += p[0]
      g += p[1]
      b += p[2]
    }
  }
  const n = w * h
  return [r / n, g / n, b / n]
}

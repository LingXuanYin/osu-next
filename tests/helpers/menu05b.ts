// 05b 号追加票：主菜单屏 e2e 用的共享谱面夹具构造器——`.osu` 文本生成 + 最小 `.osz` 打包 +
// 一个能实际播放足够长度的合成 WAV（供点唱机预览与频谱环/kiai 有真实音频可读）。
//
// 与 `tests/library-management.spec.ts` 等既有 spec 各自维护一份局部 `buildOsu` 是同一惯例——
// 本仓没有共享的谱面夹具工厂，每份 spec 按自己需要的字段现搭一份最小合法 `.osu`；本文件只是把
// 05b 专属的几个（含 kiai 效果点）收在一处供本票的三份 spec 共用，不试图变成全仓通用工厂。
import { zipSync } from 'fflate'
import { deflateSync, inflateSync } from 'node:zlib'

export interface MenuFixtureOptions {
  readonly setId: number
  readonly version: string
  /** 毫秒，`[General] PreviewTime`——控制点唱机预览播放的起点（`previewStartMs()` 会再减 30ms）。 */
  readonly previewTimeMs: number
  /** 毫秒，`[TimingPoints]` 唯一一行的时间——本夹具只需要一个 timing point 建立 60 BPM 的拍子。 */
  readonly timingPointMs?: number
  /** kiai 效果点列表——每一项是 `[时间毫秒, 是否 kiai]`，对应 `[TimingPoints]` 里 uninherited=0
   *  的 kiai 行（`osu!` 谱面格式：第 8 列 `kiai` 为 1/0，第 7 列 `uninherited` 为 0 表示继承点，
   *  继承点同样可以携带 kiai 标记，这是官方格式允许的写法，不需要额外的 timing 行）。 */
  readonly kiaiPoints?: ReadonlyArray<readonly [number, boolean]>
  /** hit object 时间（毫秒）——只需要一个圆圈让 `.osu` 解析器有内容可读，同时决定 `lengthMs`。
   *  必须 >= `previewTimeMs` 与所有 `kiaiPoints` 时间，否则 `previewStartMs()` 会被夹具自身的
   *  谱面时长钳制掉。 */
  readonly lastObjectTimeMs: number
  /** 修复轮 10 item 1：可选覆盖标题——默认写死"05b menu kiai fixture"，多数用例只需要一份
   *  夹具、标题相不相同无所谓；但需要一次性导入"多份互不相同的谱面集"的场景（例如撑满点唱机
   *  队列到可滚动）必须让每份内容都足够不同（库的导入去重键是整份 `.osu` 字节的内容哈希，
   *  见 `src/storage/setContentHash.ts`），仅靠不同的 `setId`/`version` 字段不够保险——显式给
   *  标题也不同，排除任何"内容判重"层面的歧义。 */
  readonly title?: string
  /** #87：`[Metadata] BeatmapID`（在线难度号），缺省 0。漫游按它认难度、选中即开局。 */
  readonly beatmapId?: number
}

export function buildMenuTestOsu(opts: MenuFixtureOptions): string {
  const title = opts.title ?? '05b menu kiai fixture'
  const timingPointMs = opts.timingPointMs ?? 0
  const timingLines = [`${timingPointMs},1000,4,2,0,50,1,0`]
  for (const [timeMs, kiai] of opts.kiaiPoints ?? []) {
    // uninherited=0（继承点）+ kiai 标记：`beatLength` 写成负数（-100 = 100% 速度）是继承点的
    // 官方写法，`kiai` 是第 8 列。继承点不影响 `beatLength`/`timeSignature`（沿用上一个非继承点），
    // 只用来切换 `EffectControlPoint.kiaiMode`。
    timingLines.push(`${timeMs},-100,4,2,0,50,0,${kiai ? 1 : 0}`)
  }

  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: ${opts.previewTimeMs}
Mode: 0

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:05b-agent
ArtistUnicode:05b-agent
Creator:05b-agent
Version:${opts.version}
Tags:
BeatmapID:${opts.beatmapId ?? 0}
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${timingLines.join('\n')}

[HitObjects]
100,100,${opts.lastObjectTimeMs},5,0,0:0:0:0:
`
}

/**
 * 合成一段可以真正播放、有真实音频内容的 WAV（440Hz 正弦音，8000Hz 采样率保持文件体积小）——
 * 与 `tests/library-management.spec.ts` 的 `silentWav()`（仅 1ms 静音，够解析但放不出实质内容）
 * 不同：本票的频谱环/kiai 用例需要点唱机真的在播放一段有长度、有真实振幅的音轨，否则
 * `AnalyserNode.getByteFrequencyData()` 恒读到全零，看不出"频谱环随音乐起伏"这条机制。
 */
export function toneWav(durationSeconds: number, sampleRate = 8000): Uint8Array {
  const numSamples = Math.ceil(durationSeconds * sampleRate)
  const dataBytes = numSamples * 2 // 16-bit mono
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true) // 'RIFF'
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true) // 'WAVE'
  view.setUint32(12, 0x20746d66, true) // 'fmt '
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  view.setUint32(36, 0x61746164, true) // 'data'
  view.setUint32(40, dataBytes, true)

  const freqHz = 440
  const amplitude = 0.5 * 0x7fff
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate
    const sample = Math.round(amplitude * Math.sin(2 * Math.PI * freqHz * t))
    view.setInt16(44 + i * 2, sample, true)
  }
  return bytes
}

/**
 * 修复轮 1（leader 裁定 2026-09-23 item 3）：真正的双声道 WAV——左右声道各自独立的振幅。
 * `toneWav()`（单声道）不够用来证明左右声道分离：`ChannelSplitterNode` 的 `channelInterpretation`
 * **恒为 `'discrete'`**（Web Audio 规范固定值，不是默认的 `'speakers'` 上混规则）——单声道输入
 * 只有 1 个输入声道，分离器却要拆 2 路输出，多出的那一路（右声道）天生只读到静音，不会被
 * "上混成左右相同"（修复轮 3 item 4 debug 过程实测更正：本文件先前这段注释说反了，这条规范
 * 细节在 `05b-menu-kiai-visualiser.spec.ts` 的"真实进入 kiai 附近"用例里另有一条正确的头注释，
 * 这里改成与之一致）。这里手写交织 PCM（`LRLRLR...`），两个声道各自独立可调振幅——默认延用
 * 此前的"左响右轻"（0.9/0.05，右声道不是完全 0：完全静音在 `sideFlashAlpha` 的 clamp 下界 0.1
 * 这一点上会跟"响亮但恰好卡在 dead zone"混淆，一个明显更小但非零的振幅更能反映"两侧读到了
 * 各自声道的真实值"这件事，而不是巧合撞上同一个 clamp 边界），调用方需要两侧都明显高于
 * `SIDE_FLASH_AMPLITUDE_DEAD_ZONE`（0.25）时可以显式传两个更响的振幅（例如验证 kiai 边界拍
 * 触发的具体目标值时——0.05 会被 clamp 死在地板值，测不出真实包络峰值）。
 */
export function stereoToneWav(
  durationSeconds: number,
  sampleRate = 8000,
  leftAmplitudeFraction = 0.9,
  rightAmplitudeFraction = 0.05,
): Uint8Array {
  const numSamples = Math.ceil(durationSeconds * sampleRate)
  const bytesPerSample = 2
  const channels = 2
  const dataBytes = numSamples * bytesPerSample * channels
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true) // 'RIFF'
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true) // 'WAVE'
  view.setUint32(12, 0x20746d66, true) // 'fmt '
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * bytesPerSample * channels, true) // byte rate
  view.setUint16(32, bytesPerSample * channels, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  view.setUint32(36, 0x61746164, true) // 'data'
  view.setUint32(40, dataBytes, true)

  const freqHz = 440
  const leftAmplitude = leftAmplitudeFraction * 0x7fff
  const rightAmplitude = rightAmplitudeFraction * 0x7fff
  let offset = 44
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate
    const wave = Math.sin(2 * Math.PI * freqHz * t)
    view.setInt16(offset, Math.round(leftAmplitude * wave), true)
    view.setInt16(offset + 2, Math.round(rightAmplitude * wave), true)
    offset += 4
  }
  return bytes
}

/**
 * 修复轮 2（leader 裁定 2026-09-23 item 3）：宽带白噪声 WAV——`toneWav()`/`stereoToneWav()` 都是
 * 单一 440Hz 纯音，频谱能量只点亮窄窄一小段 bin，测不出"宽带音频下频谱环是否叠成一圈实心"这件事
 * （那正是核实方证伪的缺陷本身：`getByteFrequencyData()`/255 把 dB 刻度当线性用，响度大的频段
 * 差值被过度放大，宽带内容下大量桶的字节值集中在高位）。这里用确定性 LCG 伪随机数生成近似白噪声
 * （能量分布在整段频谱，不是某个窄频段），振幅刻意开得较大（0.7）以确保多数频段都能越过
 * `AnalyserNode` 的噪声底。用固定种子的 LCG 而不是 `Math.random()`——同 `stereoToneWav()`
 * 等既有夹具惯例，保证多次运行生成同一份波形，截图/断言可复现。
 */
// 修复轮 4（leader 裁定 2026-09-24 item 3，核实方核实第 3 轮 N3）：默认采样率从 8000Hz 改到
// 44100Hz——8kHz 采样下内容最高只到 4kHz（奈奎斯特），`fftSize=512` 下每个 bin 宽 93.75Hz，
// 200 个可视 bin 里约 157 个落在 4kHz 以上、任何 dB→线性映射公式下都近似 0，M10 测出的
// `nearMaxCount`/`aboveHalfCount` 两条断言因此对映射公式本身的错误不敏感（哪怕映射公式被改回
// 错误的线性拉伸也照样通过）。44.1kHz 让白噪声真正铺满整个可听频段，两条断言才有区分力。
export function broadbandNoiseWav(durationSeconds: number, sampleRate = 44100): Uint8Array {
  const numSamples = Math.ceil(durationSeconds * sampleRate)
  const dataBytes = numSamples * 2 // 16-bit mono
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true) // 'RIFF'
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true) // 'WAVE'
  view.setUint32(12, 0x20746d66, true) // 'fmt '
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  view.setUint32(36, 0x61746164, true) // 'data'
  view.setUint32(40, dataBytes, true)

  const amplitude = 0.7 * 0x7fff
  let seed = 0x2f6e2b1
  const nextRandom = (): number => {
    // 32-bit LCG（同 Numerical Recipes 参数），只用作确定性噪声源，不需要密码学强度。
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0xffffffff
  }
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(amplitude * (nextRandom() * 2 - 1))
    view.setInt16(44 + i * 2, sample, true)
  }
  return bytes
}

export function buildMenuTestOsz(entries: Record<string, string>, audio: Uint8Array): Buffer {
  const files: Record<string, Uint8Array> = { 'audio.wav': audio }
  for (const [filename, osuText] of Object.entries(entries)) files[filename] = new TextEncoder().encode(osuText)
  return Buffer.from(zipSync(files))
}

// 修复轮 1 item 5（leader 裁定 2026-09-23）：需要一份带 `menu-background.<ext>` 的自造 `.osk`，
// 端到端证明主菜单背景真的换成了皮肤贴图（不只是 DOM 上挂了个 data-testid）。`LegacySkinLayer`
// 只按文件字节 + 扩展名判断（`getTextureUrl` 见其头注释），不要求字节是真正可解码的图片就能通过
// 「查到了这个元素」这一步；但截图验证需要浏览器真的能把它画出来做像素比对，所以这里手搓一份
// 合法的最小 PNG（不依赖任何图片处理库），而不是随便塞几个字节。

const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = PNG_CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type)
  const lengthBytes = new Uint8Array(4)
  new DataView(lengthBytes.buffer).setUint32(0, data.length, false)
  const crcInput = new Uint8Array(typeBytes.length + data.length)
  crcInput.set(typeBytes, 0)
  crcInput.set(data, typeBytes.length)
  const crcBytes = new Uint8Array(4)
  new DataView(crcBytes.buffer).setUint32(0, crc32(crcInput), false)
  const out = new Uint8Array(4 + typeBytes.length + data.length + 4)
  out.set(lengthBytes, 0)
  out.set(typeBytes, 4)
  out.set(data, 4 + typeBytes.length)
  out.set(crcBytes, 4 + typeBytes.length + data.length)
  return out
}

/** 手搓一份最小合法的纯色 PNG（8-bit RGB，`zlib` 用 Node 内建模块压缩 `IDAT`）——浏览器能真的
 *  把它解码渲染出来，供截图像素比对。`[r,g,b]` 每个分量 0..255。 */
export function buildSolidColorPng(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  const ihdrData = new Uint8Array(13)
  const ihdrView = new DataView(ihdrData.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdrData[8] = 8 // bit depth
  ihdrData[9] = 2 // colour type: truecolor RGB
  ihdrData[10] = 0 // compression
  ihdrData[11] = 0 // filter
  ihdrData[12] = 0 // interlace
  const ihdr = pngChunk('IHDR', ihdrData)

  const rowBytes = 1 + width * 3 // 1 filter-type byte + RGB per pixel
  const raw = new Uint8Array(rowBytes * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes
    raw[rowStart] = 0 // filter type 0 (none)
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3
      raw[px] = rgb[0]
      raw[px + 1] = rgb[1]
      raw[px + 2] = rgb[2]
    }
  }
  const compressed = deflateSync(Buffer.from(raw))
  const idat = pngChunk('IDAT', new Uint8Array(compressed))

  const iend = pngChunk('IEND', new Uint8Array(0))

  const out = new Uint8Array(signature.length + ihdr.length + idat.length + iend.length)
  let offset = 0
  for (const part of [signature, ihdr, idat, iend]) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** 一份只带 `menu-background.png` 的最小 `.osk`（zip）——没有 `skin.ini`（`loadOsk` 头注释：
 *  缺失时仍然成功，等价于官方"没有自定义配置"的皮肤）。 */
export function buildMenuBackgroundOsk(rgb: readonly [number, number, number] = [220, 40, 120]): Buffer {
  const png = buildSolidColorPng(8, 8, rgb)
  return Buffer.from(zipSync({ 'menu-background.png': png }))
}

/**
 * 手写 PNG 解码器（8-bit、色彩类型 2/6、非隔行——Chromium `page.screenshot()` 的固定形状），
 * 返回逐像素读取器。
 *
 * 05b 修复轮 11 为什么在这里再放一份：本仓已有 `decodePng`（`tests/helpers/skin39c-catch.ts`），
 * 但那个文件归 39c 道所有（跨道所有权表），05b 的道文件只声明拥有 `tests/helpers/menu05b.ts`
 * 与 `tests/helpers/navigation.ts`。为了避免「05b 的 spec 依赖别道可能在改的文件」这种脆弱耦合
 * （同一段反滤镜逻辑本仓已在 36b/39b/39c 各抄了一份，是既有惯例），这里照同一形状自持一份。
 * 断言纪律同 CLAUDE.md：像素断言走真实解码的截图，不读 DOM/CSS 数值。
 */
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

// d-hitch 诊断（只在 diag/d-hitch 分支，不并回）：画面切换时的单次长帧。
// 两类「切换」：
//   (a) 故事板里的场景切换：合成故事板，几组实验臂放在不同的谱面时刻（见 SB_ARMS）；
//   (b) 屏幕之间 / 游玩内的状态切换：加载页 → 游玩、开局、休息段开始与结束、暂停与继续、失败、进结算。
// 谱面全是本文件里生成的合成谱，图片在浏览器里用 OffscreenCanvas 画（PNG / JPEG），不用社区谱。
//
// 记录（每一遍「从点开始到结算 / 失败之后 3 秒」）：
//   - 自己的 rAF 计时器（不包产品的 rAF，屏幕停止要帧时也照样有帧），每帧记 rAF 时间戳与谱面时刻，状态变化记成事件；
//   - WebGL 包装：texImage2D / texSubImage2D（时刻、同步耗时、来源种类与尺寸）、compileShader / linkProgram / getProgramParameter / getShaderParameter；
//   - HTMLImageElement.decode 的起止；long-animation-frame（带脚本归因）与 longtask；
//   - trace 档另录 CDP tracing（主线程、GPU 进程、Skia 着色器）+ CPU 采样，存过滤后的切片供离线归因（tools/d-hitch/ana.mjs）。
// 冷暖：每条用例的第 1 遍是这个浏览器第一次（冷）；第 2 遍是同一页面里回到选歌页再打一遍（暖，同玩家的第二局）。
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { zipSync } from 'fflate'
import { test, expect, type Page, type Browser, type CDPSession } from '@playwright/test'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { gotoSongSelect, useRealLoaderClock } from './helpers/navigation'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'

const req = createRequire(import.meta.url)
type SourceMapConsumerCtor = new (m: unknown) => { originalPositionFor(p: { line: number; column: number }): { source: string | null; line: number | null; name: string | null } }
// 只在 trace 归因时用到；懒加载（source-map-js 不是直接依赖）。
const sourceMapConsumer = (): SourceMapConsumerCtor => (req('source-map-js') as { SourceMapConsumer: SourceMapConsumerCtor }).SourceMapConsumer
const OUT = process.env.OW_ARTIFACT_DIR ?? path.resolve('.tmp', 'd-hitch-art')
test.use({ trace: 'off', video: 'off', screenshot: 'off', viewport: { width: 1920, height: 1080 } })
// 诊断探针（349 / 350 的成对测量），每条最长 8 分钟：常规回归不跑，设 OW_HITCH_PROBE=1 才跑。
test.skip(process.env.OW_HITCH_PROBE !== '1', '诊断探针：设 OW_HITCH_PROBE=1 才跑')

// ---------- 合成图片（在页面里画） ----------
type ImgSpec = { name: string; w: number; h: number; type: 'png' | 'jpeg'; seed: number }
async function genImages(page: Page, specs: ImgSpec[]): Promise<Record<string, Buffer>> {
  const out: Record<string, Buffer> = {}
  for (const s of specs) {
    const b64 = await page.evaluate(async (s) => {
      const c = new OffscreenCanvas(s.w, s.h)
      const g = c.getContext('2d')!
      let r = (s.seed * 7919 + 17) % 233280
      const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280
      const gr = g.createLinearGradient(0, 0, s.w, s.h)
      gr.addColorStop(0, `hsl(${(s.seed * 37) % 360},70%,35%)`)
      gr.addColorStop(1, `hsl(${(s.seed * 37 + 140) % 360},70%,65%)`)
      g.fillStyle = gr
      g.fillRect(0, 0, s.w, s.h)
      for (let i = 0; i < 160; i++) {
        g.fillStyle = `hsla(${rnd() * 360},80%,${30 + rnd() * 50}%,${0.3 + rnd() * 0.7})`
        g.beginPath()
        g.arc(rnd() * s.w, rnd() * s.h, (rnd() * Math.min(s.w, s.h)) / 6, 0, 7)
        g.fill()
      }
      // 一条噪声带（1/24 高），压缩率接近真实素材，不至于全是平滑渐变
      const bandH = Math.max(1, Math.floor(s.h / 24))
      const id = g.getImageData(0, Math.floor(s.h / 2), s.w, bandH)
      for (let i = 0; i < id.data.length; i += 4) { id.data[i] = (rnd() * 255) | 0; id.data[i + 1] = (rnd() * 255) | 0; id.data[i + 2] = (rnd() * 255) | 0 }
      g.putImageData(id, 0, Math.floor(s.h / 2))
      if (s.type === 'png') g.clearRect(0, 0, s.w / 5, s.h / 5) // 留一块透明
      const blob = await c.convertToBlob({ type: `image/${s.type}`, quality: 0.9 })
      const buf = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      return btoa(bin)
    }, s)
    out[s.name] = Buffer.from(b64, 'base64')
  }
  return out
}

// ---------- 谱面 ----------
type Press = { t: number; end: number; code: string }
type MapDef = { id: string; text: string; files: Record<string, Uint8Array>; presses: Press[]; audioMs: number; arms: { t: number; label: string }[] }
const CODES4 = ['KeyD', 'KeyF', 'KeyJ', 'KeyK']
const colX = (c: number) => Math.floor(((c + 0.5) * 512) / 4)
const keyOf = (code: string) => code.slice(3).toLowerCase()

function maniaText(o: { title: string; setId: number; hp: number; notes: number[]; events: string; bg?: string }): { text: string; presses: Press[] } {
  const presses: Press[] = []
  const lines = o.notes.map((t, i) => {
    const c = i % 4
    presses.push({ t, end: t + 40, code: CODES4[c]! })
    return `${colX(c)},192,${Math.round(t)},${i === 0 ? 5 : 1},0,0:0:0:0:`
  })
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3

[Metadata]
Title:${o.title}
TitleUnicode:${o.title}
Artist:diag
ArtistUnicode:diag
Creator:diag
Version:${o.title}
Tags:
BeatmapID:0
BeatmapSetID:${o.setId}

[Difficulty]
HPDrainRate:${o.hp}
CircleSize:4
OverallDifficulty:7
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[Events]
${o.bg ? `0,0,"${o.bg}",0,0` : ''}
${o.events}
[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${lines.join('\n')}
`
  return { text, presses }
}

// (a) 故事板实验臂（谱面时刻，ms）。尺寸与总量参照本机那份带故事板的真实谱面的分布（586 张、337 MP，其中 ≥ 2 MP 的 37 张），按比例缩小到约 85 MP。
const SB_ARMS = [
  { t: 6000, label: 'i 200 个精灵共用一张 64² 贴图同帧出现' },
  { t: 10000, label: 'ii 一张 4096² PNG 单独出现' },
  { t: 14000, label: '换背景：Background 层 bgA → bgB（2560×1440 JPEG）' },
  { t: 18000, label: 'iii 12 张不同的 1920×1080 PNG 同帧出现' },
  { t: 22000, label: 'iv 第一个加法混合精灵（贴图已上传过）' },
  { t: 26000, label: 'v 已显示过的 bgA 重新出现' },
  { t: 30000, label: 'iii-b 20 张不同的 1024² JPEG 同帧出现' },
  { t: 40000, label: 'vi 6 张不同的 1920×1080 PNG 在 40 s 处第一次出现' },
]
function sbImageSpecs(): ImgSpec[] {
  const s: ImgSpec[] = [
    { name: 'bg.jpg', w: 1920, h: 1080, type: 'jpeg', seed: 1 },
    { name: 'dot.png', w: 64, h: 64, type: 'png', seed: 2 },
    { name: 'big.png', w: 4096, h: 4096, type: 'png', seed: 3 },
    { name: 'bga.jpg', w: 2560, h: 1440, type: 'jpeg', seed: 4 },
    { name: 'bgb.jpg', w: 2560, h: 1440, type: 'jpeg', seed: 5 },
  ]
  for (let i = 0; i < 12; i++) s.push({ name: `c1_${i}.png`, w: 1920, h: 1080, type: 'png', seed: 10 + i })
  for (let i = 0; i < 20; i++) s.push({ name: `c2_${i}.jpg`, w: 1024, h: 1024, type: 'jpeg', seed: 30 + i })
  for (let i = 0; i < 6; i++) s.push({ name: `l_${i}.png`, w: 1920, h: 1080, type: 'png', seed: 60 + i })
  return s
}
function sbEvents(): string {
  const L: string[] = ['//Storyboard Layer 0 (Background)']
  // 背景层：bgA 0–14000，14000 起交叉淡到 bgB；26000 bgA 再出现 2 秒（v）
  L.push('Sprite,Background,Centre,"bga.jpg",320,240', ' S,0,0,,0.3334', ' F,0,0,14000,1', ' F,0,14000,14500,1,0', ' F,0,26000,26300,0,1', ' F,0,26300,28000,1,0')
  L.push('Sprite,Background,Centre,"bgb.jpg",320,240', ' S,0,14000,,0.3334', ' F,0,14000,14500,0,1', ' F,0,14500,44000,1')
  L.push('//Storyboard Layer 3 (Foreground)')
  for (let i = 0; i < 200; i++) L.push(`Sprite,Foreground,Centre,"dot.png",${(i % 20) * 32 + 16},${Math.floor(i / 20) * 44 + 20}`, ' F,0,6000,8000,1')
  L.push('Sprite,Foreground,Centre,"big.png",320,240', ' S,0,10000,,0.1', ' F,0,10000,12000,1')
  for (let i = 0; i < 12; i++) L.push(`Sprite,Foreground,Centre,"c1_${i}.png",${(i % 4) * 160 + 80},${Math.floor(i / 4) * 160 + 80}`, ' S,0,18000,,0.08', ' F,0,18000,20000,1')
  L.push('Sprite,Foreground,Centre,"dot.png",320,240', ' S,0,22000,,3', ' F,0,22000,24000,1', ' P,0,22000,24000,A')
  for (let i = 0; i < 20; i++) L.push(`Sprite,Foreground,Centre,"c2_${i}.jpg",${(i % 5) * 128 + 64},${Math.floor(i / 5) * 120 + 60}`, ' S,0,30000,,0.1', ' F,0,30000,32000,1')
  for (let i = 0; i < 6; i++) L.push(`Sprite,Foreground,Centre,"l_${i}.png",${(i % 3) * 213 + 106},${Math.floor(i / 3) * 240 + 120}`, ' S,0,40000,,0.1', ' F,0,40000,42000,1')
  return L.join('\n') + '\n'
}

function wavBytes(ms: number): Uint8Array {
  const uri = synthSoundDataUri({ durationMs: ms, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  return Uint8Array.from(Buffer.from(uri.slice('data:audio/wav;base64,'.length), 'base64'))
}

let sbImages: Record<string, Buffer> | null = null
async function mapSb(page: Page): Promise<MapDef> {
  sbImages ??= await genImages(page, sbImageSpecs())
  const notes: number[] = []
  for (let t = 1000; t <= 44000; t += 1000) notes.push(t)
  const { text, presses } = maniaText({ title: 'dhitch sb', setId: 944401, hp: 0, notes, events: sbEvents(), bg: 'bg.jpg' })
  return { id: 'sb', text, files: Object.fromEntries(Object.entries(sbImages)), presses, audioMs: 47000, arms: SB_ARMS }
}
// (b) 不带故事板：开局、休息段 9000–15000、20000 处暂停再继续、通关进结算
async function mapB(page: Page): Promise<MapDef> {
  const imgs = await genImages(page, [{ name: 'bg.jpg', w: 1920, h: 1080, type: 'jpeg', seed: 7 }])
  const notes: number[] = []
  for (let t = 1000; t <= 8500; t += 500) notes.push(t)
  for (let t = 15500; t <= 30000; t += 500) notes.push(t)
  const { text, presses } = maniaText({ title: 'dhitch b', setId: 944402, hp: 0, notes, events: '//Break Periods\n2,9000,15000\n', bg: 'bg.jpg' })
  return { id: 'b', text, files: imgs, presses, audioMs: 33000, arms: [{ t: 9000, label: '休息段开始' }, { t: 15000, label: '休息段结束' }] }
}
// (b) 失败：HP 10，不按
async function mapFail(page: Page): Promise<MapDef> {
  const imgs = await genImages(page, [{ name: 'bg.jpg', w: 1920, h: 1080, type: 'jpeg', seed: 8 }])
  const notes: number[] = []
  for (let t = 1000; t <= 20000; t += 250) notes.push(t)
  const { text } = maniaText({ title: 'dhitch fail', setId: 944403, hp: 10, notes, events: '', bg: 'bg.jpg' })
  return { id: 'fail', text, files: imgs, presses: [], audioMs: 23000, arms: [] }
}

function buildOsz(m: MapDef): Buffer {
  const files: Record<string, Uint8Array> = { [`${m.id}.osu`]: new TextEncoder().encode(m.text), 'audio.wav': wavBytes(m.audioMs) }
  for (const [k, v] of Object.entries(m.files)) files[k] = v
  return Buffer.from(zipSync(files, { level: 0 }))
}

// ---------- 页内记录器 ----------
function installRecorder(): void {
  const w = window as any
  const R: any = { frames: [] as number[], track: [] as number[], ev: [] as [number, string][], gl: [] as number[][], glAgg: {} as Record<string, [number, number]>, decodes: [] as number[][], loaf: [] as any[], lt: [] as number[][], last: '' }
  w.__hr = R
  w.__hrReset = () => { R.dom = []; R.frames = []; R.track = []; R.ev = []; R.gl = []; R.glAgg = {}; R.decodes = []; R.loaf = []; R.lt = []; R.last = '' }
  w.__hrMark = (label: string) => { R.ev.push([performance.now(), label]); try { performance.mark('hr:' + label) } catch { /* */ } }
  const raf = window.requestAnimationFrame.bind(window)
  const tick = (ts: number) => {
    R.frames.push(ts)
    const tr = w.__owGameplayTrackTimeMs?.()
    R.track.push(typeof tr === 'number' ? tr : NaN)
    const g = document.querySelector('[data-testid="gameplay"]')
    const s = [g ? `${g.getAttribute('data-play-state')}/${g.getAttribute('data-playing-state')}` : '-', document.querySelector('[data-testid="player-loader"]') ? 'loader' : '', document.querySelector('[data-testid="results"]') ? 'results' : '', document.querySelector('[data-testid="song-select"]') ? 'select' : '', document.querySelector('[data-testid="fail-retry"]') ? 'failmenu' : '', document.querySelector('[data-testid="pause-resume"]') ? 'pausemenu' : '', document.querySelector('[data-testid="resume-countdown"]') ? 'countdown' : ''].filter(Boolean).join(' ')
    if (s !== R.last) { R.last = s; R.ev.push([ts, 'state ' + s]) }
    raf(tick)
  }
  raf(tick)
  // DOM 变化日志（只在 __hrDomOn 为真时记）：增删的元素、以及改了 class / style 的大元素（面积 > 1/4 视口），带 testid / class 与尺寸
  R.dom = [] as any[]
  const desc = (n: any) => { if (!(n instanceof Element)) return null; const r = n.getBoundingClientRect(); return `${n.tagName.toLowerCase()}${n.getAttribute('data-testid') ? '[' + n.getAttribute('data-testid') + ']' : ''}.${String(n.getAttribute('class') || '').split(' ').slice(0, 2).join('.')} ${Math.round(r.width)}x${Math.round(r.height)}` }
  const big = (n: any) => { if (!(n instanceof Element)) return false; const r = n.getBoundingClientRect(); return r.width * r.height > (innerWidth * innerHeight) / 4 }
  const startDom = () => new MutationObserver((recs) => {
    if (!w.__hrDomOn) return
    const t = performance.now()
    for (const r of recs) {
      if (r.type === 'childList') { for (const n of r.addedNodes) if (n instanceof Element && (big(n) || n.childElementCount > 3)) R.dom.push([t, '+', desc(n)]); for (const n of r.removedNodes) if (n instanceof Element && n.childElementCount > 3) R.dom.push([t, '-', `${n.tagName.toLowerCase()}[${n.getAttribute('data-testid') ?? ''}].${String(n.getAttribute('class') || '').split(' ')[0]}`]) }
      else if (big(r.target)) R.dom.push([t, '~' + r.attributeName, desc(r.target)])
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] })
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startDom); else startDom()
  // WebGL 包装
  const kindOf = (src: any): [string, number, number] => {
    if (src == null) return ['alloc', 0, 0]
    if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) return ['img', src.naturalWidth, src.naturalHeight]
    if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) return ['video', src.videoWidth, src.videoHeight]
    if (typeof HTMLCanvasElement !== 'undefined' && src instanceof HTMLCanvasElement) return ['canvas', src.width, src.height]
    if (typeof OffscreenCanvas !== 'undefined' && src instanceof OffscreenCanvas) return ['ocanvas', src.width, src.height]
    if (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap) return ['bitmap', src.width, src.height]
    if (typeof ImageData !== 'undefined' && src instanceof ImageData) return ['imagedata', src.width, src.height]
    if (ArrayBuffer.isView(src)) return ['buf', 0, 0]
    return ['other', 0, 0]
  }
  const KINDS = ['alloc', 'img', 'video', 'canvas', 'ocanvas', 'bitmap', 'imagedata', 'buf', 'other']
  const FN = ['texImage2D', 'texSubImage2D', 'compileShader', 'linkProgram', 'getProgramParameter', 'getShaderParameter', 'generateMipmap', 'readPixels', 'finish', 'getError']
  for (const proto of [window.WebGL2RenderingContext?.prototype, window.WebGLRenderingContext?.prototype]) {
    if (!proto) continue
    for (const name of FN) {
      const orig = (proto as any)[name]
      if (typeof orig !== 'function') continue
      const fi = FN.indexOf(name)
      ;(proto as any)[name] = function (this: any, ...a: any[]) {
        const t = performance.now()
        try {
          return orig.apply(this, a)
        } finally {
          const d = performance.now() - t
          if (fi <= 1) {
            const src = a[a.length - 1]
            let [k, ww, hh] = kindOf(src)
            if (k === 'buf' || k === 'alloc') { ww = a.length >= 9 ? a[fi === 0 ? 3 : 4] : 0; hh = a.length >= 9 ? a[fi === 0 ? 4 : 5] : 0 }
            if (k === 'video' && d < 2) { const ag = (R.glAgg['video'] ??= [0, 0]); ag[0]++; ag[1] += d }
            else R.gl.push([t, d, fi, KINDS.indexOf(k), ww, hh])
          } else if (d >= 0.5 || fi <= 3) R.gl.push([t, d, fi, -1, 0, 0])
          else { const ag = (R.glAgg[name] ??= [0, 0]); ag[0]++; ag[1] += d }
        }
      }
    }
  }
  const dec = HTMLImageElement.prototype.decode
  HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
    const t = performance.now()
    const rec = [t, NaN, 0]
    R.decodes.push(rec)
    return dec.call(this).then((v) => { rec[1] = performance.now(); rec[2] = this.naturalWidth * this.naturalHeight; return v }, (e) => { rec[1] = -performance.now(); throw e })
  }
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) R.loaf.push({ s: e.startTime, d: e.duration, rs: e.renderStart, sl: e.styleAndLayoutStart, blk: e.blockingDuration, scripts: (e.scripts ?? []).map((x: any) => ({ s: x.startTime, d: x.duration, inv: x.invoker, it: x.invokerType, src: String(x.sourceURL || '').split('/').pop(), fn: x.sourceFunctionName, cp: x.sourceCharPosition, fsl: x.forcedStyleAndLayoutDuration, ps: x.pauseDuration })) }) }).observe({ type: 'long-animation-frame', buffered: true })
  } catch { /* */ }
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) R.lt.push([e.startTime, e.duration]) }).observe({ type: 'longtask', buffered: true })
  } catch { /* */ }
}

async function startInput(page: Page, presses: Press[]): Promise<void> {
  if (!presses.length) return
  await page.evaluate((list) => {
    const w = window as any
    const ev = (type: string, code: string, key: string) => window.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true }))
    let i = 0, lastRaw = NaN, lastRawAt = 0
    const held: { end: number; code: string; key: string }[] = []
    clearInterval(w.__hrTimer)
    w.__hrTimer = setInterval(() => {
      const raw = w.__owGameplayTrackTimeMs?.()
      if (typeof raw !== 'number') return
      const st = document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state')
      if (st !== 'playing') { lastRaw = NaN; return }
      const nowP = performance.now()
      if (raw !== lastRaw) { lastRaw = raw; lastRawAt = nowP }
      const T = raw + Math.min(50, nowP - lastRawAt)
      while (i < list.length && list[i]!.t < T - 60) i++
      for (let h = held.length - 1; h >= 0; h--) if (T >= held[h]!.end) { ev('keyup', held[h]!.code, held[h]!.key); held.splice(h, 1) }
      while (i < list.length && T >= list[i]!.t - 4) {
        const p = list[i++]!
        ev('keydown', p.code, p.key)
        held.push({ end: p.end, code: p.code, key: p.key })
      }
    }, 2)
  }, presses.map((p) => ({ ...p, key: keyOf(p.code) })))
}

const mark = (page: Page, label: string) => page.evaluate((l) => (window as any).__hrMark(l), label)
const waitTrack = (page: Page, t: number, timeout = 120000) => page.waitForFunction((t) => ((window as any).__owGameplayTrackTimeMs?.() ?? -1e9) >= t, t, { timeout, polling: 100 })

// ---------- trace ----------
const TRACE_CATS = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', 'v8', 'blink.user_timing', 'gpu', 'disabled-by-default-gpu.service', 'disabled-by-default-skia.shaders', 'viz']
// light：只录顶层任务、GPU 进程与 Skia 资源缓存（开销小，用来数 GPU 主线程的长任务出现在哪里、清掉了什么）
const LIGHT_CATS = ['toplevel', 'blink.user_timing', 'gpu', 'disabled-by-default-gpu.service', 'disabled-by-default-skia.gpu.cache', 'gpu.memory', 'viz']
async function startTrace(page: Page, browser: Browser, file: string, light = false): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page)
  if (!light) {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 250 })
  }
  await browser.startTracing(page, { path: file, categories: light ? LIGHT_CATS : TRACE_CATS })
  if (!light) await cdp.send('Profiler.start')
  return cdp
}

// ---------- 一遍 ----------
type Flow = 'sb' | 'b' | 'fail'
async function onePass(page: Page, browser: Browser, flow: Flow, m: MapDef, kind: 'clean' | 'trace' | 'light' | 'dom', tag: string, first: boolean): Promise<void> {
  await page.evaluate(() => (window as any).__hrReset())
  if (first) {
    await page.getByTestId('osz-file-input').setInputFiles({ name: `${m.id}.osz`, mimeType: 'application/octet-stream', buffer: buildOsz(m) })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 60000 })
    await closeSongSelectMods(page)
  } else {
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 30000 })
  }
  await page.waitForTimeout(1500)
  const traceFile = path.join(OUT, `trace-${tag}.json`)
  let cdp: CDPSession | null = null
  if (kind !== 'clean') { fs.mkdirSync(OUT, { recursive: true }); cdp = await startTrace(page, browser, traceFile, kind === 'light') }
  if (kind === 'dom') await page.evaluate(() => { (window as any).__hrDomOn = true })
  const syncPerf = await page.evaluate(() => { performance.mark('hr:sync'); return performance.now() })
  await mark(page, 'click-start')
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await waitForGameplayPlaying(page, 90000)
  await mark(page, 'playing(测试侧看到)')
  await startInput(page, m.presses)
  if (flow === 'b') {
    await waitTrack(page, 20000)
    await mark(page, 'esc')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
    await page.waitForTimeout(1500)
    await mark(page, 'resume-click')
    await page.getByTestId('pause-resume').click()
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 10000 })
  }
  if (flow === 'fail') {
    await expect(page.getByTestId('fail-retry')).toBeVisible({ timeout: 60000 })
  } else {
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 120000 })
  }
  await mark(page, flow === 'fail' ? 'failmenu-visible(测试侧)' : 'results-visible(测试侧)')
  await page.waitForTimeout(3000)
  await mark(page, 'end')
  const rec = await page.evaluate(() => { const w = window as any; clearInterval(w.__hrTimer); const R = w.__hr; return { dom: R.dom, frames: R.frames, track: R.track, ev: R.ev, gl: R.gl, glAgg: R.glAgg, decodes: R.decodes, loaf: R.loaf, lt: R.lt } })
  let profile: any = null
  if (cdp) {
    if (kind === 'trace') profile = ((await cdp.send('Profiler.stop')) as any).profile
    await browser.stopTracing()
  }
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const x = gl?.getExtension('WEBGL_debug_renderer_info')
    const r = x ? gl!.getParameter(x.UNMASKED_RENDERER_WEBGL) : null
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return r as string | null
  })
  const res: any = { tag, flow, kind, first, renderer, arms: m.arms, syncPerf, rec, summary: summarize(rec, m) }
  if (kind !== 'clean') {
    res.profile = await mapProfile(page, profile)
    res.traceBytes = fs.statSync(traceFile).size
    res.traceFiltered = filterTrace(traceFile, syncPerf, rec.ev[rec.ev.length - 1]?.[0] ?? syncPerf + 120000, path.join(OUT, `trace-${tag}.f.json`))
    fs.rmSync(traceFile, { force: true })
  }
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, `hitch-${tag}.json`), JSON.stringify(res))
  // 349 断言（对着原因，软断言：一遍的失败不挡住后面的遍）。游玩段不再有故事板 / 背景的 img、bitmap 上传；
  // 加载段逐 rAF 间隔守官方预算；实验臂的最长帧不超过 2 个周期（33.4 ms）。
  if (flow === 'sb') {
    const pb: Record<string, { n: number }> = res.summary.uploads.playing.by ?? {}
    expect.soft({ img: pb.img?.n ?? 0, bitmap: pb.bitmap?.n ?? 0 }, `${tag}：游玩段的 img / bitmap 上传`).toEqual({ img: 0, bitmap: 0 })
    expect.soft(res.summary.loadIntervals.filter((x: any) => !x.ruleOk), `${tag}：加载段超出官方预算的 rAF 间隔`).toEqual([])
    for (const arm of res.summary.arms) expect.soft(arm.worstMs, `${tag}：实验臂 ${arm.label} 的最长帧`).toBeLessThanOrEqual(33.4)
  }
  console.log('[hitch]', tag, renderer, JSON.stringify(res.summary.long.map((l: any) => [l.atMs, l.dtMs, l.near])).slice(0, 3000))
  // 回到选歌页（下一遍是同一页面的第二局）
  if (flow === 'fail') await page.getByTestId('fail-quit').click()
  else await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })
}

// trace 过滤：只留同步标记之后、本遍结束之前的完整切片（dur ≥ 0.2 ms）、线程名与几类瞬时事件；原始文件删掉
function* streamEvents(file: string): Generator<any> {
  // 逐块读，按花括号深度切出 traceEvents 里的每个对象（字符串里的括号与转义跳过），不把整份读进一个字符串
  const fd = fs.openSync(file, 'r')
  const buf = Buffer.alloc(8 << 20)
  let depth = 0, inStr = false, esc = false, cur: string[] = [], start = -1
  let carry = ''
  for (;;) {
    const n = fs.readSync(fd, buf, 0, buf.length, null)
    if (n <= 0) break
    const text = carry + buf.toString('utf8', 0, n)
    // 末尾可能切断多字节字符：toString 已按 utf8 处理，残缺尾字节会成为替换符；为稳妥把最后不完整的 UTF-8 序列留到下一块
    carry = ''
    start = -1
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i)
      if (inStr) { if (esc) esc = false; else if (c === 92) esc = true; else if (c === 34) inStr = false; continue }
      if (c === 34) { inStr = true; continue }
      if (c === 123) { depth++; if (depth === 2) start = i }
      else if (c === 125) {
        if (depth === 2) { cur.push(text.slice(start === -1 ? 0 : start, i + 1)); try { yield JSON.parse(cur.join('')) } catch { /* 半截 */ } cur = []; start = -1 }
        depth--
      }
    }
    if (depth >= 2) { cur.push(text.slice(start === -1 ? 0 : start)) }
  }
  fs.closeSync(fd)
}
function filterTrace(file: string, syncPerf: number, endPerf: number, outFile: string): any {
  const size = fs.statSync(file).size
  let sync: any = null
  const threads: Record<string, string> = {}
  const procs: Record<string, string> = {}
  for (const e of streamEvents(file)) {
    if (e.name === 'hr:sync') sync = e
    if (e.ph === 'M' && e.name === 'thread_name') threads[`${e.pid}:${e.tid}`] = e.args?.name
    if (e.ph === 'M' && e.name === 'process_name') procs[e.pid] = e.args?.name
  }
  if (!sync) return { error: '没找到同步标记', rawBytes: size }
  const lo = sync.ts - 1e6, hi = sync.ts + (endPerf - syncPerf) * 1000 + 1e6
  const out: any[] = []
  const names = new Map<string, number>()
  const cacheNames = new Map<string, [number, number]>()
  for (const e of streamEvents(file)) {
    if (e.ts < lo || e.ts > hi) continue
    if (/skia/.test(e.cat ?? '')) { const v = cacheNames.get(e.name) ?? [0, 0]; v[0]++; v[1] += e.dur ?? 0; cacheNames.set(e.name, v) }
    const keepInstant = (e.ph === 'I' || e.ph === 'i' || e.ph === 'R' || e.ph === 'n') && /hr:|cache_miss|Decode|Upload|shader|Program|GC/i.test(e.name)
    if (!(e.ph === 'X' && (e.dur ?? 0) >= 200) && !keepInstant) continue
    let args: string | undefined
    if (e.args && Object.keys(e.args).length) { const s = JSON.stringify(e.args); args = s.length > 300 ? s.slice(0, 300) : s }
    out.push([e.name, e.cat, e.ph, e.ts, e.dur ?? 0, e.pid, e.tid, args])
    names.set(e.name, (names.get(e.name) ?? 0) + 1)
  }
  fs.writeFileSync(outFile, JSON.stringify({ sync: { ts: sync.ts, perf: syncPerf }, threads, procs, events: out }))
  return { rawBytes: size, kept: out.length, file: path.basename(outFile), topNames: [...names.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40), skiaNames: [...cacheNames.entries()].sort((a, b) => b[1][1] - a[1][1]).slice(0, 40) }
}

// CPU 采样：节点映射到源码（sourcemap），只留节点表与样本，离线分析
async function mapProfile(page: Page, profile: any): Promise<any> {
  if (!profile) return null
  const maps = new Map<string, any>()
  for (const n of profile.nodes) {
    const url = n.callFrame.url
    if (!/\/assets\/.*\.js$/.test(url) || maps.has(url)) continue
    const r = await page.request.get(`${url}.map`).catch(() => null)
    // 349：预览服务器对不存在的 .map 回的是 index.html（不是 JSON）：这时跳过映射，不挡住 trace 的过滤（验收只用 trace 的标记与上传，不用 CPU 映射）。
    const json = r && r.ok() ? await r.json().catch(() => null) : null
    maps.set(url, json ? new (sourceMapConsumer())(json) : null)
  }
  const short = (s: string | null) => (s ? s.replace(/\\/g, '/').replace(/^.*?node_modules\//, 'nm/').replace(/^.*?\bsrc\//, 'src/') : null)
  const nodes = profile.nodes.map((n: any) => {
    const c = n.callFrame
    const m = maps.get(c.url)
    const p = m && c.lineNumber >= 0 ? m.originalPositionFor({ line: c.lineNumber + 1, column: Math.max(0, c.columnNumber) }) : null
    return { id: n.id, parent: 0, children: n.children ?? [], fn: c.functionName || p?.name || '', src: p?.source ? `${short(p.source)}:${p.line}` : c.url ? String(c.url).split('/').pop() + ':' + c.lineNumber : '(native)' }
  })
  return { startTime: profile.startTime, endTime: profile.endTime, nodes, samples: profile.samples, timeDeltas: profile.timeDeltas }
}

function summarize(rec: any, m: MapDef) {
  const f: number[] = rec.frames
  const iv: number[] = []
  for (let i = 1; i < f.length; i++) iv.push(f[i]! - f[i - 1]!)
  const sorted = [...iv].sort((a, b) => a - b)
  const period = sorted[Math.floor(sorted.length * 0.1)] ?? 16.7
  const click = rec.ev.find((e: any) => e[1] === 'click-start')?.[0] ?? f[0]
  const evs: [number, string][] = rec.ev
  const near = (t: number) => {
    let best: [number, string] | null = null
    for (const e of evs) if (e[0] <= t + 5 && (!best || e[0] > best[0])) best = e
    return best ? `${best[1]} +${(t - best[0]).toFixed(0)}ms` : null
  }
  const long: any[] = []
  for (let i = 1; i < f.length; i++) {
    const dt = f[i]! - f[i - 1]!
    if (dt <= 33.4) continue
    const a = f[i - 1]!, b = f[i]!
    const gl = rec.gl.filter((g: number[]) => g[0] >= a - 2 && g[0] < b)
    const up = gl.filter((g: number[]) => g[2] <= 1)
    const comp = gl.filter((g: number[]) => g[2] >= 2 && g[2] <= 5)
    const loaf = rec.loaf.filter((l: any) => l.s < b && l.s + l.d > a).map((l: any) => ({ d: +l.d.toFixed(1), blk: l.blk, renderMs: l.rs ? +(l.s + l.d - l.rs).toFixed(1) : null, styleLayoutMs: l.sl ? +(l.s + l.d - l.sl).toFixed(1) : null, scripts: l.scripts.sort((x: any, y: any) => y.d - x.d).slice(0, 4).map((s: any) => `${s.it}:${s.inv} ${s.fn}@${s.src}:${s.cp} ${s.d.toFixed(0)}ms fsl=${(s.fsl ?? 0).toFixed(0)}`) }))
    long.push({
      atMs: +(a - click).toFixed(0), dtMs: +dt.toFixed(1), track: Number.isFinite(rec.track[i - 1]) ? +rec.track[i - 1].toFixed(0) : null, near: near(a),
      uploads: up.length ? { n: up.length, ms: +up.reduce((s: number, g: number[]) => s + g[1], 0).toFixed(1), mp: +(up.reduce((s: number, g: number[]) => s + g[4] * g[5], 0) / 1e6).toFixed(2), max: up.sort((x: number[], y: number[]) => y[1] - x[1]).slice(0, 4).map((g: number[]) => `${['tex', 'sub'][g[2]]}:${['alloc', 'img', 'video', 'canvas', 'ocanvas', 'bitmap', 'imagedata', 'buf', 'other'][g[3]]} ${g[4]}x${g[5]} ${g[1].toFixed(1)}ms`) } : null,
      compile: comp.length ? { n: comp.length, ms: +comp.reduce((s: number, g: number[]) => s + g[1], 0).toFixed(1) } : null,
      loaf,
    })
  }
  // 实验臂：谱面时刻越过 T 的那一帧附近（T−50 … T+400 谱面 ms）的最长间隔
  const arms = m.arms.map((arm) => {
    let worst = 0, at = -1
    for (let i = 1; i < f.length; i++) {
      const tr = rec.track[i - 1]
      if (!Number.isFinite(tr) || tr < arm.t - 50 || tr > arm.t + 400) continue
      if (f[i]! - f[i - 1]! > worst) { worst = f[i]! - f[i - 1]!; at = i }
    }
    const a = at > 0 ? f[at - 1]! : 0, b = at > 0 ? f[at]! : 0
    const up = rec.gl.filter((g: number[]) => g[2] <= 1 && g[0] >= a - 2 && g[0] < b)
    return { ...arm, worstMs: +worst.toFixed(1), uploadsInWorst: up.length, uploadMs: +up.reduce((s: number, g: number[]) => s + g[1], 0).toFixed(1), uploadMP: +(up.reduce((s: number, g: number[]) => s + g[4] * g[5], 0) / 1e6).toFixed(2) }
  })
  // 上传总账：按阶段（点开始 → playing 之前 = 加载期；之后 = 游玩中）
  const playingAt = evs.find((e) => /^state playing/.test(e[1]))?.[0] ?? Infinity
  const ups = rec.gl.filter((g: number[]) => g[2] <= 1)
  const KIND_NAMES = ['alloc', 'img', 'video', 'canvas', 'ocanvas', 'bitmap', 'imagedata', 'buf', 'other']
  // 349：按种类分桶（img / bitmap 是故事板与背景的来源；alloc 是 RT 的空分配，video 另计）
  const phase = (lo: number, hi: number) => {
    const u = ups.filter((g: number[]) => g[0] >= lo && g[0] < hi)
    const by: Record<string, { n: number; mp: number; ms: number }> = {}
    for (const g of u) {
      const k = KIND_NAMES[g[3]] ?? '?'
      const e = (by[k] ??= { n: 0, mp: 0, ms: 0 })
      e.n++
      e.mp += (g[4] * g[5]) / 1e6
      e.ms += g[1]
    }
    for (const e of Object.values(by)) { e.mp = +e.mp.toFixed(2); e.ms = +e.ms.toFixed(1) }
    return { n: u.length, ms: +u.reduce((s: number, g: number[]) => s + g[1], 0).toFixed(1), mp: +(u.reduce((s: number, g: number[]) => s + g[4] * g[5], 0) / 1e6).toFixed(2), by }
  }
  // 349：加载段逐 rAF 间隔的 img / bitmap 上传，对着官方规则：要么只传了 1 张，要么除最后一张外累计 ≤ 2 MP（Renderer.cs:278-295）。
  const loadIntervals: any[] = []
  for (let i = 1; i < f.length; i++) {
    const a = f[i - 1]!, b = f[i]!
    if (a >= playingAt) break
    const u = ups.filter((g: number[]) => g[0] >= a - 2 && g[0] < b && (g[3] === 1 || g[3] === 5))
    if (u.length === 0) continue
    const mps = u.map((g: number[]) => (g[4] * g[5]) / 1e6)
    const before = mps.slice(0, -1).reduce((s: number, x: number) => s + x, 0)
    loadIntervals.push({ atMs: +(a - click).toFixed(0), n: u.length, mp: +mps.reduce((s: number, x: number) => s + x, 0).toFixed(2), maxMs: +Math.max(...u.map((g: number[]) => g[1])).toFixed(1), ruleOk: u.length === 1 || before <= 2.097152 })
  }
  return {
    periodMs: +period.toFixed(2), frames: f.length, long, arms,
    loadingMs: +(playingAt - click).toFixed(0), loadIntervals,
    uploads: { loading: phase(click, playingAt), playing: phase(playingAt, Infinity) },
    events: evs.map((e) => [+(e[0] - click).toFixed(0), e[1]]),
    decodes: { n: rec.decodes.length, maxMs: rec.decodes.length ? +Math.max(...rec.decodes.map((d: number[]) => Math.abs(d[1]) - d[0])).toFixed(1) : null },
    glAgg: rec.glAgg,
  }
}

async function run(page: Page, browser: Browser, flow: Flow, kinds: ('clean' | 'trace' | 'light' | 'dom')[], tag: string): Promise<void> {
  fs.mkdirSync(OUT, { recursive: true })
  useRealLoaderClock(page)
  await page.addInitScript(installRecorder)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('about:blank')
  const m = flow === 'sb' ? await mapSb(page) : flow === 'b' ? await mapB(page) : await mapFail(page)
  await gotoSongSelect(page)
  for (let k = 0; k < kinds.length; k++) await onePass(page, browser, flow, m, kinds[k]!, `${tag}-p${k + 1}-${kinds[k]}`, k === 0)
  expect(errors.filter((e) => !/ResizeObserver/.test(e))).toEqual([])
}

test('hitch sb cc', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'sb', ['clean', 'clean'], `sb-cc-${process.pid}`) })
test('hitch sb ct', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'sb', ['clean', 'trace'], `sb-ct-${process.pid}`) })
test('hitch sb t', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'sb', ['trace'], `sb-t-${process.pid}`) })
test('hitch b cc', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'b', ['clean', 'clean'], `b-cc-${process.pid}`) })
test('hitch b ct', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'b', ['clean', 'trace'], `b-ct-${process.pid}`) })
test('hitch fail cc', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'fail', ['clean', 'clean'], `fail-cc-${process.pid}`) })
test('hitch fail ct', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'fail', ['clean', 'trace'], `fail-ct-${process.pid}`) })

// ---------- 微基准：同一张图，不同来源 / 解码时机的 texImage2D 同步耗时（验证原因与修法的机制） ----------
// 每种情形用新的 blob（避免浏览器复用上一次的解码），记 texImage2D 的同步耗时与随后 1 像素 readPixels（等 GPU 做完）的耗时。
test('hitch b ll', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'b', ['light', 'light'], `b-ll-${process.pid}`) })
test('hitch sb ll', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'sb', ['light', 'light'], `sb-ll-${process.pid}`) })
test('hitch fail ll', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'fail', ['light', 'light'], `fail-ll-${process.pid}`) })

test('hitch b dd', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'b', ['dom', 'dom'], `b-dd-${process.pid}`) })
test('hitch fail dd', async ({ page, browser }) => { test.setTimeout(480000); await run(page, browser, 'fail', ['dom', 'dom'], `fail-dd-${process.pid}`) })

test('hitch micro', async ({ page }) => {
  test.setTimeout(300000)
  await page.goto('about:blank')
  const imgs = await genImages(page, [
    { name: 'p1080.png', w: 1920, h: 1080, type: 'png', seed: 101 },
    { name: 'j1080.jpg', w: 1920, h: 1080, type: 'jpeg', seed: 102 },
    { name: 'p4096.png', w: 4096, h: 4096, type: 'png', seed: 103 },
  ])
  const filler = await genImages(page, Array.from({ length: 24 }, (_, i) => ({ name: `f${i}.png`, w: 1920, h: 1080, type: 'png' as const, seed: 200 + i })))
  const res = await page.evaluate(async ({ imgs, filler }) => {
    const toBlob = (b64: string, type: string) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }) }
    const cv = document.createElement('canvas')
    cv.width = 64; cv.height = 64
    document.body.appendChild(cv)
    const gl = cv.getContext('webgl2', { antialias: false, premultipliedAlpha: true })!
    const px = new Uint8Array(4)
    const fb = gl.createFramebuffer()
    const upload = (src: TexImageSource, premul: boolean, csNone: boolean) => {
      const tex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premul)
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, csNone ? gl.NONE : gl.BROWSER_DEFAULT_WEBGL)
      const t0 = performance.now()
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
      const t1 = performance.now()
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
      const t2 = performance.now()
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.deleteTexture(tex)
      return { cpu: +(t1 - t0).toFixed(1), gpuWait: +(t2 - t1).toFixed(1) }
    }
    const decodeImg = async (blob: Blob) => { const img = new Image(); img.src = URL.createObjectURL(blob); const t = performance.now(); await img.decode(); return { img, decodeMs: +(performance.now() - t).toFixed(1) } }
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const out: any[] = []
    for (const [name, b64] of Object.entries(imgs)) {
      const type = name.endsWith('.png') ? 'image/png' : 'image/jpeg'
      for (let rep = 0; rep < 3; rep++) {
        // A：img.decode() 之后立刻上传，Pixi 的设置（预乘 = true，色彩空间 = 浏览器默认）
        { const { img, decodeMs } = await decodeImg(toBlob(b64, type)); out.push({ name, rep, case: 'A img 刚解码 premul', decodeMs, ...upload(img, true, false) }) }
        // A2：同一个 img 第二次上传（缓存命中的上限）
        { const { img } = await decodeImg(toBlob(b64, type)); upload(img, true, false); out.push({ name, rep, case: 'A2 同一 img 第二次上传', ...upload(img, true, false) }) }
        // B：不预乘
        { const { img } = await decodeImg(toBlob(b64, type)); out.push({ name, rep, case: 'B img 刚解码 不预乘', ...upload(img, false, false) }) }
        // C：解码后等 4 秒再上传
        { const { img } = await decodeImg(toBlob(b64, type)); await sleep(4000); out.push({ name, rep, case: 'C img 解码后等 4 s', ...upload(img, true, false) }) }
        // D：解码后又解码 24 张 1080p（约 200 MB 解码数据）再上传
        { const { img } = await decodeImg(toBlob(b64, type)); const keep: HTMLImageElement[] = []; for (const f of Object.values(filler)) keep.push((await decodeImg(toBlob(f, 'image/png'))).img); out.push({ name, rep, case: 'D img 解码后再解 24 张 1080p', ...upload(img, true, false) }); keep.length = 0 }
        // E：createImageBitmap（预乘、不做色彩转换），上传 ImageBitmap
        { const t = performance.now(); const bmp = await createImageBitmap(toBlob(b64, type), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' }); const decodeMs = +(performance.now() - t).toFixed(1); out.push({ name, rep, case: 'E ImageBitmap', decodeMs, ...upload(bmp, false, true) }); bmp.close() }
        // F：ImageBitmap，解码后又解 24 张再上传
        { const bmp = await createImageBitmap(toBlob(b64, type), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' }); const keep: ImageBitmap[] = []; for (const f of Object.values(filler)) keep.push(await createImageBitmap(toBlob(f, 'image/png'))); out.push({ name, rep, case: 'F ImageBitmap 再解 24 张', ...upload(bmp, false, true) }); for (const k of keep) k.close(); bmp.close() }
      }
    }
    return out
  }, { imgs: Object.fromEntries(Object.entries(imgs).map(([k, v]) => [k, v.toString('base64')])), filler: Object.fromEntries(Object.entries(filler).map(([k, v]) => [k, v.toString('base64')])) })
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, 'hitch-micro.json'), JSON.stringify(res))
  for (const r of res) console.log('[micro]', JSON.stringify(r))
})

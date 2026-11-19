// 263：合成重库夹具（自造，不含真实谱面）——六个谱面集、23 个难度，每集一张 1920×1080 的「照片感」背景（渐变 + 低频色块 + 细噪声，PNG）。
// `tests/263-songselect-dpr15-scroll.spec.ts` 与 263 的截图脚本共用（截图脚本由 Node 直接加载，所以这里的相对导入带 `.ts` 扩展名）。
import { zipSync } from 'fflate'
import { toneWav } from './menu05b.ts'
import { buildPng } from './pngTools.ts'

function photoPng(seed: number): Buffer {
  let s = seed >>> 0
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  const W = 1920
  const H = 1080
  const blobs = Array.from({ length: 8 }, () => ({ x: rnd() * W, y: rnd() * H, r: 150 + rnd() * 400, c: [rnd() * 255, rnd() * 255, rnd() * 255] as const }))
  return buildPng(W, H, (x, y) => {
    let r = (x / W) * 90 + 30
    let g = (y / H) * 80 + 20
    let b = 60
    for (const k of blobs) {
      const w = Math.exp(-((x - k.x) ** 2 + (y - k.y) ** 2) / (k.r * k.r))
      r += k.c[0] * w * 0.6
      g += k.c[1] * w * 0.6
      b += k.c[2] * w * 0.6
    }
    const n = (rnd() - 0.5) * 24
    const c = (v: number): number => Math.max(0, Math.min(255, v + n)) | 0
    return [c(r), c(g), c(b), 255]
  })
}

function osuText(setId: number, title: string, artist: string, version: string, od: number, objects: number): string {
  const lines: string[] = []
  for (let i = 0; i < objects; i++) lines.push(`${(i * 97) % 512},${(i * 53) % 384},${2000 + i * 180},1,0,0:0:0:0:`)
  return [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    'PreviewTime: 1000',
    'Mode: 0',
    '',
    '[Metadata]',
    `Title:${title}`,
    `TitleUnicode:${title}`,
    `Artist:${artist}`,
    `ArtistUnicode:${artist}`,
    'Creator:c-perf2 mapper',
    `Version:${version}`,
    'Source:Synthetic Heavy Library',
    'Tags:synthetic heavy compositing library fixture',
    'BeatmapID:0',
    `BeatmapSetID:${setId}`,
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:4',
    `OverallDifficulty:${od}`,
    `ApproachRate:${Math.min(10, od + 1)}`,
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[Events]',
    '0,0,"bg.png",0,0',
    '',
    '[TimingPoints]',
    '0,400,4,2,0,50,1,0',
    '',
    '[HitObjects]',
    ...lines,
    '',
  ].join('\n')
}

export const SETS = [
  { diffs: 1, title: 'Hope and Fate (Extended Mix)', artist: 'Synthetic Artist A' },
  { diffs: 8, title: 'Under the Scarlet Sky pt.2 (Instrumental)', artist: 'Synthetic Corporation' },
  { diffs: 2, title: 'iL', artist: 'Synthetic Ice' },
  { diffs: 4, title: 'The End of Everything We Knew', artist: 'Synthetic Gutter' },
  { diffs: 1, title: 'Download Remix', artist: 'Synthetic RainB' },
  { diffs: 6, title: 'Yuuaku no Inori - Anima immortalis est.', artist: 'Synthetic Circus' },
]
const NAMES = ['Easy', 'Normal', 'Hard', 'Insane', 'Expert', 'Extra', 'Lunatic', 'Ultimate']

export function heavyLibrary(): Array<{ name: string; mimeType: string; buffer: Buffer }> {
  const audio = toneWav(60)
  return SETS.map((s, i) => {
    const setId = 2630101 + i
    const files: Record<string, Uint8Array> = { 'audio.wav': audio, 'bg.png': new Uint8Array(photoPng(263 + i * 7)) }
    for (let d = 0; d < s.diffs; d++) files[`${s.artist} - ${s.title} (c-perf2) [${NAMES[d]}].osu`] = new TextEncoder().encode(osuText(setId, s.title, s.artist, NAMES[d]!, 2 + d, 40 + d * 30))
    return { name: `${setId}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files, { level: 1 })) }
  })
}


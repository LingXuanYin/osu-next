#!/usr/bin/env node
// 渠道构建（小红书小工具、Reddit Devvit）的内置谱面生成器。
//
// 输入：OutFox Serenity Volume 2.5 的《Halcyon》歌曲目录（.ssc / .tja / .opus / background.jpg / license.txt），
//   来源 https://github.com/TeamRizu/OutFox-Serenity ，钉在提交 e92f5439。不给目录时自动下载到 `.tmp/channel-src-halcyon/`。
// 输出：`.tmp/channel-bundled/` 下的 `bundled-audio.mp3`（重编码的音频）与 `bundled-charts.osz`（不含音频的谱面包：全部 .osu + 背景图）。
//   本仓不提交谱面与音频（CLAUDE.md「素材版权边界」），所以产物在 .tmp 里、由 `npm run build:rednote|build:devvit` 先生成。
//   运行时把两者拼回一个完整的 .osz 走正常导入（见 src/channel/bundledBeatmap.ts）。
//
// 谱面来源与授权（歌曲目录里的 license.txt 与 OutFox Serenity 贡献指南）：
//   - 音乐：Halcyon © 2022 Akako Hinami，CC BY-SA 4.0。本包内为截取不变、重编码为 mp3 的版本。
//   - 背景：Graphics by Lirodon，CC BY-SA 4.0，本包内缩小为 960×540 的 jpg。
//   - mania 谱：原 .ssc 谱面（4 键：Rippy Ripster、Daniel Rotwind；8 键 dance-double：Marukomuru、PCBoyGames），
//     OutFox Serenity 谱面统一 CC BY 4.0，本脚本转成 .osu。
//   - taiko 谱：原 .tja 谱面（OpenTaiko Team (bol)），同上，转成 .osu。
//   - osu!standard / osu!catch 谱：本脚本按上述 mania 谱的打点时间自动排布生成（改编自上述谱面）。
//   - 同步：.ssc 与 .tja 各按原谱的 OFFSET；2026-12-06 用起音检测对过音频，两者偏差都在 ±15 ms 内，不做调整。
//
// 用法：node tools/channels/make-bundled-beatmap.mjs [歌曲目录]
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { zipSync, strToU8 } from 'fflate'

const repoRoot = resolve(import.meta.dirname, '../..')
const outDir = join(repoRoot, '.tmp/channel-bundled')
const UPSTREAM =
  'https://raw.githubusercontent.com/TeamRizu/OutFox-Serenity/e92f5439f563285dbf26399a88d4b2ada5c46247/OutFox%20Serenity%20Volume%202.5/Akako%20Hinami%20-%20Halcyon/'
const SOURCES = { 'Halcyon.ssc': 'Halcyon.ssc', 'Halcyon.tja': 'Halcyon.tja', 'Halcyon.opus': 'Halcyon.opus', 'background.jpg': 'background.jpg', 'license.txt': 'license.txt' }

function ensureSources(dir) {
  mkdirSync(dir, { recursive: true })
  for (const [local, remote] of Object.entries(SOURCES)) {
    const target = join(dir, local)
    if (existsSync(target)) continue
    execFileSync('curl', ['-sSfL', '--retry', '2', '-o', target, UPSTREAM + remote], { stdio: 'inherit' })
  }
  return dir
}
const srcDir = process.argv[2] ? resolve(process.argv[2]) : ensureSources(join(repoRoot, '.tmp/channel-src-halcyon'))
const AUDIO = 'audio.mp3'
const BG = 'bg.jpg'
const PREVIEW_MS = 48000 // .ssc 的 SAMPLESTART

// ---------- 时间轴（.ssc 全曲共用一份 BPM 表；.tja 自带 BPM 与小节） ----------
const ssc = readFileSync(join(srcDir, 'Halcyon.ssc'), 'utf8').replace(/^\uFEFF/, '')
const tag = (text, name) => {
  const m = new RegExp(`#${name}:([^;]*);`).exec(text)
  return m ? m[1].trim() : ''
}
const OFFSET_MS = -parseFloat(tag(ssc, 'OFFSET')) * 1000 // 第 0 拍的时刻
const BPMS = tag(ssc, 'BPMS')
  .split(',')
  .map((p) => p.split('=').map(Number))
  .map(([beat, bpm]) => ({ beat, bpm }))
const SIGS = tag(ssc, 'TIMESIGNATURES')
  .split(',')
  .map((p) => p.split('=').map(Number))
  .map(([beat, num]) => ({ beat, num }))

function beatToMs(beat) {
  let t = OFFSET_MS
  for (let i = 0; i < BPMS.length; i++) {
    const seg = BPMS[i]
    const end = i + 1 < BPMS.length ? BPMS[i + 1].beat : Infinity
    if (beat <= seg.beat) break
    t += ((Math.min(beat, end) - seg.beat) * 60000) / seg.bpm
  }
  return t
}
const beatLengthAt = (ms) => {
  let bl = 60000 / BPMS[0].bpm
  for (const p of BPMS) if (beatToMs(p.beat) <= ms + 1) bl = 60000 / p.bpm
  return bl
}

// 红线：每个 BPM / 拍号变化一条。
function sscTimingPoints() {
  const beats = [...new Set([...BPMS.map((b) => b.beat), ...SIGS.map((s) => s.beat)])].sort((a, b) => a - b)
  return beats.map((beat) => {
    const bpm = [...BPMS].reverse().find((b) => b.beat <= beat).bpm
    const num = [...SIGS].reverse().find((s) => s.beat <= beat)?.num ?? 4
    return `${Math.round(beatToMs(beat))},${(60000 / bpm).toFixed(12)},${num},2,1,60,1,0`
  })
}

// ---------- .ssc 谱面 ----------
function parseSscCharts() {
  const blocks = ssc.split('#NOTEDATA:;').slice(1)
  return blocks.map((b) => ({
    stepsType: tag(b, 'STEPSTYPE'),
    difficulty: tag(b, 'DIFFICULTY'),
    meter: Number(tag(b, 'METER')),
    credit: tag(b, 'CREDIT'),
    chartName: tag(b, 'CHARTNAME'),
    notes: tag(b, 'NOTES'),
  }))
}

/** 返回 { notes: [{ col, startMs, endMs? }] }。 */
function sscNotes(noteData, keys) {
  const measures = noteData
    .split(',')
    .map((m) =>
      m
        .split('\n')
        .map((l) => l.replace(/\/\/.*$/, '').trim())
        .filter((l) => l.length === keys),
    )
  const out = []
  const open = new Map()
  measures.forEach((rows, mi) => {
    rows.forEach((row, ri) => {
      const beat = mi * 4 + (ri * 4) / rows.length
      const ms = beatToMs(beat)
      for (let col = 0; col < keys; col++) {
        const c = row[col]
        if (c === '1' || c === 'L') out.push({ col, startMs: ms })
        else if (c === '2' || c === '4') {
          const n = { col, startMs: ms }
          out.push(n)
          open.set(col, n)
        } else if (c === '3') {
          const n = open.get(col)
          if (n) n.endMs = ms
          open.delete(col)
        }
      }
    })
  })
  return out.sort((a, b) => a.startMs - b.startMs || a.col - b.col)
}

// ---------- .tja 谱面 ----------
function parseTja() {
  const text = readFileSync(join(srcDir, 'Halcyon.tja'), 'utf8').replace(/^﻿/, '')
  const header = (name) => (new RegExp(`^${name}:(.*)$`, 'm').exec(text) ?? [])[1]?.trim()
  const startBpm = Number(header('BPM'))
  const startMs = -Number(header('OFFSET')) * 1000
  const courses = []
  let course = null
  for (const block of text.split(/^COURSE:/m).slice(1)) {
    const name = block.split('\n')[0].trim()
    const level = Number((/^LEVEL:(.*)$/m.exec(block) ?? [])[1])
    const designer = (/^NOTESDESIGNER\d:(.*)$/m.exec(block) ?? [])[1]?.trim() || header('MAKER')
    const body = block.split('#START')[1].split('#END')[0]
    course = { name, level, designer, startMs, startBpm, notes: [], kiai: [] }
    let bpm = startBpm
    let measureBeats = 4
    let t = startMs
    let tokens = [] // 一个小节内的 { note } / { bpm } / { measure } / { gogo }
    let rollStart = null
    const flush = () => {
      const count = tokens.filter((x) => 'note' in x).length
      if (count === 0) {
        for (const x of tokens) if ('bpm' in x) bpm = x.bpm
        t += (measureBeats * 60000) / bpm
      } else {
        for (const x of tokens) {
          if ('bpm' in x) bpm = x.bpm
          else if ('gogo' in x) course.kiai.push({ ms: t, on: x.gogo, bl: 60000 / bpm })
          else {
            const n = x.note
            if (n >= '1' && n <= '4') course.notes.push({ ms: t, kind: n })
            else if (n === '5' || n === '6' || n === '7') rollStart = { ms: t, kind: n }
            else if (n === '8' && rollStart) {
              course.notes.push({ ms: rollStart.ms, endMs: t, kind: rollStart.kind })
              rollStart = null
            }
            t += (measureBeats * 60000) / bpm / count
          }
        }
      }
      tokens = []
    }
    for (const raw of body.split('\n')) {
      const line = raw.replace(/\/\/.*$/, '').trim()
      if (!line) continue
      if (line.startsWith('#')) {
        const [cmd, arg] = line.split(/\s+/)
        // 拍号只在小节开头生效；BPM 变化可以在小节中间。
        if (cmd === '#MEASURE') {
          const [a, b] = arg.split('/').map(Number)
          measureBeats = (4 * a) / b
        } else if (cmd === '#BPMCHANGE') tokens.push({ bpm: Number(arg) })
        else if (cmd === '#GOGOSTART') tokens.push({ gogo: true })
        else if (cmd === '#GOGOEND') tokens.push({ gogo: false })
        continue
      }
      for (const ch of line) {
        if (ch === ',') flush()
        else if (/[0-9]/.test(ch)) tokens.push({ note: ch })
      }
    }
    courses.push(course)
  }
  return courses
}

// ---------- .osu 写出 ----------
function osuFile({ mode, version, creator, difficulty, timing, objects, extraTags = '' }) {
  return [
    'osu file format v14',
    '',
    '[General]',
    `AudioFilename: ${AUDIO}`,
    'AudioLeadIn: 0',
    `PreviewTime: ${PREVIEW_MS}`,
    'Countdown: 0',
    'SampleSet: Soft',
    'StackLeniency: 0.7',
    `Mode: ${mode}`,
    'LetterboxInBreaks: 0',
    'WidescreenStoryboard: 1',
    '',
    '[Editor]',
    'DistanceSpacing: 1',
    'BeatDivisor: 4',
    'GridSize: 16',
    'TimelineZoom: 1',
    '',
    '[Metadata]',
    'Title:Halcyon',
    'TitleUnicode:Halcyon',
    'Artist:Akako Hinami',
    'ArtistUnicode:Akako Hinami',
    `Creator:${creator}`,
    `Version:${version}`,
    'Source:OutFox Serenity Volume 2.5',
    `Tags:outfox serenity happy hardcore funkot cc-by-sa lirodon ${extraTags}`.trim(),
    'BeatmapID:0',
    'BeatmapSetID:-1',
    '',
    '[Difficulty]',
    `HPDrainRate:${difficulty.hp}`,
    `CircleSize:${difficulty.cs}`,
    `OverallDifficulty:${difficulty.od}`,
    `ApproachRate:${difficulty.ar}`,
    `SliderMultiplier:${difficulty.sm}`,
    'SliderTickRate:1',
    '',
    '[Events]',
    '//Background and Video events',
    `0,0,"${BG}",0,0`,
    '//Break Periods',
    '//Storyboard Layer 0 (Background)',
    '//Storyboard Layer 1 (Fail)',
    '//Storyboard Layer 2 (Pass)',
    '//Storyboard Layer 3 (Foreground)',
    '//Storyboard Sound Samples',
    '',
    '[TimingPoints]',
    ...timing,
    '',
    '',
    '[HitObjects]',
    ...objects,
    '',
  ].join('\r\n')
}

const r = Math.round
const files = {}
const safe = (s) => s.replace(/[^A-Za-z0-9 ()\-]/g, '').trim()
const addOsu = (spec) => {
  files[`Akako Hinami - Halcyon (${safe(spec.creator)}) [${safe(spec.version)}].osu`] = strToU8(osuFile(spec))
}

// mania：4K（dance-single）、8K（dance-double，两块 4 向踏板）。
const KEYS = { 'dance-single': 4, 'dance-double': 8 }
const ODS = { Beginner: 5, Easy: 6, Medium: 7, Hard: 8, Challenge: 8.5, Edit: 5 }
const charts = parseSscCharts().filter((c) => c.stepsType in KEYS)
const maniaByKey = {}
for (const c of charts) {
  const keys = KEYS[c.stepsType]
  const notes = sscNotes(c.notes, keys)
  ;(maniaByKey[`${keys}:${c.difficulty}:${c.meter}`] = notes), (notes.credit = c.credit)
  // 谱面名与作者同名时不重复；同一档难度有两张（8K Easy 8 / 9）时靠等级区分。
  const label = c.chartName && c.chartName !== c.credit ? ` ${c.chartName}` : ''
  addOsu({
    mode: 3,
    version: `${keys}K ${c.difficulty} Lv.${c.meter}${label} (${c.credit})`,
    creator: c.credit,
    difficulty: { hp: 7, cs: keys, od: ODS[c.difficulty] ?? 7, ar: 5, sm: 1.4 },
    timing: sscTimingPoints(),
    objects: notes.map((n) => {
      const x = Math.floor(((n.col + 0.5) * 512) / keys)
      return n.endMs !== undefined && n.endMs > n.startMs
        ? `${x},192,${r(n.startMs)},128,0,${r(n.endMs)}:0:0:0:0:`
        : `${x},192,${r(n.startMs)},1,0,0:0:0:0:`
    }),
    extraTags: 'mania',
  })
}

// taiko：.tja 原谱。
for (const c of parseTja()) {
  // 红线照 .tja 自己的起点与 BPM（与 .ssc 的 OFFSET 差约 17 ms，各按原谱）。
  const timing = [`${r(c.startMs)},${(60000 / c.startBpm).toFixed(12)},4,2,1,60,1,0`]
  for (const k of c.kiai) timing.push(`${r(k.ms)},-100,4,2,1,60,0,${k.on ? 1 : 0}`)
  timing.sort((a, b) => Number(a.split(',')[0]) - Number(b.split(',')[0]) || (a.split(',')[6] === '1' ? -1 : 1))
  const objects = c.notes.map((n) => {
    if (n.endMs !== undefined) {
      if (n.kind === '7') return `256,192,${r(n.ms)},12,0,${r(n.endMs)},0:0:0:0:`
      const len = ((n.endMs - n.ms) * 1.4 * 100) / beatLengthAt(n.ms)
      return `256,192,${r(n.ms)},2,${n.kind === '6' ? 4 : 0},L|${r(256 + len)}:192,1,${len.toFixed(2)}`
    }
    const hs = { 1: 0, 2: 8, 3: 4, 4: 12 }[n.kind]
    return `256,192,${r(n.ms)},1,${hs},0:0:0:0:`
  })
  addOsu({
    mode: 1,
    version: `Taiko ${c.name} (${c.designer})`,
    creator: c.designer,
    difficulty: { hp: 6, cs: 5, od: { Easy: 3, Normal: 4, Hard: 5, Oni: 6 }[c.name] ?? 5, ar: 5, sm: 1.4 },
    timing,
    objects,
    extraTags: 'taiko tja',
  })
}

// osu!standard / catch：按 4K 谱的打点自动排布。同一时刻的多押并成一个物件，长押 ≥ 半拍变成直线滑条。
function generateStd(notes, { sm, spacing }) {
  const times = []
  for (const n of notes) {
    const last = times.at(-1)
    if (last && Math.abs(last.startMs - n.startMs) < 2) {
      if ((n.endMs ?? 0) > (last.endMs ?? 0)) last.endMs = n.endMs
    } else times.push({ startMs: n.startMs, endMs: n.endMs })
  }
  const objects = []
  let x = 256
  let y = 192
  let angle = -Math.PI / 2
  let lastEnd = null
  let lastMeasure = -1
  const step = (dist) => {
    let nx = x + Math.cos(angle) * dist
    let ny = y + Math.sin(angle) * dist
    if (nx < 40 || nx > 472) {
      angle = Math.PI - angle
      nx = x + Math.cos(angle) * dist
    }
    if (ny < 40 || ny > 344) {
      angle = -angle
      ny = y + Math.sin(angle) * dist
    }
    x = Math.min(472, Math.max(40, nx))
    y = Math.min(344, Math.max(40, ny))
  }
  for (const n of times) {
    const bl = beatLengthAt(n.startMs)
    const measure = Math.floor((n.startMs - OFFSET_MS) / (bl * 4))
    const newCombo = measure !== lastMeasure
    lastMeasure = measure
    if (lastEnd !== null) {
      const gapBeats = (n.startMs - lastEnd) / bl
      angle += newCombo ? 1.9 + ((measure * 0.7) % 1.2) : 0.45 * (measure % 2 === 0 ? 1 : -1)
      step(Math.min(220, Math.max(48, gapBeats * spacing)))
    }
    const type = newCombo ? 4 : 0
    const dur = n.endMs !== undefined ? n.endMs - n.startMs : 0
    if (dur >= bl / 2) {
      const len = (dur * sm * 100) / bl
      const sx = x
      const sy = y
      // 滑条朝当前方向延伸，必要时掉头，保证终点在场内。
      let ex = sx + Math.cos(angle) * len
      let ey = sy + Math.sin(angle) * len
      if (ex < 16 || ex > 496 || ey < 16 || ey > 368) {
        angle += Math.PI
        ex = sx + Math.cos(angle) * len
        ey = sy + Math.sin(angle) * len
      }
      if (ex < 16 || ex > 496 || ey < 16 || ey > 368) {
        objects.push(`${r(sx)},${r(sy)},${r(n.startMs)},${1 | type},0,0:0:0:0:`)
        lastEnd = n.startMs
        continue
      }
      objects.push(`${r(sx)},${r(sy)},${r(n.startMs)},${2 | type},0,L|${r(ex)}:${r(ey)},1,${len.toFixed(2)}`)
      x = ex
      y = ey
      lastEnd = n.endMs
    } else {
      objects.push(`${r(x)},${r(y)},${r(n.startMs)},${1 | type},0,0:0:0:0:`)
      lastEnd = n.startMs
    }
  }
  return objects
}

// 打点来源：4K Beginner（81 拍）→ Easy；8K Easy Lv.8 → Normal；8K Medium → Hard；4K Hard → Insane（200 BPM，约 7 个 / 秒）。
const STD = [
  { from: '4:Beginner:3', version: 'Easy', diff: { hp: 3, cs: 3, od: 3, ar: 4, sm: 1.0 }, spacing: 100 },
  { from: '8:Easy:8', version: 'Normal', diff: { hp: 4, cs: 3.5, od: 4, ar: 6, sm: 1.2 }, spacing: 110 },
  { from: '8:Medium:15', version: 'Hard', diff: { hp: 5, cs: 4, od: 6, ar: 8, sm: 1.4 }, spacing: 120 },
  { from: '4:Hard:18', version: 'Insane', diff: { hp: 6, cs: 4, od: 8, ar: 9.3, sm: 1.6 }, spacing: 130 },
]
for (const s of STD) {
  const src = maniaByKey[s.from]
  if (!src) throw new Error(`no source chart ${s.from}; have ${Object.keys(maniaByKey).join(', ')}`)
  const objects = generateStd(src, { sm: s.diff.sm, spacing: s.spacing })
  const credit = src.credit
  addOsu({
    mode: 0,
    version: `${s.version} (timing from ${credit})`,
    creator: 'osu!next',
    difficulty: s.diff,
    timing: sscTimingPoints(),
    objects,
    extraTags: 'generated standard',
  })
  addOsu({
    mode: 2,
    version: `Catch ${s.version} (timing from ${credit})`,
    creator: 'osu!next',
    difficulty: { ...s.diff, cs: s.diff.cs },
    timing: sscTimingPoints(),
    objects,
    extraTags: 'generated catch',
  })
}

// ---------- 媒体：音频重编码、背景缩小 ----------
mkdirSync(outDir, { recursive: true })
const work = mkdtempSync(join(outDir, 'work-'))
try {
  const audioOut = join(outDir, 'bundled-audio.mp3')
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', join(srcDir, 'Halcyon.opus'), '-map_metadata', '-1', '-ac', '2', '-ar', '44100', '-b:a', '80k', audioOut])
  const bgPath = join(work, BG)
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', join(srcDir, 'background.jpg'), '-vf', 'scale=960:540', '-q:v', '5', bgPath])
  files[BG] = readFileSync(bgPath)
  files['CREDITS.txt'] = strToU8(
    [
      'Halcyon (c) 2022 by Akako Hinami, licensed under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/). Re-encoded to MP3.',
      '  Akako Hinami: https://akakohinami-jp.bandcamp.com/ , https://twitter.com/AkakoHinami',
      'Graphics by Lirodon, licensed under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/). Downscaled.',
      'Charts from OutFox Serenity Volume 2.5 (https://github.com/TeamRizu/OutFox-Serenity), licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/):',
      '  mania charts by Rippy Ripster, Daniel Rotwind, Marukomuru and PCBoyGames; taiko charts by OpenTaiko Team (bol). Converted to the .osu format.',
      '  osu!standard and osu!catch difficulties were generated from the timing of those charts by osu!next.',
      '',
    ].join('\n'),
  )
  const osz = zipSync(files, { level: 9 })
  writeFileSync(join(outDir, 'bundled-charts.osz'), osz)
  const audioSize = readFileSync(audioOut).length
  console.log(`difficulties: ${Object.keys(files).filter((f) => f.endsWith('.osu')).length}`)
  console.log(`bundled-charts.osz: ${osz.length} bytes; bundled-audio.mp3: ${audioSize} bytes`)
} finally {
  rmSync(work, { recursive: true, force: true })
}

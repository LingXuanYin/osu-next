// #6（韩文字体）守卫：谚文音节只由 Noto Sans KR 的切片声明，Noto Sans SC 不再声明音节区。
//
// 背景：SC 的 101 片曾声明 80 个谚文音节，逐片读 woff2 的 cmap 一个字形都没有；ko 文本因此白下载一片 SC，
// 最后还是落到系统字体。KR 的 86 片带全部 11172 个音节，每片的 unicode-range 只留谚文。
// 只读 src/app.css，不读 woff2（Node 里没有 brotli）；字形有无的核对见 PR 正文。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const APP_CSS = fileURLToPath(new URL('../app.css', import.meta.url))
const SYLLABLES: [number, number] = [0xac00, 0xd7a3]

type Face = { family: string; points: Set<number> }

function faces(): Face[] {
  const text = readFileSync(APP_CSS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const out: Face[] = []
  for (const m of text.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const family = m[1].match(/font-family:\s*'([^']+)'/)?.[1] ?? ''
    const range = m[1].match(/unicode-range:\s*([^;]+);/)?.[1] ?? ''
    const points = new Set<number>()
    for (const part of range.split(',')) {
      const [lo, hi] = part.trim().slice(2).split('-').map((h) => parseInt(h, 16))
      for (let c = lo; c <= (hi ?? lo); c++) points.add(c)
    }
    out.push({ family, points })
  }
  return out
}

const isHangul = (c: number): boolean =>
  (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f) || (c >= 0xa960 && c <= 0xa97f) || (c >= 0xac00 && c <= 0xd7ff) || (c >= 0xffa0 && c <= 0xffdc)

test('Noto Sans KR 的切片合起来覆盖全部 11172 个谚文音节，且每片只声明谚文', () => {
  const kr = faces().filter((f) => f.family === 'Noto Sans KR Variable')
  assert.ok(kr.length > 0, '没解析出 Noto Sans KR 的 @font-face')
  const seen = new Set<number>()
  for (const f of kr) for (const c of f.points) {
    assert.ok(isHangul(c), `KR 切片声明了非谚文码位 U+${c.toString(16)}`)
    seen.add(c)
  }
  let syllables = 0
  for (let c = SYLLABLES[0]; c <= SYLLABLES[1]; c++) if (seen.has(c)) syllables++
  assert.equal(syllables, 11172)
})

test('Noto Sans SC 不声明谚文音节区（那里没有字形，声明了只会白下载一片）', () => {
  const sc = faces().filter((f) => f.family === 'Noto Sans SC Variable')
  assert.ok(sc.length > 0, '没解析出 Noto Sans SC 的 @font-face')
  const stray: string[] = []
  for (const f of sc) for (const c of f.points) if (c >= SYLLABLES[0] && c <= SYLLABLES[1]) stray.push(c.toString(16))
  assert.deepEqual(stray, [])
})

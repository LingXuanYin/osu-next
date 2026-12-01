// #13 选歌分组（按键数、按获得评级）的共用夹具与读数：mania 三个集合 + 一个 osu! 集合，全部现场合成、纯 ASCII。
import { expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, revealToolbar, waitRulesetPersisted } from './navigation'
import { toneWav } from './menu05b'

export interface Diff {
  readonly version: string
  readonly keys: number
}
export interface Fixture {
  readonly key: string
  readonly setId: number
  readonly mode: 0 | 3
  readonly diffs: readonly Diff[]
}

export const FIXTURES: readonly Fixture[] = [
  { key: 'Alpha', setId: 913001, mode: 3, diffs: [{ version: 'Alpha-4K', keys: 4 }, { version: 'Alpha-7K', keys: 7 }] },
  { key: 'Bravo', setId: 913002, mode: 3, diffs: [{ version: 'Bravo-4K', keys: 4 }] },
  { key: 'Charlie', setId: 913003, mode: 3, diffs: [{ version: 'Charlie-10K', keys: 10 }] },
  { key: 'Delta', setId: 913004, mode: 0, diffs: [{ version: 'Delta-Std', keys: 4 }] },
]

function osuText(fixture: Fixture, diff: Diff): string {
  const lines: string[] = []
  for (let i = 0; i < 24; i++) {
    const t = 1000 + i * 250
    if (fixture.mode === 3) {
      const column = i % diff.keys
      const x = Math.floor(((column + 0.5) * 512) / diff.keys)
      lines.push(`${x},192,${t},1,0,0:0:0:0:`)
    } else {
      lines.push(`${100 + (i % 5) * 40},192,${t},1,0,0:0:0:0:`)
    }
  }
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: ${fixture.mode}

[Metadata]
Title:13gr ${fixture.key}
TitleUnicode:13gr ${fixture.key}
Artist:Group Artist
ArtistUnicode:Group Artist
Creator:Cr-${fixture.key}
Version:${diff.version}
Tags:
BeatmapID:0
BeatmapSetID:${fixture.setId}

[Difficulty]
HPDrainRate:5
CircleSize:${fixture.mode === 3 ? diff.keys : 4}
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,600,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

export function oszOf(fixture: Fixture) {
  const files: Record<string, Uint8Array> = { 'audio.wav': toneWav(1) }
  fixture.diffs.forEach((diff, i) => {
    files[`${String(i + 1).padStart(2, '0')}-${diff.version}.osu`] = new TextEncoder().encode(osuText(fixture, diff))
  })
  return { name: `13gr-${fixture.key}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

/** `ScoreRank` 的数值（`src/scoring/rank.ts`）：这里独立写出，不 import 产品代码。 */
export const RANK = { F: -1, D: 0, C: 1, B: 2, A: 3, S: 4, SH: 5, X: 6, XH: 7 } as const

/** 按版本名给难度写一条本地成绩（形状同 `scoreStore.ts` 的记录）。 */
export async function seedRanks(page: Page, byVersion: Record<string, { rank: number; totalScore: number; mods?: string[] }[]>): Promise<void> {
  await page.evaluate(async (wanted) => {
    const meta = await new Promise<Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>>((resolve, reject) => {
      const request = indexedDB.open('osu-web-library-meta')
      request.onsuccess = () => {
        const read = request.result.transaction('meta', 'readonly').objectStore('meta').getAll()
        read.onsuccess = () => resolve(read.result)
        read.onerror = () => reject(read.error)
      }
      request.onerror = () => reject(request.error)
    })
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('osu-web-scores', 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('records')) request.result.createObjectStore('records')
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    let n = 0
    for (const set of meta) {
      for (const diff of set.sets) {
        for (const s of wanted[diff.version] ?? []) {
          n += 1
          const record = {
            id: `13gr-${n}`,
            beatmapMd5: diff.beatmapMd5,
            mode: diff.mode,
            title: diff.title,
            artist: diff.artist,
            version: diff.version,
            totalScore: s.totalScore,
            accuracy: 0.95,
            highestCombo: 20,
            playedAt: 1_700_000_000_000 + n,
            rank: s.rank,
            mods: s.mods ?? [],
          }
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('records', 'readwrite')
            tx.objectStore('records').put(record, record.id)
            tx.oncomplete = () => resolve()
            tx.onerror = () => reject(tx.error)
          })
        }
      }
    }
    db.close()
  }, byVersion)
}


export const headers = (page: Page): Locator => page.getByTestId('group-header')
export const groupSelect = (page: Page): Locator => page.getByTestId('group-select')

export async function headerReadings(page: Page): Promise<{ key: string | null; title: string; count: string }[]> {
  return headers(page).evaluateAll((els) =>
    els.map((h) => ({
      key: h.getAttribute('data-group-key'),
      title: h.querySelector('[data-testid="group-header-title"]')!.textContent!.trim(),
      count: h.querySelector('[data-testid="group-header-count"]')!.textContent!.trim(),
    })),
  )
}


export async function switchRuleset(page: Page, mode: 'osu' | 'mania'): Promise<void> {
  await revealToolbar(page)
  await page.getByTestId(`toolbar-ruleset-${mode}`).click()
  await waitRulesetPersisted(page, mode)
}

export async function openLibraryIn(page: Page, mode: 'osu' | 'mania', matches: number): Promise<void> {
  await gotoSongSelect(page)
  await switchRuleset(page, mode)
  await page.getByTestId('osz-file-input').setInputFiles(FIXTURES.map(oszOf))
  await expect(page.getByTestId('search-match-count')).toHaveText(`${matches} 个匹配`, { timeout: 120_000 })
}


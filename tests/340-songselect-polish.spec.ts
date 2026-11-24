import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { globalSettled } from './helpers/songSelect43m'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { setPanel } from './helpers/songSelect43o'
import { collectPageErrors } from './helpers/pageErrors'

// 票 340：选歌页细节一批。每项的先红用例都在这一份 spec 里，按票面 1–5 的顺序排。

test.use({ viewport: { width: 1024, height: 768 } })

const SET_TITLE = '340 polish title'
const SOURCE = '340 polish source'
const DIFFICULTY_COUNT = 8

function difficultyOsu(index: number): string {
  return buildMenuTestOsu({ setId: 340001, title: SET_TITLE, version: `340 Diff ${index}`, previewTimeMs: 0, lastObjectTimeMs: 1000 + index * 400 })
    .replace('Artist:05b-agent', 'Artist:340-artist')
    .replace('ArtistUnicode:05b-agent', 'ArtistUnicode:340-artist')
    .replace('Tags:', `Source:${SOURCE}\nTags:one two three`)
}

function fixture(): Buffer {
  const entries: Record<string, string> = {}
  for (let i = 0; i < DIFFICULTY_COUNT; i++) entries[`340-${i}.osu`] = difficultyOsu(i)
  return buildMenuTestOsz(entries, toneWav(4))
}

interface DetailFrame {
  readonly length: string | null
  readonly bpm: string | null
  readonly source: string | null
  readonly statCount: number
  readonly version: string | null
}

/** 页内执行：每个 rAF 读一次详情区的文字。函数必须自给自足（会被序列化进页面）。 */
function startDetailSampler(): void {
  const samples: DetailFrame[] = []
  const state = { samples, running: true }
  ;(window as unknown as { __ow340?: typeof state }).__ow340 = state
  const read = (): DetailFrame => ({
    length: document.querySelector('[data-testid="selected-length"] .ss-title-stat-value')?.getAttribute('data-value') ?? null,
    bpm: document.querySelector('[data-testid="selected-bpm"] .ss-title-stat-value')?.getAttribute('data-value') ?? null,
    source: document.querySelector('[data-testid="metadata-source"]')?.textContent?.trim() ?? null,
    statCount: document.querySelectorAll('[data-testid="object-stats"] strong').length,
    version: document.querySelector('[data-testid="selected-version"]')?.textContent?.trim() ?? null,
  })
  const tick = (): void => {
    if (!state.running) return
    samples.push(read())
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

function stopDetailSampler(): DetailFrame[] {
  const state = (window as unknown as { __ow340?: { samples: DetailFrame[]; running: boolean } }).__ow340
  if (!state) return []
  state.running = false
  return state.samples
}

test('换难度时详情不闪：连续 7 次键盘换难度，每一帧长度、BPM、来源、物件统计都有值', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '340-polish.osz', mimeType: 'application/octet-stream', buffer: fixture() })
  const set = setPanel(page, SET_TITLE).first()
  await expect(set).toBeVisible({ timeout: 20_000 })
  await set.click()
  await globalSettled(page)
  // 先等第一份详情落下：之后每一帧都该有值（首次进入的占位不在本用例范围内）。
  await expect(page.getByTestId('selected-length').locator('.ss-title-stat-value')).not.toHaveAttribute('data-value', '—')
  await expect(page.getByTestId('metadata-source')).toHaveText(SOURCE)
  await expect(page.locator('[data-testid="object-stats"] strong').first()).toBeAttached()

  await page.evaluate(startDetailSampler)
  let previous = await page.getByTestId('selected-version').textContent()
  for (let step = 1; step <= 7; step++) {
    await page.keyboard.press('ArrowDown')
    // 全局选中只在落定后才换：每次按键都要等它落定，并确认难度名真的变了，用例才不会空转。
    await globalSettled(page)
    await expect(page.getByTestId('selected-version')).not.toHaveText(previous ?? '')
    previous = await page.getByTestId('selected-version').textContent()
  }
  const frames = await page.evaluate(stopDetailSampler)

  expect(frames.length).toBeGreaterThan(20)
  expect(frames.filter((f) => f.length === null || f.length === '—')).toEqual([])
  expect(frames.filter((f) => f.bpm === null || f.bpm === '—')).toEqual([])
  expect(frames.filter((f) => f.source !== SOURCE)).toEqual([])
  expect(frames.filter((f) => f.statCount === 0)).toEqual([])
  expect(errors).toEqual([])
})

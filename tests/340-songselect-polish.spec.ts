import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gotoSongSelect } from './helpers/navigation'
import { globalSettled } from './helpers/songSelect43m'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { selectOption } from './helpers/dropdown'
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

// ── 2：套内难度面板的「谱师」前缀（官方 `PanelBeatmap.cs:211`，与独立面板的 mapped by 同一句）

const PAIR_TITLE = '340 pair title'
const PAIR_MAPPER = '340-pair-mapper'

function osuFor(setId: number, title: string, version: string, creator: string, lastObjectTimeMs: number): string {
  return buildMenuTestOsu({ setId, title, version, previewTimeMs: 0, lastObjectTimeMs })
    .replace('Creator:05b-agent', `Creator:${creator}`)
    .replace('Artist:05b-agent', 'Artist:340-artist')
    .replace('ArtistUnicode:05b-agent', 'ArtistUnicode:340-artist')
}

function pairFixture(): Buffer {
  return buildMenuTestOsz(
    {
      '340-pair-a.osu': osuFor(340003, PAIR_TITLE, '340 Pair A', PAIR_MAPPER, 1000),
      '340-pair-b.osu': osuFor(340003, PAIR_TITLE, '340 Pair B', PAIR_MAPPER, 1600),
    },
    toneWav(4),
  )
}

function artifactDir(info: TestInfo): string {
  const dir = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '340') : info.outputPath()
  mkdirSync(dir, { recursive: true })
  return dir
}

async function importOsz(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer })
}

// 四种界面语言（与 33b 同一组 locale）：前缀的文字各不相同，溢出只能靠四种语言一起看。
const LANGUAGE_CASES = [
  { language: 'zh', locale: 'zh-CN' },
  { language: 'en', locale: 'en-US' },
  { language: 'ja', locale: 'ja-JP' },
  { language: 'ko', locale: 'ko-KR' },
] as const

for (const { language, locale } of LANGUAGE_CASES) {
  test.describe(`2 套内谱师前缀 ${language}`, () => {
    test.use({ locale, deviceScaleFactor: 2 })

    test('套内难度面板的谱师前缀与独立面板一致，文字不被截断', async ({ page }, info) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await importOsz(page, '340-pair.osz', pairFixture())
      await expect(setPanel(page, PAIR_TITLE).first()).toBeVisible({ timeout: 20_000 })
      // 独立面板：排序按难度时集合不归拢（`setsGroupedTogether` 为假），每个难度单独成行。前缀取自它的谱师文字，不在测试里另写翻译表。
      await selectOption(page.getByTestId('sort-select'), 'difficulty')
      const standalone = page.locator('[data-testid="beatmap-row"][data-panel-kind="standalone"]').filter({ hasText: PAIR_TITLE })
      await expect(standalone.first()).toBeVisible({ timeout: 20_000 })
      const standaloneMapper = (await standalone.first().getByTestId('row-mapper').textContent()) ?? ''
      expect(standaloneMapper.endsWith(PAIR_MAPPER)).toBe(true)
      const prefix = standaloneMapper.slice(0, -PAIR_MAPPER.length).trim()
      expect(prefix).not.toBe('')

      // 回到默认排序（标题）：集合归拢，难度在集内。
      await selectOption(page.getByTestId('sort-select'), 'title')
      const pair = setPanel(page, PAIR_TITLE).first()
      await expect(pair).toBeVisible({ timeout: 20_000 })
      await pair.click()
      const inSet = page.locator('[data-testid="beatmap-row"][data-panel-kind="beatmap"]')
      await expect(inSet).toHaveCount(2)
      await inSet.first().screenshot({ path: join(artifactDir(info), `item2-${language}.png`) })

      for (let i = 0; i < 2; i++) {
        const row = inSet.nth(i)
        await expect(row.getByTestId('row-mapper')).toHaveText(`${prefix} ${PAIR_MAPPER}`)
        // 标题行与谱师都是 nowrap + overflow hidden：被省略号截掉时 scrollWidth 大于 clientWidth。
        const clipped = await row.locator('.ss-row-title, [data-testid="row-mapper"]').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).length)
        expect(clipped).toBe(0)
      }
      expect(errors).toEqual([])
    })
  })
}

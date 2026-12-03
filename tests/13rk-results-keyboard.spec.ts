// #13（结算页键盘）：官方 `ResultsScreen.cs:493-514` 的 `OnPressed`：
//   - `QuickExit`（缺省 Ctrl+`）一按就退出结算页（回选歌页），走改键表；
//   - `Select`（缺省 Space / Enter / 小键盘 Enter）原本在页面任何位置切换统计面板。所有者 2026-12-03 拿掉了「更多统计」抽屉，没有可切的东西，结算页不再接这个键
//     （原值：Space / Enter 切换成绩卡的 aria-expanded 与统计面板 → 新值：不改变页面，Enter / Space 回到浏览器原生行为，激活有焦点的按钮；理由：抽屉与成绩卡按钮都已删除）。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'

const NOTE_TIMES_MS = [3000, 3400, 3800, 4200] as const

function mapOsz(setId: number): Buffer {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    'Mode: 0',
    'StackLeniency: 0',
    '',
    '[Metadata]',
    'Title:13rk results keys',
    'TitleUnicode:13rk results keys',
    'Artist:13rk',
    'ArtistUnicode:13rk',
    'Creator:13rk',
    'Version:Fixture',
    'Tags:',
    'BeatmapID:0',
    `BeatmapSetID:${setId}`,
    '',
    '[Difficulty]',
    'HPDrainRate:0',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:9',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,0,100,1,0',
    '',
    '[HitObjects]',
    ...NOTE_TIMES_MS.map((t, i) => `${i % 2 === 0 ? 120 : 392},${i % 3 === 0 ? 120 : 264},${t},1,0,0:0:0:0:`),
    '',
  ].join('\n')
  return buildOsz22h4('13rk-keys', text, 6000)
}

async function autoplayToResults(page: Page): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '13rk-keys.osz', mimeType: 'application/octet-stream', buffer: mapOsz(1301) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.keyboard.press('Control+Enter')
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 120_000 })
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
}

test('结算页：Space / Enter 不再切换任何东西；焦点在「返回选歌」上按 Enter 照常激活它', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await autoplayToResults(page)
  await expect(page.getByTestId('results-statistics')).toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement === document.body), '起点：焦点在 body 上').toBe(true)

  for (const key of ['Space', 'Enter', 'NumpadEnter']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(250)
    await expect(page.getByTestId('results'), `${key} 不该让结算页发生任何变化`).toBeVisible()
  }
  await expect(page.getByTestId('results-statistics')).toHaveCount(0)

  await page.getByTestId('results-back').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 5000 })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible()
  expect(errors).toEqual([])
})

test('结算页：文本框里敲的空格与回车不被 Select 截走', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await autoplayToResults(page)
  // 本屏没有文本框；插一个临时的，验证焦点在文本框时按键归文本框。
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'text'
    input.id = 'rk-probe'
    document.body.appendChild(input)
    input.focus()
  })
  await page.keyboard.type('a b')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  expect(await page.locator('#rk-probe').inputValue()).toBe('a b')
  await expect(page.getByTestId('results')).toBeVisible()
  expect(errors).toEqual([])
})

test('结算页：QuickExit（Ctrl+`）按一下就回选歌页', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await autoplayToResults(page)
  await page.keyboard.press('Control+Backquote')
  await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 5000 })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible()
  expect(errors).toEqual([])
})

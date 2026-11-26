// 43c: leader-requested layout seams, separate from the 20-file regress4 / 132 tests.
// Predictions were written before this file in .tmp/codex-resume/43c/FREEZE-seams.txt.
// Cloud NVIDIA only; real product entry points, no force clicks or model inference.
//
// 43o change (reason code C6, C1; see .scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md section 5.3; leader ruling Q6):
// the tests measure UNIFORM-row-height geometry (ROW_HEIGHT, the computeVisibleRange mounted-row formula, the leading spacer). After 43o the default structure (sort by title, no grouping) mixes 72u set panels and 45u difficulty panels, so those
// formulas only hold in the structure where every difficulty is its own 72u row: sort by star (official `ShouldGroupBeatmapsTogether` false). `populate` switches to it with
// `useFlatCarousel` (the one justified use: the uniform geometry is the thing under test). Mixed-height geometry is covered by 43o N7/N8/N11b/N11c.
// 43n change: the rows are no longer packed edge to edge. Between two standalone difficulty rows the official spacing is -3u (overlap), and 6u next to the selected row
// (`BeatmapCarousel.GetSpacingBetweenPanels`, BeatmapCarousel.cs:66-93, SPACING = 3 at :53), so the mounted-row formula below is evaluated on the official content coordinates
// (tops[i] = i * 72u + the sum of the spacings before row i) instead of a uniform 72u pitch.
// "operable" means the row takes a trial click and its right-click menu toggles favourite.
import { test, expect, type Page, type Locator } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { useFlatCarousel } from './helpers/songSelect43o'
import { globalSettled } from './helpers/songSelect43m'
import { rowMenuIds, toggleFavouriteViaMenu } from './helpers/panelMenu293'

test.use({ viewport: { width: 1280, height: 720 } })

const ROW_HEIGHT = 64
const title = (n: number) => `43c seam fixture ${String(n).padStart(2, '0')}`

function fixture(n: number) {
  const osu = (version: string) => buildMenuTestOsu({
    setId: 843700 + n, title: title(n), version, previewTimeMs: 0, lastObjectTimeMs: 1500,
  })
  const files = { 'visible.osu': osu('Visible') }
  return {
    name: `43c-seam-${n}.osz`, mimeType: 'application/octet-stream',
    buffer: buildMenuTestOsz(files, toneWav(2)),
  }
}

async function populate(page: Page) {
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles(
    Array.from({ length: 12 }, (_, i) => fixture(i + 1)),
  )
  await useFlatCarousel(page) // 43o（C6）：统一 72u 行高的结构，见文件头
  // Import is serial; seeing the final set also proves the first eleven were processed.
  await page.getByTestId('search-input').fill(title(12))
  // Flat: one standalone difficulty row carrying the title.
  const seen = page.getByTestId('beatmap-row')
  await expect(seen).toHaveCount(1, { timeout: 60_000 })
  await expect(seen).toContainText(title(12))
  await page.getByTestId('search-input').fill('')
  // 43m-c（R3）：单结果自动选中经 150 ms 防抖才落定；不等它，随后打开的 Options 会被这次提交按「全局变了就关」关掉。
  await globalSettled(page)
  // 挂载行数 = `computeVisibleRange`（`songSelectVirtualList.ts:29-44`，overscan 4）。D105 → 43g：不再写常数（43f 前 14、43f 后 13，
  // 都是 scrollTop = 0 时的 min(总行数, ceil(H/64) + 1 + 4)）。43g 起选中行会被滚到居中线、行高 = 72u、可见范围按「去掉首部留白」
  // 的滚动量算；43n 起行与行之间隔着官方间距（重叠 3u，选中行上下各 6u），内容坐标 tops[i] = i × 72u + 之前各间距之和。期望值用同一次运行实测的
  // 列表视口高 H、scrollTop、行高与首部留白，按同一算式推出：
  //   eff = max(0, scrollTop − 首部)，first = 第一个「底 > eff」的行，last = 第一个「顶 ≥ eff + H」的行 − 1，
  //   start = min(N, max(0, first − 4))，end = max(start, min(N, last + 2 + 4))；
  //   前导 spacer 实测值 = 第 start − 1 行的底：由它反推 start（选中行不在 start 之前，所以那一段间距全是 −3u），应等于上面算出的 start。
  const total = 12
  await expect.poll(async () => {
    const m = await mountedVsFormula(page, total)
    console.log(`[43c seams] mounted ${JSON.stringify(m)}`)
    return m.mounted === m.end - m.start && m.s === m.start && Math.abs(m.sFloat - m.s) < 0.05
  }, { message: `挂载行数 = computeVisibleRange 算式（N = ${total}）` }).toBe(true)
}

async function mountedVsFormula(page: Page, total: number) {
  return page.getByTestId('beatmap-sets').evaluate((el, n) => {
    const rows = [...el.querySelectorAll('[data-testid="beatmap-row"]')]
    const first = rows[0]!.getBoundingClientRect()
    const rowH = first.height
    const u = rowH / 72
    const leading = (el.firstElementChild as HTMLElement).getBoundingClientRect().height
    // leading = 第 s − 1 行的底 = s × 行高 − 3u × (s − 1)（s ≥ 1；选中行在挂载的行里，s 之前的间距全是 −3u）⇒ 反推第一个挂载行的下标 s。
    const sFloat = leading === 0 ? 0 : (leading - 3 * u) / (rowH - 3 * u)
    const s = Math.round(sFloat)
    const activeLocal = rows.findIndex((r) => r.classList.contains('active'))
    const selected = activeLocal < 0 ? -1 : s + activeLocal
    // 官方 GetSpacingBetweenPanels（难度各自成行）：选中项的上或下 ⇒ 2 × SPACING，其余 −SPACING；第 0 行之前没有间距。
    const gap = (k: number) => (k === 0 ? 0 : k - 1 === selected || k === selected ? 6 * u : -3 * u)
    const tops: number[] = []
    let y = 0
    for (let i = 0; i < n; i++) {
      y += gap(i)
      tops.push(y)
      y += rowH
    }
    // 首部留白 = 第一个挂载行的内容坐标 − 它的内容坐标（前导 spacer 之后还有它自己的那段间距，属于它）。
    const head = first.y - (el.getBoundingClientRect().y + el.clientTop) + el.scrollTop - tops[s]!
    const eff = Math.max(0, el.scrollTop - head)
    let firstIndex = 0
    while (firstIndex < n && tops[firstIndex]! + rowH <= eff) firstIndex++
    let lastIndex = n
    for (let i = 0; i < n; i++) if (tops[i]! >= eff + el.clientHeight) { lastIndex = i; break }
    lastIndex -= 1
    const start = Math.min(n, Math.max(0, firstIndex - 4))
    const end = Math.max(start, Math.min(n, lastIndex + 2 + 4))
    return { mounted: rows.length, start, end, s, sFloat, selected, leading, rowH, head, H: el.clientHeight, scrollTop: el.scrollTop }
  }, total)
}

async function scrollBottom(page: Page) {
  await page.getByTestId('beatmap-sets').evaluate((el) => { el.scrollTop = el.scrollHeight })
  await page.evaluate(() => new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  ))
}

async function reading(page: Page) {
  return page.getByTestId('beatmap-sets').evaluate((el) => {
    const box = (e: Element) => {
      const r = e.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    const rows = [...el.querySelectorAll('[data-testid="beatmap-row"]')]
    const last = rows.at(-1)
    return {
      top: el.getBoundingClientRect().y + el.clientTop,
      height: el.clientHeight, scrollTop: el.scrollTop, scrollHeight: el.scrollHeight,
      tail: box(el.querySelector('[data-testid="beatmap-list-tail"]')!).h,
      leading: (el.firstElementChild as HTMLElement).getBoundingClientRect().height,
      last: last ? box(last) : null, lastText: last?.textContent,
    }
  })
}

async function actionability(page: Page, row: Locator) {
  await row.click({ trial: true })
  // 动作在难度面板的右键菜单里——收藏一次，再开菜单看到「取消收藏」。
  expect(await toggleFavouriteViaMenu(page, row)).toBe('favourite')
  expect(await rowMenuIds(page, row)).toContain('unfavourite')
}

test('虚拟列表start>0后筛至单行：挂载/自动选中/可操作，清筛后仍能滚到末行', async ({ page }) => {
  const errors = collectPageErrors(page)
  await populate(page)
  await scrollBottom(page)
  const before = await reading(page)
  console.log(`[43c seams] before-filter ${JSON.stringify(before)}`)
  expect(before.leading).toBeGreaterThanOrEqual(ROW_HEIGHT)
  expect(before.lastText).toContain(title(12))
  await page.getByTestId('search-input').fill(title(1))
  const single = page.getByTestId('beatmap-row')
  await expect(single).toHaveCount(1)
  await expect(single).toContainText(title(1))
  await expect(single).toHaveClass(/active/)
  await expect(single).toBeVisible()
  await actionability(page, single)
  await page.getByTestId('search-input').fill('')
  await expect(page.getByTestId('beatmap-row')).toHaveCount(12)
  await scrollBottom(page)
  await expect(page.getByTestId('beatmap-row').last()).toContainText(title(12))
  const after = await reading(page)
  console.log(`[43c seams] after-clear ${JSON.stringify(after)}`)
  expect(after.leading).toBeGreaterThanOrEqual(ROW_HEIGHT)
  expect(after.scrollTop).toBeGreaterThanOrEqual(after.scrollHeight - after.height - 1)
  await actionability(page, page.getByTestId('beatmap-row').last())
  expect(errors).toEqual([])
})

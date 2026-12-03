import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import {
  cursorId,
  cursorOffsetFromCentre,
  expandedLabels,
  frames,
  official,
  openLibrary,
  panelsSettled,
  press,
  selectedVersion,
  globalSettled,
  setByKey,
  settle,
  CENTRE_TOL,
} from './helpers/songSelect43m'
import { gotoSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { setPanel } from './helpers/songSelect43o'

// -------------------- merged from tests/43m-songselect-keyboard-traversal.spec.ts --------------------
test.describe('43m-songselect-keyboard-traversal', () => {
  const VIEWPORT = { width: 1280, height: 720 }
  test.use({ viewport: VIEWPORT })
  const O = official(VIEWPORT.width, VIEWPORT.height)

  const setTitle = (key: string) => setByKey(key).title
  const SET = (key: string) => `set:${setTitle(key)}`
  const DIFF = (version: string) => `diff:${version}`

  /** 选中、光标、居中三件事一起读。`cursor === null` ⇒ 不读光标。 */
  async function expectState(page: Page, what: string, state: { cursor?: string; selected: string; centred?: boolean }): Promise<void> {
    if (state.cursor !== undefined) expect(await cursorId(page), `${what}：键盘光标`).toBe(state.cursor)
    await globalSettled(page)
    await expect(selectedVersion(page), `${what}：选中`).toHaveText(state.selected)
    if (state.centred !== false && state.cursor !== undefined) {
      // 43n 改（新增这一步）：量的是光标面板的绘制位置，要等面板的位置阻尼走完（`panelsSettled`）；只等滚动停下时本机读到 −0.55 px（剩余距离的尾巴叠在滚动取整上）。
      await panelsSettled(page)
      const off = await cursorOffsetFromCentre(page, O)
      expect(Math.abs(off), `${what}：光标面板中心距居中线 ${off.toFixed(2)} px（公差 ${CENTRE_TOL.toFixed(3)}）`).toBeLessThanOrEqual(CENTRE_TOL)
    }
  }

  async function gameplayStarted(page: Page): Promise<boolean> {
    return page.getByTestId('playfield-stage').isVisible()
  }

  async function expectGameplay(page: Page, what: string): Promise<void> {
    await expect(page.getByTestId('playfield-stage'), `${what}：进游玩屏`).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('song-select'), '129：选歌页挂起（同一个实例留在栈里，不画、不接输入）').toHaveAttribute('data-suspended', 'true')
  }

  async function expectStillOnSongSelect(page: Page, what: string): Promise<void> {
    // 开局是异步的（`start()` 里有 await）；等几帧再读，确认「没开局」不是读早了。
    await frames(page, 30)
    await page.waitForTimeout(300)
    expect(await gameplayStarted(page), `${what}：不该开局`).toBe(false)
    await expect(page.getByTestId('song-select'), `${what}：仍在选歌页`).toBeVisible()
  }

  // ---- TR01–TR02：↑ / ↓ -------------------------------------------------------------------------------------

  test('TR01 ↓ ↑ 逐步经过 [集合面板, 难度, 难度, 难度, 下一个集合面板…]：落在难度面板上（不是选中项）才选中，落在集合面板上只移光标；每一步居中（Carousel.cs:602-637，BeatmapCarousel.cs:306-307）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    // 前提：Ash 展开，选中 Ash-E（推荐难度），光标跟着选中项；Birch 以下的集合都收起。
    await expectState(page, '前提', { cursor: DIFF('Ash-E'), selected: 'Ash-E' })
    expect(await expandedLabels(page, 'set')).toEqual([setTitle('Ash')])

    const steps: Array<{ key: 'ArrowDown' | 'ArrowUp'; cursor: string; selected: string; note: string }> = [
      { key: 'ArrowDown', cursor: DIFF('Ash-N'), selected: 'Ash-N', note: '难度面板且不是选中项 ⇒ 光标移过去并选中' },
      { key: 'ArrowDown', cursor: DIFF('Ash-H'), selected: 'Ash-H', note: '同上' },
      { key: 'ArrowDown', cursor: SET('Birch'), selected: 'Ash-H', note: '落在集合面板上：只移光标，选中不变' },
      { key: 'ArrowDown', cursor: SET('Cedar'), selected: 'Ash-H', note: 'Birch 收起（它的难度不可见）：直接到下一个集合面板，选中仍不变' },
      { key: 'ArrowUp', cursor: SET('Birch'), selected: 'Ash-H', note: '向上回到集合面板' },
      { key: 'ArrowUp', cursor: DIFF('Ash-H'), selected: 'Ash-H', note: '落在难度面板，但它就是选中项 ⇒ 只移光标（不激活）' },
      { key: 'ArrowUp', cursor: DIFF('Ash-N'), selected: 'Ash-N', note: '向上落在不是选中项的难度面板 ⇒ 选中' },
    ]
    for (const [i, s] of steps.entries()) {
      await press(page, s.key)
      await expectState(page, `第 ${i + 1} 步 ${s.key}（${s.note}）`, { cursor: s.cursor, selected: s.selected })
    }
    // 选中变化时，选中项的展开状态跟着变：现在选中的是 Ash-N，Ash 仍展开、Birch 收起。
    expect(await expandedLabels(page, 'set')).toEqual([setTitle('Ash')])
    expect(errors).toEqual([])
  })

  // ---- TR11：点已选中的行 -------------------------------------------------------------------------------------

  test('TR11b 点已选中的难度行：开局（BeatmapCarousel.cs:380-385 RequestPresentBeatmap）；点没选中的难度行只选中、不开局（对照）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openLibrary(page)
    // 对照：点没选中的 Ash-N ⇒ 选中，不开局。
    await page.getByTestId('beatmap-row').filter({ hasText: 'Ash-N' }).locator('.ss-row-title').click()
    await frames(page, 3)
    await settle(page)
    await expectState(page, '点没选中的难度行', { cursor: DIFF('Ash-N'), selected: 'Ash-N' })
    await expectStillOnSongSelect(page, '点没选中的难度行')
    // 点已选中的 Ash-N ⇒ 开局。
    await page.getByTestId('beatmap-row').filter({ hasText: 'Ash-N' }).locator('.ss-row-title').click()
    await expectGameplay(page, '点已选中的难度行')
    expect(errors).toEqual([])
  })
})

// -------------------- merged from tests/43d-songselect-details.spec.ts --------------------
test.describe('43d-songselect-details', () => {
  // Cloud-only 43d guards; predictions precede execution in
  // .scratch/rebuild/lane-reports-2026-10-01/43d-cloud/acceptance-predictions.md
  // （原先指向 `.tmp/43d/acceptance-predictions.md`——那个路径随容器回收就没、也不在仓库里，
  //  43d R6a 第 13 条改成实际留存的那份。）
  // Fixed reference pinned-b11b274d: SongSelect.cs:349-380,787-791; ScreenFooter.cs:93-146,363-374;
  // BeatmapDetailsArea.cs:28-43,79-98; BeatmapDifficultyCache.cs:76-89,126-145,260-264.
  //
  // 43o 改动（原因码 C1、C2、C3，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：轮播改成「集合面板 + 展开集合的难度面板」后，
  //   - 导入文件名只显示在单独成行的难度面板上（集内难度面板不带，R37），`importFixture` 改成等集合面板（标题）出现再点它（选推荐难度，单集合本已自动选中展开）。

  test.use({ viewport: { width: 1024, height: 768 } })
  const title = '43d local wedge title'

  function fixture(mode = 0, source = '43d local source', version = '43d Details'): Buffer {
    const osu = buildMenuTestOsu({ setId: 843071 + mode, title, version, previewTimeMs: 0, lastObjectTimeMs: 1800 })
      .replace('Mode: 0', `Mode: ${mode}`)
      .replace('Artist:05b-agent', `Artist:43d-artist-${mode}`)
      .replace('ArtistUnicode:05b-agent', `ArtistUnicode:43d-artist-${mode}`)
      .replace('Tags:', `Source:${source}\nTags:one two three four five six seven eight`)
      .replace('100,100,1800,5,0,0:0:0:0:', '100,100,1000,5,0,0:0:0:0:\n200,200,1800,1,0,0:0:0:0:')
    return buildMenuTestOsz({ '43d.osu': osu }, toneWav(4))
  }

  async function importFixture(page: Page, mode = 0): Promise<void> {
    await page.getByTestId('osz-file-input').setInputFiles({ name: `43d-${mode}.osz`, mimeType: 'application/octet-stream', buffer: fixture(mode) })
    // 四个模式的集合标题相同（`selected-title` 断言要的就是同一个标题），集合面板靠艺术家分辨：`fixture` 按模式给不同的艺术家。
    const panel = setPanel(page, `43d-artist-${mode}`).first()
    await expect(panel).toBeVisible({ timeout: 20_000 })
    await panel.click()
    // 43m-c（R3）：全局选中防抖 150 ms；先等它落定，后面 `difficulty-stats` 的 `evaluateAll` 不带重试，读到旧模式就错。
    await globalSettled(page)
    await expect(page.getByTestId('metadata-source')).toHaveText('43d local source')
  }

  async function centreHits(page: Page, id: string): Promise<boolean> {
    return page.getByTestId(id).evaluate((element) => {
      const r = element.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return hit !== null && element.contains(hit)
    })
  }

  for (const key of ['click'] as const) {
    test(`logo ${key} starts the current difficulty via existing start guards`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await expect(page.getByTestId('menu-logo')).toBeDisabled()
      await importFixture(page)
      await expect(page.getByTestId('menu-logo')).toHaveAttribute('aria-label', '开始当前选中的难度')
      expect(await centreHits(page, 'menu-logo')).toBe(true)
      if (key === 'click') await page.getByTestId('menu-logo').click()
      else { await page.getByTestId('menu-logo').focus(); await page.keyboard.press(key) }
      await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
      await expect(page.getByTestId('song-select'), '129：选歌页挂起（同一个实例留在栈里，不画、不接输入）').toHaveAttribute('data-suspended', 'true')
      expect(errors).toEqual([])
    })
  }

  // ---------------------------------------------------------------------------------------------
  // 43d R6b：评审指出的覆盖缺口。以下用例全部从真实入口走（`gotoSongSelect` → 导入合成 `.osz`
  // → 页脚按钮），不直接操作任何界面状态。

  // ---------------------------------------------------------------------------
  // 43d R7：读数条的**像素**验收
  //
  // 上面那条 `difficulty readout bars follow the official adjusted direction…` 只读
  // `getComputedStyle(element, '::after')`——它看得见「调整条该是渐变 / 该是纯绿」这类**声明**，
  // 但看不见**层叠**：只要有一条不透明的整宽灰轨道盖上去，或者绿色调整条被一起调成半透明，
  // 样式照样一条不错、画面上却什么也没有。这个用例改成在**真实渲染出来的像素**上断言。
  // 守的官方行为仍是 `BeatmapTitleWedge.StatisticDifficulty.cs:71-100,135-193`（一条轨道在最底层，
  // 其上是底条与调整条两个填充；变难时调整条压到底条下面并从黑渐变到红；变易时**只有底条**
  // `FadeTo(0.5f)`、调整条浮到上面且是纯 Lime1）。
})

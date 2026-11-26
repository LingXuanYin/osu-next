// 43o：选歌页轮播改成官方的「集合面板 + 展开的难度面板 + 分组标题」之后，既有 spec 选「某个集合的某个难度」的共用入口。
//
// 默认结构（按标题排序、不分组）下，难度面板只在集合展开时才存在：点集合面板 ⇒ 选它的推荐难度并展开它（R15、R17）；要的不是推荐难度时
// 再点展开后的那一行。排序成「按星级」、或分组成「按星级分组」时每个难度单独成行（R1），集合面板不存在，直接点那一行。
// 两种结构下同一个调用都成立，所以不依赖排序的 spec 一律走这里，不再写 `beatmap-row.filter({ hasText })` 的裸定位。
import { selectOption } from './dropdown'
import { expect, type Locator, type Page } from '@playwright/test'
import { globalSettled, panelsSettled } from './songSelect43m'

export interface DifficultyRef {
  /** 集合面板（`beatmap-set`）上能认出这个集合的文字：标题（集合元数据 = 存储顺序第一个难度的标题）。 */
  readonly set: string
  /** 难度名（`[Version]`）。 */
  readonly version: string
}

/** 展开状态下的难度面板：集内（`beatmap-row[data-panel-kind=beatmap]`）与单独成行（`standalone`）都带难度名。 */
export function difficultyRow(page: Page, version: string): Locator {
  return page.getByTestId('beatmap-row').filter({ hasText: version })
}

export function setPanel(page: Page, title: string): Locator {
  return page.getByTestId('beatmap-set').filter({ hasText: title })
}

/** 列表只挂载可见范围附近的面板：目标没挂载时，用滚轮朝列表底部、再朝顶部各滚几次（真实用户滚动），直到它挂载出来。 */
async function revealed(page: Page, target: Locator): Promise<boolean> {
  if ((await target.count()) > 0) return true
  const box = await page.getByTestId('beatmap-sets').boundingBox()
  if (!box) throw new Error('列表不可见')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (const dy of [400, -400]) {
    for (let i = 0; i < 40 && (await target.count()) === 0; i++) {
      await page.mouse.wheel(0, dy)
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    }
    if ((await target.count()) > 0) return true
  }
  return (await target.count()) > 0
}

/**
 * 选中 `{ set, version }` 指的那个难度。返回时那一行带 `active`。
 *   1. 难度面板已经在（集合展开、或每难度单独成行）⇒ 直接点它；
 *   2. 否则点集合面板（选推荐难度并展开），展开后再点要的那一行。
 */
export async function selectDifficulty(page: Page, ref: DifficultyRef): Promise<void> {
  const row = difficultyRow(page, ref.version)
  // 先看 DOM：难度面板已挂载 ⇒ 直接点。没挂载时分两种——列表里压根没有集合面板（每难度单独成行）⇒ 只能滚动去找那一行；
  // 有集合面板 ⇒ 收起集合里的难度面板根本不存在、滚动也找不出来（原先在这里白白滚 80 次、在 1024×768 下超时），先找集合面板，展开，再找行。
  if ((await row.count()) === 0) {
    if ((await page.getByTestId('beatmap-set').count()) === 0) {
      if (!(await revealed(page, row))) throw new Error(`找不到难度「${ref.version}」`)
    } else {
      const panel = setPanel(page, ref.set)
      if (!(await revealed(page, panel))) throw new Error(`找不到集合面板「${ref.set}」，也找不到难度「${ref.version}」`)
      if ((await panel.first().getAttribute('aria-expanded')) !== 'true') {
        await panel.first().click()
        await expect(panel.first()).toHaveAttribute('aria-expanded', 'true')
      }
      if (!(await revealed(page, row))) throw new Error(`展开「${ref.set}」之后仍找不到难度「${ref.version}」`)
    }
  }
  // 289：等这一行在屏幕上停稳再点。点集合面板之后轮播要把新选中项滚到居中，这一行跟着纵向滚动、横向的状态位移与弧形偏移也一起变（远端实测 400 ms 内横移约 220 px）；
  // Playwright 在行还在动时算好落点，派发时行已经挪开，落点落到行里别的子元素上（293 之前是收藏心形钮，点击被它吞掉）。
  await rowStill(row, ref.version)
  // 43m-a：点已选中的难度面板 = 开局（官方 `BeatmapCarousel.cs:380-385`）。目标行已经是选中项时不再点它——点它会进游玩屏、把后面的断言全带偏；
  // 「选中」是目的，点击只是手段，已经是选中就不用手段。
  await clickUnlessSelected(row)
  await expect(row.first()).toHaveClass(/\bactive\b/)
}

/** `rowStill`：屏幕矩形连续这么多帧不变才算停稳。 */
const ROW_STILL_FRAMES = 8
/** `rowStill`：等这么久还没停稳就报错（墙钟上限，rAF 不来也照样到点）。 */
const ROW_STILL_LIMIT_MS = 5000

/**
 * 等一行的屏幕矩形（x、y、宽、高）连续 `ROW_STILL_FRAMES` 帧不变：纵向滚动、阻尼、横向状态位移、弧形偏移都反映在矩形里。
 * `ROW_STILL_LIMIT_MS` 内没停稳就报错，消息带版本名、起点矩形与最后的矩形。
 */
async function rowStill(row: Locator, version: string): Promise<void> {
  await row.first().evaluate(
    (el, { frames, limitMs, label }) =>
      new Promise<void>((resolve, reject) => {
        const rectOf = (): string => {
          const r = el.getBoundingClientRect()
          return `(${r.x}, ${r.y}, ${r.width}×${r.height})`
        }
        const first = rectOf()
        let last = first
        let still = 0
        let done = false
        const timer = setTimeout(() => {
          if (done) return
          done = true
          reject(new Error(`难度行「${label}」${limitMs} ms 内没有停稳：起点 ${first}，最后 ${rectOf()}（连续不变 ${still} 帧，要 ${frames} 帧）`))
        }, limitMs)
        const step = (): void => {
          if (done) return
          const at = rectOf()
          if (at === last) still++
          else {
            still = 0
            last = at
          }
          if (still >= frames) {
            done = true
            clearTimeout(timer)
            resolve()
          } else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
    { frames: ROW_STILL_FRAMES, limitMs: ROW_STILL_LIMIT_MS, label: version },
  )
}

/**
 * 43n：难度面板的「文字区」（`.ss-row-text`：标题行与副行）。点一行要点它，不要点整行的几何中心：
 * 面板整块右移（选中 / 未展开的状态位移加弧形偏移，`Panel.cs:320-336`），行盒向右伸出列表的裁剪边，整行盒的中心可能落在列表裁剪边之外，
 * 位置随状态位移与动画变。文字区的中心总落在行内。
 */
export function rowBody(row: Locator): Locator {
  return row.locator('.ss-row-text').first()
}

/**
 * 点一行，**除非它已经是选中项**（带 `active`）：点已选中的难度面板 = 开局（官方 `BeatmapCarousel.cs:380-385`，43m-a 起本仓照做）。
 * 要的只是「让这一行成为选中项」的 spec（导入后唯一的一行已被自动选中、刷新后选中被恢复）一律走这里，不再裸写 `row.click()`。
 * 返回是否真的点了。
 *
 * 43m-c（R2）：返回时全局选中也已落定（`globalSettled`）。轮播选中（`active`）立即变，全局选中（楔形、详情、排行榜、点唱机）经 150 ms 防抖才变
 * （官方 `SongSelect.cs:427-467`）；不等的话，调用方紧接着读楔形 / 点唱机会拿到旧值。行上带 `data-diff-key` 时一并等它等于这一行的键。
 * 需要「连点、中间不等」的用例（43d 连点三个难度）传 `{ settle: false }`：它们要的恰恰是点击之间没有等待。
 * 判定与点击之间没有原子性：判定为「未选中」之后、点击落下之前行恰好被选中的话，这一下点击会开局。导入完成、列表稳定之后用不会碰到。
 *
 * 289：点完先确认轮播选中已经是这一行（轮播选中随点击同步变，不是等待防抖），不是就带上「点击实际落在哪个元素上」直接红。
 * Playwright 的落点检查把目标归到最近的 `[role=button]` 祖先（`retarget(node, 'button-link')`）：落在行里任何子元素上都算命中。
 * 行里若有自己吞掉 click 的子控件（293 之前的收藏心形钮），点击就被它吃掉，原先只表现为 15 s 后全局选中等不到这一行。
 */
export async function clickUnlessSelected(row: Locator, opts: { readonly settle?: boolean } = {}): Promise<boolean> {
  const target = row.first()
  const page = target.page()
  // 读状态与装「下一次可信 click 落在哪」的记录器在同一次往返里做：连点的用例（`settle: false`）每一下点击之间不多出往返。
  const state = await target.evaluate((el) => {
    const selected = el.classList.contains('active')
    if (!selected) {
      // document 捕获阶段记下下一次可信 click 的目标（标签、class、最近的 `data-testid`、所在行的键），只给失败消息用。
      const g = globalThis as { __owClickLanded?: string | null }
      g.__owClickLanded = null
      const listener = (e: Event): void => {
        if (!e.isTrusted) return
        document.removeEventListener('click', listener, true)
        const t = e.target
        if (!(t instanceof Element)) {
          g.__owClickLanded = String(t)
          return
        }
        const testid = t.closest('[data-testid]')?.getAttribute('data-testid') ?? ''
        const rowKey = t.closest('[data-diff-key]')?.getAttribute('data-diff-key') ?? ''
        g.__owClickLanded = `<${t.tagName.toLowerCase()}${t.classList.length ? ` class="${[...t.classList].join(' ')}"` : ''}>（最近的 data-testid=${testid || '无'}，所在行=${rowKey || '无'}）`
      }
      document.addEventListener('click', listener, true)
    }
    return {
      selected,
      key: el.closest('[data-diff-key]')?.getAttribute('data-diff-key') ?? null,
      isRow: el.querySelector('.ss-row-text') !== null, // 调用方也会传行里的子元素（如 `.ss-row-title`）：那种本来就点在文字上，原样点
    }
  })
  if (!state.selected) {
    await (state.isRow ? rowBody(target) : target).click()
    if (state.key !== null) {
      const key = state.key
      try {
        await expect.poll(() => isActiveRow(page, key)).toBe(true)
      } catch (err) {
        // 只在失败时多读两样拼消息；通过的路径只有上面这一次轮询。
        const seen = await page
          .evaluate(() => ({
            landed: (globalThis as { __owClickLanded?: string | null }).__owClickLanded ?? '（没有收到可信的 click）',
            active: [...document.querySelectorAll('.ss-row.active')].map((el) => el.getAttribute('data-diff-key') ?? '?'),
          }))
          .catch(() => ({ landed: '（页面读不到）', active: [] as string[] }))
        throw new Error(`点击没有选中这一行（${key}）：click 落在 ${seen.landed}；此刻轮播选中 = ${JSON.stringify(seen.active)}`, { cause: err })
      }
    }
  }
  if (opts.settle !== false) await globalSettled(page, state.key ?? undefined)
  return !state.selected
}

function isActiveRow(page: Page, key: string): Promise<boolean> {
  return page.evaluate((k) => [...document.querySelectorAll('[data-diff-key]')].some((el) => el.getAttribute('data-diff-key') === k && el.classList.contains('active')), key)
}

/** 点集合面板（选推荐难度并展开它）。返回时该面板 `aria-expanded=true`。 */
export async function expandSet(page: Page, title: string): Promise<void> {
  const panel = setPanel(page, title)
  if (!(await revealed(page, panel))) throw new Error(`找不到集合面板「${title}」`)
  await panel.first().click()
  await expect(panel.first()).toHaveAttribute('aria-expanded', 'true')
}

/**
 * 把轮播切成「每个难度单独成行」的旧结构（官方 R1：排序为「按星级」时不成组，每行高 72u）。
 * 只给确实依赖「每个难度一行、一次全部可见」语义的 spec 用，用的地方要在 spec 头注释里写明理由（leader 裁定 2026-10-16 Q6）。
 */
export async function useFlatCarousel(page: Page): Promise<void> {
  // 控件在空库时禁用，导入完成才可用；批量导入可能超过默认的操作超时，先等它可用。
  await expect(page.getByTestId('sort-select')).toBeEnabled({ timeout: 60_000 })
  await selectOption(page.getByTestId('sort-select'), 'difficulty')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(0)
  // 137：排序走 250 ms 防抖，列表是到点那一刻才换成单行结构、面板才开始就位；调用方紧接着按坐标点面板，要等它们到位。
  await panelsSettled(page)
}

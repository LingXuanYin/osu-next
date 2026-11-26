// 05b 撤 `.app-shell` 后的层叠守卫（`.scratch/debts/D28.md`「`.app-shell` 撤销」一节）。
//
// 守的是：选歌页的 `ConfirmDialog` 打开时，它的遮罩（`.cd-overlay`：`position:fixed; inset:0;
// z-index:100`，`ConfirmDialog.svelte`）必须盖住全局工具栏（`.toolbar`：`position:fixed; z-index:50`，
// `Toolbar.svelte`）——模态期间工具栏不可点。为什么会坏：`ConfirmDialog` 挂在**屏幕组件里**，
// `Toolbar` / `NotificationTray` / `FpsMeter` 挂在**屏幕外**（`App.svelte`）；z-index 只在同一个层叠
// 上下文里比较，屏幕内容与工具栏之间只要多出一个会建层叠上下文的祖先（05b 修复轮 11 的 `.app-shell`
// 就是 `isolation: isolate`），遮罩的 100 就被困在里面、整组按 0 参与根上的排序，画到工具栏(50)
// 之下，遮罩底下的工具栏照样能点。36b storyboard 层序、39d 皮肤几何那类验收都不碰「屏外浮层 vs
// 屏内浮层」这一轴，看不见它，所以单独守。探针是 `document.elementFromPoint`（命中测试与绘制同序，
// 命中谁谁就在最上层），取工具栏「主菜单」按钮中心点。用例 1 断言命中遮罩，并真点一下（点到的是
// 遮罩 ⇒ 确认框关闭、仍在选歌页；回归时点到的是按钮 ⇒ 切到主菜单）。用例 2 是拔线自证：同一 build、
// 同一流程，只给遮罩补一个 `isolation: isolate` 的祖先（`.app-shell` 那个形状的最小版），同一探针必须
// 改为命中工具栏按钮——否则用例 1 的绿没有判别力。⚠️ 注入点不能是 SongSelect 的 `<main>`：删除谱面集
// 的确认框在 `SongSelect.svelte` 里是 `</main>` 之后的兄弟节点（不在 `main` 里面），而 `#app` 同时也是
// 工具栏的父节点，给它加 `isolation` 两边一起隔离、相对次序不变——所以用例 2 现场在 `#app` 里插一层包裹元素，
// 先不加 `isolation` 测一次（证明「挪 DOM」本身不改层叠），再用 `addStyleTag` 只加 `isolation`。
// 42 第二段：遮罩现在挂到 body 下（`ConfirmDialog.svelte` 的 `toBody`），不再困在屏幕里；这份守卫仍守层叠顺序。
// 探针命中测试会跳过 inert 子树，所以 `probeToolbarHome` 先临时撤掉页面上所有 inert（确认框打开时工具栏被 inert 挡着；inert 可能在 `#app`，也可能在它的兄弟上），问完原样恢复。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { deleteSetViaMenu } from './helpers/panelMenu293'

/** 用例 2 现场插入的包裹元素的标记属性（只在测试页里存在，不改产品源码）。 */
const PROBE_WRAP_ATTR = 'data-ow-stacking-probe-wrap'

interface ProbeHit {
  /** 命中元素的可读标签（`tag.class[data-testid=…]`），只用于失败信息。 */
  label: string
  /** 命中点落在确认框遮罩（含其后代）上。 */
  inOverlay: boolean
  /** 命中点落在工具栏「主菜单」按钮（含其后代）上。 */
  inToolbarHome: boolean
  /** 命中点落在工具栏（含其后代）上。 */
  inToolbar: boolean
}

/** 取工具栏「主菜单」按钮的中心点，问浏览器这一点最上层是谁。
 *  确认框打开时 inert 挡着工具栏，而命中测试会跳过 inert 子树：不撤掉它，探针问到的就是「工具栏下面那层」，层叠对不对都命中遮罩。
 *  inert 可能在 `#app` 上，也可能在它的兄弟（工具栏本身）上，所以撤掉页面上所有 inert，问完逐个原样恢复（42 第二段：只撤 `#app` 时拔线 M5 测不出回归）。 */
async function probeToolbarHome(page: Page): Promise<ProbeHit> {
  return page.evaluate(() => {
    const home = document.querySelector('[data-testid="toolbar-home"]')
    if (!home) throw new Error('toolbar-home 不在 DOM 里——工具栏被隐藏了，探针无从谈起')
    const lifted = [...document.querySelectorAll('[inert]')]
    const values = lifted.map((el) => el.getAttribute('inert') ?? '')
    for (const el of lifted) el.removeAttribute('inert')
    try {
      const r = home.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      if (!hit) return { label: '(none)', inOverlay: false, inToolbarHome: false, inToolbar: false }
      const cls = typeof hit.className === 'string' ? hit.className.split(' ')[0] : ''
      const testId = hit.getAttribute('data-testid')
      return {
        label: `${hit.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${testId ? `[data-testid=${testId}]` : ''}`,
        inOverlay: hit.closest('[data-testid="confirm-dialog"]') !== null,
        inToolbarHome: hit.closest('[data-testid="toolbar-home"]') !== null,
        inToolbar: hit.closest('[data-testid="toolbar"]') !== null,
      }
    } finally {
      lifted.forEach((el, i) => el.setAttribute('inert', values[i]!))
    }
  })
}

/** 进选歌页、导入一份单难度谱面集、在集合面板的右键菜单里点「删除」（293）⇒ 弹出「删除整份谱面集？」确认框（最便宜的一条
 *  弹 `ConfirmDialog` 的路径：不需要成绩、不需要选中难度，同 `tests/library-management.spec.ts`）。 */
async function openDeleteSetConfirm(page: Page, setId: number, version: string): Promise<void> {
  await gotoSongSelect(page)
  const osu = buildMenuTestOsu({ setId, version, previewTimeMs: 500, lastObjectTimeMs: 2000 })
  const osz = buildMenuTestOsz({ 'fixture.osu': osu }, toneWav(3))
  await page
    .getByTestId('osz-file-input')
    .setInputFiles({ name: `${version}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
  await deleteSetViaMenu(page, page.getByTestId('beatmap-set'))
  // 工具栏必须是**渲染着的**（`toBeVisible` 不看遮挡）——否则下面「命中遮罩」可能只是因为工具栏根本不在。
  await expect(page.getByTestId('toolbar-home')).toBeVisible()
}

test('层叠守卫：选歌页确认框打开时，遮罩盖住工具栏——「主菜单」按钮中心点命中遮罩，点下去只关确认框、不离开选歌页', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await openDeleteSetConfirm(page, 821301, 'StackingGuard')

  const hit = await probeToolbarHome(page)
  console.log(`\n[层叠守卫] 确认框打开时，工具栏「主菜单」中心点命中 ${hit.label}`)
  expect(
    hit.inOverlay,
    `确认框打开时工具栏「主菜单」按钮中心点命中的是 ${hit.label}，不是确认框遮罩 ⇒ 遮罩画在工具栏之下` +
      `（ConfirmDialog 的 z-index 被某个祖先层叠上下文困住了——查屏幕组件与 #app 之间新增的` +
      ` isolation / transform / filter / opacity<1 / 定位元素 z-index / contain:paint，见文件头）`,
  ).toBe(true)
  expect(hit.inToolbar, `命中点 ${hit.label} 落在工具栏里`).toBe(false)

  // 行为面：真点这个位置。点到的是遮罩（`onclick={onCancel}`）⇒ 确认框关闭、仍在选歌页、谱面没被删；
  // 回归时点到的是「主菜单」按钮 ⇒ 切到主菜单。
  const box = await page.getByTestId('toolbar-home').boundingBox()
  expect(box, 'toolbar-home 没有 bounding box').not.toBeNull()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)

  expect(errors).toEqual([])
})

test('层叠守卫 · 拔线自证：给遮罩补一个 isolation:isolate 的祖先（.app-shell 的形状），同一探针必须改为命中工具栏按钮', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await openDeleteSetConfirm(page, 821302, 'StackingGuardMutation')

  // 现场把遮罩包进 `#app` 里的一层（与工具栏同一棵树，才是「困在屏幕那一侧」的形状；遮罩挂到 body 之后它在 #app 外面，
  // 包在 body 里是另一回事）。此刻**不加** isolation。
  const wrapped = await page.evaluate((attr) => {
    const overlay = document.querySelector('[data-testid="confirm-dialog"]')
    const app = document.getElementById('app')
    if (!overlay || !app) return false
    const wrap = document.createElement('div')
    wrap.setAttribute(attr, '')
    app.appendChild(wrap)
    wrap.appendChild(overlay)
    return true
  }, PROBE_WRAP_ATTR)
  expect(wrapped, '找不到确认框遮罩，无法插入包裹层').toBe(true)

  // 单变量前提：只挪 DOM、不加 isolation 时探针必须仍命中遮罩——否则下面的翻转可能来自挪 DOM 本身。
  const plain = await probeToolbarHome(page)
  console.log(`\n[层叠守卫·拔线] 仅包一层（无 isolation）：命中 ${plain.label}`)
  expect(plain.inOverlay, `仅包一层、未加 isolation 时探针命中 ${plain.label}，应仍是遮罩`).toBe(true)

  // 拔线：只给包裹层加 isolation（运行期注入，同一 build）。
  await page.addStyleTag({ content: `[${PROBE_WRAP_ATTR}]{isolation:isolate}` })
  const isolation = await page.evaluate(
    (attr) => getComputedStyle(document.querySelector(`[${attr}]`)!).isolation,
    PROBE_WRAP_ATTR,
  )
  expect(isolation, '包裹层的 isolation 没生效 ⇒ 拔线没落地').toBe('isolate')

  const trapped = await probeToolbarHome(page)
  console.log(`[层叠守卫·拔线] 包裹层 isolation:isolate：命中 ${trapped.label}`)
  expect(
    trapped.inToolbarHome,
    `遮罩被困进 isolation 祖先后，探针命中的仍是 ${trapped.label}、不是工具栏「主菜单」按钮` +
      ` ⇒ 这支探针看不见「遮罩被困在工具栏之下」这类回归，用例 1 的绿没有判别力`,
  ).toBe(true)
  expect(trapped.inOverlay, `命中点 ${trapped.label} 仍在遮罩里`).toBe(false)

  expect(errors).toEqual([])
})

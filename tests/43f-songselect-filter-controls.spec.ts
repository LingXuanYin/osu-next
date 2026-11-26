// 43f 号追加票（DEBTS D69 + D76）：选歌页筛选栏「控件语言」、匹配数状态行与空闲态 Esc。
//
// 期望值的唯一来源是 `src/screens/SongSelect.svelte` 的 `<style>` 里那条「43f 官方规则表」
// （常量在同一处的 `--ss-filter-*` 自定义属性上，官方 `file:line` 逐行写在那里）——这里**不**
// 重新推导官方值，只把「同一行内所有控件字号一致、高度一致，且等于规则表」这条契约钉住；
// 引用官方源码的行号写在断言消息里，便于对着规则表读。
//
// **规则表里的长度单位是选歌页单位 u，不是 px**（官方 `FilterControl` 活在两层缩放链里；
// u = min(W/1024, (H − 40·s1)/768)，`songSelectLayout.ts:144-147`）。所以每条尺寸断言都是「N × u」：
// u 从 `<main data-testid="song-select">` 的计算样式里读 `--ss-u`（px 长度），并与同一条闭式公式独立对一遍；
// 尺寸断言在**两个 u 不同的视口**（1280×720：u ≈ 0.889；1920×1080：u ≈ 1.333）各跑一遍——
// 写死 px 的实现只在 u = 1 时对，在这两个视口都会红（最小的 N·|1−u| = 12 × 0.111 = 1.33px，远大于下面的容差）。
//
// 断言组：
//   FONT/HEIGHT  每行内所有控件的 computed font-size 相同、渲染高相同，且 = N × u
//                （行 1 搜索框 54 高、键入字号 20、占位字号 21、文字区 42；行 2 其余控件 30 高、字号 16）；
//                行内控件间距 5、圆角 7、下拉三角宽 10 高 6，同样按 u。
//                占位 21 不是字面量，是官方的结构性规则 0.5 × (54 − 12)，推导见 `SongSelect.svelte` 规则表「其占位文字」。
//   RATIO        搜索框高 ÷ 左列标题字号 = 54 / 32，与 u 无关——不读 `--ss-u`、不依赖产品算出的 u，直接比同屏两个被测物，
//                这是对「筛选栏与左列同比缩放」的独立证据。
//   STATUS       搜索框底部的匹配数状态行（官方 `ShearedFilterTextBox.cs:35-51` + `SongSelect.cs:896`）：
//                数 = 通过筛选的**难度**个数（不是谱面集个数、不含软隐藏、不含分组标题）并随筛选变化；文字区之下、盒内；
//                12 单位高 / 字号、semibold、正立、颜色取本仓 `--warning` 而不是官方 hex。千分位格式见 `songSelectMatchCount.test.mts`。
//   SHEAR        每个控件的形状层都带斜切，**方向与本仓既有两处同号**（43d 的 `.ss-wedge-decoration`
//                `matrix(1, 0, -0.2, 1, 0, 0)`、`MainMenuButton` 的 `skewX(-shear-angle)`）：矩阵的斜切分量 c ≈ −0.2
//                （竖边呈「/」）；同时控件本体及其文字**不带任何变换**（官方「本体斜切、正文正立」）。斜切是角度，不随 u 变。
//                第 1–3 轮的实现把符号写反，当时没有这条断言，
//                靠看图也没看出来——这条是为它补的。
//   D76-1        搜索框有焦点且有文字 + Esc ⇒ 文字清空、仍在选歌页（官方
//                `FocusedTextBox.cs:86-93`：`ClearTextOnBackKey` 且 `Text.Length > 0` ⇒ 清空并吃掉按键）。
//   D76-1b       文字非空、焦点已移到别的筛选控件（排序下拉 / 排序方向按钮）+ Esc ⇒ 仍清空文字、仍在选歌页：官方搜索框占着焦点
//                （`FilterControl.cs:132` `HoldFocus = true`、`FocusedTextBox.cs:103` `RequestsFocus => HoldFocus`），`:84` 的 `!HasFocus` 在选歌页上从不成立；
//                本仓不占焦点，所以不能把「焦点在框里」当前提（leader 裁定 2026-10-13）。
//   D76-1c       页脚面板（Mods / Options）打开 + 搜索框有字 + Esc ⇒ 先关面板、文字不动、仍在选歌页；第二发清文字；第三发回主菜单。
//                去掉「焦点必须在搜索框里」之后，只剩分支顺序挡着空闲态那一支，这条把顺序钉住。
//   D76-4        输入法组合中的 Esc（`isComposing` / `keyCode 229`）属于输入法：不清文字、不离开选歌页、不被 preventDefault，面板分支同样不动。
//   D76-2        搜索框空 + Esc ⇒ 回主菜单（官方「控件吃不掉就轮到屏幕返回」；本仓 = `handleFooterBack()`）。
//   D76-3        同一次按住不放的自动重复（`event.repeat`）不得把选歌页带出去
//                （官方 `FocusedTextBox.cs:81-82` `if (e.Repeat) return false`）。
// 43o 改动（原因码见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：
// C1、C7（原因码见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：
//   - 单难度夹具（`songSelectWithLibrary` 的三份、Esc 用例里的 1 / 3 个匹配）在默认结构下是集合面板，数量断言改按 `beatmap-set` 数；
//   - 匹配数状态行（STATUS）数的是通过筛选的**难度**个数。原先拿它和 DOM 里 `beatmap-row` 数逐项比对，默认结构里难度面板只在集合展开时才挂载，
//     这个比对不再成立。「匹配数 = 各集合难度之和」改读集合面板上的色块：`set-spread-chip[data-visible="true"]` 每个通过筛选的难度一个（三份夹具难度数都不超过 11，
//     不进「+N」溢出），同时数集合面板个数，两个口径分开断言；软隐藏的难度不在 `item.rows` 里，色块 `data-visible=false`，不计入；
//   - 要软隐藏 / 收藏「第一行」的地方，先 `selectDifficulty` 选定那个难度（展开集合里才有它的难度面板，动作在面板的右键菜单里），不再依赖「第一行恰好是 alpha 的第一个难度」；
//   - 分组下：分组标题数不变；难度面板数改成点开标题之后数集合面板（R14 点标题只切换展开）。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { globalSettled } from './helpers/songSelect43m'
import { hideRowViaMenu, toggleFavouriteViaMenu } from './helpers/panelMenu293'

/** 规则表（`SongSelect.svelte` 的 `--ss-filter-*`，**单位 u**）——本文件独立写一遍，不 import 产品的值：
 *  产品改了而预期没改时，这里应该红。 */
const RULE = {
  /** `ShearedSearchTextBox.cs:54` 的 42 + `ShearedFilterTextBox.cs:13` 的 12 */
  searchHeight: 54,
  /** `FilterControl.cs:164`（`Height = 30f`）/ `ShearedDropdown.cs:154` 的 7+16+7 */
  controlHeight: 30,
  /** `OsuFont.cs:20` `DEFAULT_FONT_SIZE = 16`（第 2、3 行；官方同一行有 16 / 17 两种，取 16，理由见产品规则表「裁定 2」） */
  fontSize: 16,
  /** `ShearedSearchTextBox.cs:147` `GetDrawableCharacter`：搜索框里键入的字符 */
  searchTyped: 20,
  /** `ShearedFilterTextBox.cs:13` `filter_text_size = 12`：状态行字号，也是搜索框比普通版多出来的高度 */
  status: 12,
  /** `ShearedButton.cs:20` `CORNER_RADIUS = 7` */
  radius: 7,
  /** `FilterControl.cs:121,178,180`：行距 / 列间距 */
  gap: 5,
  /** `ShearedDropdown.cs:179-187` 的 ChevronDown，Size 10（宽高都是 10 单位；46i 起是共用下拉里的 SVG 图标，不再是 CSS 边框三角） */
  chevronW: 10,
  chevronH: 10,
  /** 官方 `Margin.Left = -1`（`ShearedFilterTextBox.cs:40`）；控件左右内边距 12 是本仓自选（官方下拉头 10、按钮正文 15） */
  statusLeft: -1,
  pad: 12,
  /** 状态行字形上抬 2（本仓自选，中文字形占满字身）⇒ 行高 = 12 − 2 × 2 */
  statusLift: 2,
  /** 左列标题字号：`.ss-title { font-size: calc(var(--ss-u) * 32) }`（43d 已接 u），是筛选栏要对齐的「同屏邻居」 */
  leftTitle: 32,
  /** 官方 `Colour = colours.Yellow`（`ShearedFilterTextBox.cs:41`）= `#ffcc22`；本仓不得抄这个 hex（SPEC §0） */
  officialYellow: 'rgb(255, 204, 34)',
} as const

/** 占位字号（单位 u）：官方 `size: FontSize`（`ShearedSearchTextBox.cs:118`）是结构性规则——
 *  `TextBox.cs:917-920` `FontSize => TextContainer.DrawSize.Y`、`:643` 每次布局重设占位字号、`OsuTextBox.cs:76` `TextContainer.Height = 0.5f`、
 *  `ShearedFilterTextBox.cs:49` 再乘 `(DrawHeight − 12)/DrawHeight` ⇒ 0.5 × (54 − 12)。写成算式，不写字面量 21。 */
const PLACEHOLDER = 0.5 * (RULE.searchHeight - RULE.status)

/** 容差（px）：被测量是 `N × u` 的像素长度，误差来源只有两个——
 *   ① Blink 的布局单位是 1/64 px（`LayoutUnit`），一个盒子的渲染高 / 两盒之间的间距各由至多两条边各 ≤ 1/64 的取整合成，
 *      所以几何量的误差 ≤ 2/64 px；
 *   ② 计算样式里 `font-size` 与 `--ss-u` 的序列化精度（`font-size` 约 4 位小数 ⇒ ≤ 1e-4 px；`--ss-u` 是 JS 数的全精度）。
 *  取 `2/64` 覆盖两者（≈ 0.031px）。它必须**远小于**一个写死 px 的实现与正确实现的差：这个差在两个视口里最小是
 *  N·|1 − u|，最小的 N 是 12（状态行）⇒ 12 × 0.111 = 1.33px，比容差大 40 倍以上，断言有判别力。
 *  例外：`border-*-width` 在 Blink 里**按整数设备像素向下取整**（下拉三角靠左/右/上边框画出来；实测 u = 1.3330 时左右边框各 5u = 6.665 读出 6），
 *  不是 `N × u` 的连续量。那一项直接断言「= floor(N × u)」（精确相等，不留容差）：写死 px 的实现读出 5 / 6，
 *  与 floor(5 × 0.889) = 4、floor(6 × 0.889) = 5、floor(5 × 1.333) = 6、floor(6 × 1.333) = 7 在两个视口里都不相等。 */
const TOL_PX = 2 / 64

/** 官方两层缩放链的闭式（`songSelectLayout.ts:144-147`）——**独立于产品代码**再写一遍，只用来校对读到的 `--ss-u`。 */
function officialU(w: number, h: number): number {
  const s1 = Math.min(w / 1024, h / 768)
  return Math.min(w / 1024, (h - 40 * s1) / 768)
}

/** 两个 u 不同的视口：一个写死 px 的实现至多在其中一个（u = 1）上蒙对，实际上两个都不是 1。 */
const VIEWPORTS = [
  { label: '1280×720', width: 1280, height: 720 },
  { label: '1920×1080', width: 1920, height: 1080 },
] as const

/** 43d 交付后的固定行（43c spec 的 `FILTER_ROWS` 同值）。 */
const ROWS: Record<string, readonly string[]> = {
  '1': ['search-input'],
  '2': ['sort-select', 'sort-direction', 'group-select'],
}

interface ControlFacts {
  id: string
  row: string | null
  /** 控件里**文字**的字号：搜索框 = 键入的字符（`<input>` 自己的字号），其余 = 占位盒的字号。 */
  fontSize: number
  /** 仅搜索框：`::placeholder` 的 computed 字号；其余为 NaN。 */
  placeholderFontSize: number
  /** 仅搜索框：`<input>`（文字区）的渲染高；其余为 NaN。 */
  textAreaHeight: number
  /** 控件占位盒的渲染高：搜索框 = 整个 `.ss-search`（文字区 + 状态行），其余 = 控件占位盒。 */
  height: number
  left: number
  right: number
  /** 形状层 `::before` 的 transform 矩阵的斜切分量 c（`matrix(a, b, c, d, e, f)` 的第 3 项）；没有形状层时为 NaN。 */
  shearC: number
  /** 形状层的圆角（px）与描边宽（px）。 */
  shapeRadius: number
  shapeBorder: number
  /** 仅两个下拉：触发器里 `.dd-chevron` 图标的渲染宽与高；其余为 NaN。 */
  chevronW: number
  chevronH: number
  /** 控件本体的 computed `transform`——应是 `none`。 */
  selfTransforms: Record<string, string>
}

/** 读 `--ss-u`（`<main data-testid="song-select">` 上写的 px 长度）与左列标题字号。 */
async function readUnits(page: Page): Promise<{ u: number; titleFont: number }> {
  return page.evaluate(() => {
    const main = document.querySelector('[data-testid="song-select"]') as HTMLElement
    const title = document.querySelector('.ss-title') as HTMLElement | null
    return {
      u: parseFloat(getComputedStyle(main).getPropertyValue('--ss-u')),
      titleFont: title ? parseFloat(getComputedStyle(title).fontSize) : Number.NaN,
    }
  })
}

/** 量每个控件的 computed 字号、渲染高、间距、圆角、斜切、本体是否带变换。
 *
 *  量的是**这一行里那个「控件占位盒」**，它不总是 `data-testid` 指向的那个元素自己：
 *   · 搜索框的**形状层**：`<input>` 是替换元素，没有 `::before` 生成盒；形状层挂在外层包装层（`.ss-search`）上。
 *     下拉（46i 共用下拉）的触发器是 `<button>`，形状层就是它自己的 `::before`。
 *  字号一律量「这一行的控件占位盒」：`<input>` 自己不继承 font（默认 13.33px Arial），
 *  量控件自己测不出 D69 那条「继承正文 16px」的缺陷。 */
async function measure(page: Page): Promise<ControlFacts[]> {
  return page.evaluate((ids) => {
    const ids_ = ids as string[]
    const out: ControlFacts[] = []
    const px = (v: string): number => parseFloat(v)
    // 形状层是 `::before`，斜切是它的 `transform: skewX(...)`，computed 值为 `matrix(a, b, c, d, e, f)`，
    // 其中 c = tan(斜切角)。`none` / 非 matrix ⇒ NaN。
    const shearC = (el: Element): number => {
      const t = getComputedStyle(el, '::before').transform
      if (!t.startsWith('matrix(')) return Number.NaN
      return parseFloat(t.slice(7, -1).split(',')[2]!)
    }
    for (const id of ids_) {
      const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
      if (!el) continue
      const isSearch = id === 'search-input'
      const holder = isSearch ? (el.closest('.ss-search') ?? el) : el
      const shapeHost = el.closest('.ss-search') ?? holder
      const selfTransforms: Record<string, string> = { [id]: getComputedStyle(el).transform }
      const rect = holder.getBoundingClientRect()
      const before = getComputedStyle(shapeHost, '::before')
      const chevron = el.matches('[data-dropdown-trigger]') ? el.querySelector('.dd-chevron') : null
      const chevronRect = chevron ? chevron.getBoundingClientRect() : null
      out.push({
        id,
        row: el.closest('[data-filter-row]')?.getAttribute('data-filter-row') ?? null,
        // 搜索框量 `<input>` 自己（键入的字符落在它身上）；其余量占位盒（见函数头注释）。
        fontSize: px(getComputedStyle(isSearch ? el : holder).fontSize),
        placeholderFontSize: isSearch ? px(getComputedStyle(el, '::placeholder').fontSize) : Number.NaN,
        textAreaHeight: isSearch ? el.getBoundingClientRect().height : Number.NaN,
        height: rect.height,
        left: rect.left,
        right: rect.right,
        shearC: shearC(shapeHost),
        shapeRadius: px(before.borderTopLeftRadius),
        shapeBorder: px(before.borderTopWidth),
        chevronW: chevronRect ? chevronRect.width : Number.NaN,
        chevronH: chevronRect ? chevronRect.height : Number.NaN,
        selfTransforms,
      })
    }
    return out
  }, Object.values(ROWS).flat())
}

function fixture(setId: number, title: string) {
  const osu = buildMenuTestOsu({ setId, version: '43f-controls', title, previewTimeMs: 300, lastObjectTimeMs: 3000 })
  return { name: `43f-${setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(1)) }
}

/** 进选歌页、导三份谱面（有曲库时控件才是可用态——空库时它们 `disabled`，而禁用态的
 *  `opacity` 与 `cursor` 不改变字号/高度，但「可用态」才是被验收的那个状态）。 */
async function songSelectWithLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([fixture(874601, '43f controls 01'), fixture(874602, '43f controls 02'), fixture(874603, '43f controls 03')])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 60_000 })
}

/** `实测 ≈ units × u`（容差 `TOL_PX`）；失败信息带上 u、期望的 px 与官方单位数，读起来是「应有 N 单位 = X px」。 */
function expectUnits(actual: number, units: number, u: number, what: string, tol = TOL_PX): void {
  const want = units * u
  expect(Math.abs(actual - want), `${what}：应 = ${units} 单位 × u(${u}) = ${want}px；实测 ${actual}px（容差 ${tol}px）`).toBeLessThanOrEqual(tol)
}

test('两个视口的 u 差得够大（写死 px 的实现不可能同时在两个视口上蒙对）', () => {
  const small = officialU(VIEWPORTS[0].width, VIEWPORTS[0].height)
  const large = officialU(VIEWPORTS[1].width, VIEWPORTS[1].height)
  expect(small).toBeCloseTo(0.8889, 3)
  expect(large).toBeCloseTo(1.3330, 3) // (1080 − 40 × 1.40625) / 768 = 1.3330078125，不是 4/3
  expect(Math.abs(1 - small) * RULE.status, '最小 N 在较小 u 下与写死 px 的差').toBeGreaterThan(1)
  expect(Math.abs(1 - large) * RULE.status).toBeGreaterThan(1)
})

for (const vp of VIEWPORTS) {
  test.describe(`43f 筛选栏控件语言 @${vp.label}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('同一行内每个控件的字号与高度一致，且 = 官方规则表 N × u（D69）', async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWithLibrary(page)
      const { u, titleFont } = await readUnits(page)
      // 校对仪器：读到的 `--ss-u` 必须等于独立再写一遍的闭式（否则下面所有「N × u」都在量一把歪尺）。
      expect(Math.abs(u - officialU(vp.width, vp.height)), `--ss-u 应 = 闭式 u = min(W/1024, (H−40·s1)/768)；读到 ${u}`).toBeLessThan(1e-6)

      const facts = await measure(page)
      expect(facts.length, '筛选栏控件应全部量到').toBe(Object.values(ROWS).flat().length)

      for (const [row, ids] of Object.entries(ROWS)) {
        const inRow = facts.filter((f) => f.row === row)
        expect(inRow.map((f) => f.id).sort(), `第 ${row} 行的成员应与 43d 基线一致`).toEqual([...ids].sort())
        const fontUnits = row === '1' ? RULE.searchTyped : RULE.fontSize
        const heightUnits = row === '1' ? RULE.searchHeight : RULE.controlHeight
        for (const f of inRow) {
          expectUnits(f.fontSize, fontUnits, u, `${f.id} 的字号（第 1 行键入 20：ShearedSearchTextBox.cs:147；其余 16：OsuFont.cs:20）`)
          expectUnits(f.height, heightUnits, u, `${f.id} 的渲染高（官方 ShearedSearchTextBox.cs:54+ShearedFilterTextBox.cs:13 / FilterControl.cs:164）`)
          expectUnits(f.shapeRadius, RULE.radius, u, `${f.id} 形状层圆角（ShearedButton.cs:20 CORNER_RADIUS）`)
          // 方向与大小：skewX(-11.31deg) ⇒ c = -tan(11.31deg) = -0.2（OsuGame.cs:113 SHEAR = 0.2，符号随 43d 的楔形与 MainMenuButton）；是角度，不随 u。
          expect(f.shearC, `${f.id} 的形状层斜切分量应 ≈ -0.2（竖边呈「/」，与 43d 楔形同向）；实测 c = ${f.shearC}`).toBeCloseTo(-0.2, 2)
          // 1px 细描边：保留 px（规则表头注释「保留 px 的只有两类」①），不随 u。
          expect(f.shapeBorder, `${f.id} 形状层描边保持 1px 发丝线`).toBe(1)
          // 本体与文字不带变换：斜切只在形状层，文字保持正立（官方「本体斜切、正文反向」的等价物）。
          for (const [name, transform] of Object.entries(f.selfTransforms)) expect(transform, `${name} 本体不该带变换（文字必须正立）；实测 ${transform}`).toBe('none')
        }
      }

      // 行内间距：第 2 行相邻两控件的空隙 = 5 单位（FilterControl.cs:178,180）。
      const row2 = facts.filter((f) => f.row === '2').sort((a, b) => a.left - b.left)
      for (let i = 1; i < row2.length; i++) {
        expectUnits(row2[i]!.left - row2[i - 1]!.right, RULE.gap, u, `第 2 行 ${row2[i - 1]!.id} → ${row2[i]!.id} 的间距（FilterControl.cs:178,180）`)
      }

      // 搜索框的占位字号与文字区高度（读 `::placeholder` 的 computed 样式）。
      const search = facts.find((f) => f.id === 'search-input')!
      expectUnits(search.placeholderFontSize, PLACEHOLDER, u, '占位字号 = 文字区高度的一半 = 0.5 × (54 − 12)（官方 TextBox.cs:643,917-920 + OsuTextBox.cs:76 + ShearedFilterTextBox.cs:49）')
      expectUnits(search.textAreaHeight, RULE.searchHeight - RULE.status, u, '文字区 = 54 − 12（官方 ShearedFilterTextBox.cs:49-50：文字区缩到 DrawHeight − 12）')

      // 下拉箭头：ChevronDown 图标，宽高各 10 单位（SVG 渲染盒不取整，按 TOL_PX 比）。
      for (const id of ['sort-select', 'group-select']) {
        const f = facts.find((x) => x.id === id)!
        expectUnits(f.chevronW, RULE.chevronW, u, `${id} 下拉箭头的宽（ShearedDropdown.cs:179-187 ChevronDown Size 10）`)
        expectUnits(f.chevronH, RULE.chevronH, u, `${id} 下拉箭头的高（同上）`)
      }

      // 与同屏左列的相对比例：搜索框高 ÷ 左列标题字号 = 54 / 32，不经过 `--ss-u`——直接比两个被测物。
      expect(Number.isFinite(titleFont), '左列标题（.ss-title）应在选歌页里').toBe(true)
      expect(Math.abs(search.height - (RULE.searchHeight / RULE.leftTitle) * titleFont), `搜索框高 ${search.height} ÷ 左列标题字号 ${titleFont} 应 = ${RULE.searchHeight}/${RULE.leftTitle}`).toBeLessThanOrEqual(TOL_PX)

      // 行 1 与行 2 的搜索框/其余控件高度不是同一个值——写死这条，防「统一成一个高度」的误改。
      expect(RULE.searchHeight).not.toBe(RULE.controlHeight)
      expect(errors).toEqual([])
    })

    test('控件不可用（空库）时字号与高度不变，禁用只是灰化', async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      await expect(page.getByTestId('empty-library')).toBeVisible()
      const { u } = await readUnits(page)
      expect(Math.abs(u - officialU(vp.width, vp.height))).toBeLessThan(1e-6)
      const facts = await measure(page)
      for (const f of facts) {
        expectUnits(f.fontSize, f.id === 'search-input' ? RULE.searchTyped : RULE.fontSize, u, `空库：${f.id} 的字号不该因为禁用而变`)
        expectUnits(f.height, f.row === '1' ? RULE.searchHeight : RULE.controlHeight, u, `空库：${f.id} 的渲染高不该因为禁用而变`)
      }
      // 空库不是「加载中」：官方没有单独的空库分支，筛选完成后照写 MatchesCount(0)（SongSelect.cs:894-896）。
      await expect(page.getByTestId('search-match-count')).toHaveText('0 个匹配')
      expect(errors).toEqual([])
    })
  })
}

/** 一份有 `versions.length` 个难度的谱面集。 */
function fixtureMulti(setId: number, title: string, versions: readonly string[]) {
  const files: Record<string, string> = {}
  versions.forEach((version, i) => {
    files[`d${i}.osu`] = buildMenuTestOsu({ setId, version, title, previewTimeMs: 300, lastObjectTimeMs: 3000 })
  })
  return { name: `43f-${setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz(files, toneWav(1)) }
}

/** 3 个谱面集 / 6 个难度：数「难度」还是数「谱面集」会得出 6 与 3，分得开。 */
async function songSelectWithMultiDifficultyLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles([
    fixtureMulti(874701, '43f counts alpha', ['Easy', 'Hard', 'Insane']),
    fixtureMulti(874702, '43f counts beta', ['Normal']),
    fixtureMulti(874703, '43f counts gamma', ['Hard', 'Expert']),
  ])
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 60_000 })
}

test.describe('43f 搜索框匹配数状态行', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('数的是通过筛选的难度个数，并随搜索 / 软隐藏 / 分组变化', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithMultiDifficultyLibrary(page)
    const status = page.getByTestId('search-match-count')
    const sets = page.getByTestId('beatmap-set')
    // 通过筛选的难度个数 = 集合面板色块里 `data-visible="true"` 的个数（每个通过筛选的难度一个；夹具难度数都 ≤ 11，没有溢出的「+N」）。
    const matchedChips = page.locator('[data-testid="set-spread-chip"][data-visible="true"]')

    // 3 个集合、6 个难度：官方数的是难度（BeatmapCarousel.cs:64 `Filters.Last().BeatmapItemsCount`）。
    await expect(status, '数难度（6），不是数谱面集（3）').toHaveText('6 个匹配')
    await expect(sets).toHaveCount(3)
    await expect(matchedChips, '色块里通过筛选的难度之和也是 6').toHaveCount(6)

    // 搜索收窄：只留 alpha 集的 3 个难度。数跟着变——不是库里的总数，也不是集合数（1）。
    await page.getByTestId('search-input').fill('title:"43f counts alpha"')
    await expect(sets).toHaveCount(1)
    await expect(matchedChips).toHaveCount(3)
    await expect(status, '搜索收窄后数应跟着变成 3').toHaveText('3 个匹配')

    // 一条也没有。
    await page.getByTestId('search-input').fill('zzz-43f-no-such-title')
    await expect(sets).toHaveCount(0)
    await expect(matchedChips).toHaveCount(0)
    await expect(status, '筛到 0 条时照写 0（官方 SongSelect.cs:894-896）').toHaveText('0 个匹配')

    // 清空回到全部。
    await page.getByTestId('search-input').fill('')
    await expect(sets).toHaveCount(3)
    await expect(matchedChips).toHaveCount(6)
    await expect(status).toHaveText('6 个匹配')

    // 软隐藏的难度不在轮播里 ⇒ 不计入（官方轮播里同样没有它）。
    await selectDifficulty(page, { set: '43f counts alpha', version: 'Easy' })
    await hideRowViaMenu(page, 'Easy') // 难度面板右键菜单的「隐藏」
    await expect(matchedChips).toHaveCount(5)
    await expect(status, '软隐藏的难度不计入').toHaveText('5 个匹配')

    // 状态行的数始终等于「各集合通过筛选的难度之和」（同一时刻读两边，不靠各自的 await 间隙）。
    const shown = await page.evaluate(() => ({
      text: document.querySelector('[data-testid="search-match-count"]')!.textContent,
      rows: document.querySelectorAll('[data-testid="set-spread-chip"][data-visible="true"]').length,
    }))
    expect(shown.text).toBe(`${shown.rows} 个匹配`)
    expect(errors).toEqual([])
  })

  test('开着分组时，数 = 难度行数，不含分组标题（官方 BeatmapCarouselFilterGrouping.cs:124-129 只数谱面项）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithMultiDifficultyLibrary(page)
    const status = page.getByTestId('search-match-count')
    const sets = page.getByTestId('beatmap-set')
    const headers = page.getByTestId('group-header')

    // 收藏一行再按「收藏」分组：官方只有一个「Favourites」组、只列收藏的难度（`BeatmapCarouselFilterGrouping.cs:232-235,477-482`，293），
    // 数是分组之后的难度数（`Filters.Last()` 是分组那一道，`:126,149` 只数进了组的）⇒ 1 个分组标题、数 = 1。
    await selectDifficulty(page, { set: '43f counts alpha', version: 'Easy' })
    await toggleFavouriteViaMenu(page, 'Easy')
    await selectOption(page.getByTestId('group-select'), 'favourites')
    await expect(headers, '「收藏」分组只有一个分组标题').toHaveCount(1)
    await expect(status, '1 个难度行 + 1 个分组标题：数是 1，不是 2').toHaveText('1 个匹配')

    // 换成按标题分组（6 个难度都进组），再收窄搜索：数仍是难度行数，标题数不进数。
    await selectOption(page.getByTestId('group-select'), 'title')
    await expect(status, '6 个难度行 + 分组标题：数是 6').toHaveText('6 个匹配')
    await expect(headers).not.toHaveCount(0)
    await page.getByTestId('search-input').fill('title:"43f counts gamma"')
    await expect(status, '2 个难度行 + 分组标题：数是 2').toHaveText('2 个匹配')
    const headerCount = await headers.count()
    expect(headerCount, '收窄后仍有分组标题在列表里').toBeGreaterThanOrEqual(1)
    await expect(status, `2 个难度行 + ${headerCount} 个分组标题：数是 2`).toHaveText('2 个匹配')
    expect(errors).toEqual([])
  })

  for (const vp of VIEWPORTS) {
    test(`状态行在搜索框里、文字区之下；12 单位、semibold、正立、颜色取本仓 --warning @${vp.label}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const errors = collectPageErrors(page)
      await songSelectWithMultiDifficultyLibrary(page)
      const { u } = await readUnits(page)

      const g = await page.evaluate(() => {
        const input = document.querySelector('[data-testid="search-input"]') as HTMLInputElement
        const box = input.closest('.ss-search') as HTMLElement
        const status = document.querySelector('[data-testid="search-match-count"]') as HTMLElement
        const r = (e: Element) => {
          const b = e.getBoundingClientRect()
          return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }
        }
        const cs = getComputedStyle(status)
        // 本仓 --warning 解析成的 computed 颜色：用同一环境里的探针元素取，不手写 hsl 换算。
        const probe = document.createElement('span')
        probe.style.color = 'var(--warning)'
        document.body.appendChild(probe)
        const warning = getComputedStyle(probe).color
        probe.remove()
        return {
          input: r(input),
          box: r(box),
          status: r(status),
          inputPaddingLeft: parseFloat(getComputedStyle(input).paddingLeft),
          fontSize: parseFloat(cs.fontSize),
          lineHeight: parseFloat(cs.lineHeight),
          fontWeight: cs.fontWeight,
          color: cs.color,
          warning,
          transforms: { status: cs.transform, box: getComputedStyle(box).transform, input: getComputedStyle(input).transform },
          describedBy: input.getAttribute('aria-describedby'),
          statusId: status.id,
        }
      })

      // 位置：在搜索框盒内，且在文字区之下（官方 ShearedFilterTextBox.cs:45-51：文字区缩到上面 DrawHeight − 12，状态行在下面那 12）。
      expect(g.status.top, '状态行不得压进文字区').toBeGreaterThanOrEqual(g.input.bottom - TOL_PX)
      expect(g.status.bottom, '状态行不得超出搜索框底边').toBeLessThanOrEqual(g.box.bottom + TOL_PX)
      expect(g.status.left, '状态行在搜索框左缘之内').toBeGreaterThanOrEqual(g.box.left - TOL_PX)
      expect(g.status.right, '状态行在搜索框右缘之内').toBeLessThanOrEqual(g.box.right + TOL_PX)
      expectUnits(g.input.height, RULE.searchHeight - RULE.status, u, '文字区高 = 54 − 12')
      expectUnits(g.status.height, RULE.status, u, '状态行高（ShearedFilterTextBox.cs:13）')
      expectUnits(g.fontSize, RULE.status, u, '状态行字号（ShearedFilterTextBox.cs:39 size: 12）')
      expectUnits(g.lineHeight, RULE.status - 2 * RULE.statusLift, u, '状态行行高 = 12 − 2 × 上抬量 2（本仓自选：中文字形不压下边框）')
      // 左缘 = 文字左缘 + 官方 Margin.Left = -1（:40）；文字左缘 = 控件左内边距 12（本仓自选，随 u）。
      expectUnits(g.inputPaddingLeft, RULE.pad, u, '搜索框左内边距（本仓自选 12）')
      expectUnits(g.status.left - g.input.left, RULE.pad + RULE.statusLeft, u, '状态行左缘 = 文字左缘 + Margin.Left(−1)（官方 :40）')
      expect(Number(g.fontWeight), 'semibold（官方 FontWeight.SemiBold，:39）').toBeGreaterThanOrEqual(600)

      // 颜色：本仓 --warning；不是官方 Yellow 的 hex。
      expect(g.color, '颜色应是本仓 --warning（SPEC §0：不抄官方 hex）').toBe(g.warning)
      expect(g.color, '不得是官方 Yellow #ffcc22').not.toBe(RULE.officialYellow)

      // 正立：状态行、它所在的盒、输入框本体都不带变换（斜切只在形状层 ::before 上）。
      for (const [name, t] of Object.entries(g.transforms)) expect(t, `${name} 不该带变换（文字正立）`).toBe('none')

      // 无障碍关联：输入框把状态行当作描述。
      expect(g.describedBy).toBe(g.statusId)
      expect(errors).toEqual([])
    })
  }
})

test.describe('43f 空闲态 Esc（DEBTS D76）', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('搜索框有焦点且有文字：Esc 只清空文字，留在选歌页', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    const search = page.getByTestId('search-input')
    await search.click()
    await expect(search).toBeFocused()
    await search.fill('43f controls 01')
    await expect(search).toHaveValue('43f controls 01')
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)

    await page.keyboard.press('Escape')

    await expect(search, 'Esc 应清空搜索框（官方 FocusedTextBox.cs:86-93），不是离开选歌页').toHaveValue('')
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(page.getByTestId('main-menu')).toHaveCount(0)
    // 文字清空后筛选真的放开了（清的是同一个状态，不是只把 dom 值抹掉）。
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
    expect(errors).toEqual([])
  })

  test('文字非空、焦点已移到别的筛选控件：Esc 仍只清空文字，留在选歌页（官方搜索框占着焦点，裁定 2026-10-13）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    const search = page.getByTestId('search-input')
    const activeId = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null)

    // 官方选歌页的搜索框 `HoldFocus = true`（FilterControl.cs:132；FocusedTextBox.cs:103 `RequestsFocus => HoldFocus`），
    // 所以 FocusedTextBox.cs:84 的 `if (!HasFocus) return false` 在选歌页上从不成立。本仓不占焦点：玩家键入后可以点别的控件，
    // 这时再按 Esc 也必须是「清文字」，而不是被直接送回主菜单。

    // ① 焦点在排序下拉。
    await search.click()
    await search.fill('43f controls 01')
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
    await page.getByTestId('sort-select').focus()
    expect(await activeId(), '前提：焦点已离开搜索框，落在排序下拉').toBe('sort-select')
    await page.keyboard.press('Escape')
    await expect(search, '焦点在排序下拉时 Esc 也应清空搜索框').toHaveValue('')
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(page.getByTestId('main-menu')).toHaveCount(0)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)

    // ② 焦点在排序方向按钮。
    // 43l（leader 裁定 2026-10-16 Q3）原值 → 新值 + 理由：原值是**真点击**排序方向按钮（点击后焦点落在按钮上，同时翻转了排序方向）；
    // 新值是 `.focus()`（键盘停放，与①③同形）。理由：搜索框常驻焦点之后，真鼠标点击落定会把焦点收回搜索框（官方：点不接受焦点的控件焦点必掉到空，
    // 下一帧由 `HoldFocus` 的搜索框收回，`MouseButtonEventManager.cs:150-174` + `InputManager.cs:1085-1098`），「点完焦点留在按钮上」不再成立；
    // 本段要钉的是 D76-1b「焦点不在搜索框时 Esc 仍只清文字」，用键盘停放构造同一个状态，意图不变。真点击的焦点去向由 43l 的 TC4 钉住。
    await search.click()
    await search.fill('43f controls 02')
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
    await page.getByTestId('sort-direction').focus()
    expect(await activeId(), '前提：焦点落在排序方向按钮').toBe('sort-direction')
    await page.keyboard.press('Escape')
    await expect(search, '焦点在排序方向按钮时 Esc 也应清空搜索框').toHaveValue('')
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(page.getByTestId('main-menu')).toHaveCount(0)
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)

    // ③ 文字已空、焦点仍在别的控件：这时 Esc 才轮到屏幕返回（官方「控件吃不掉才轮到屏幕」）——证明上面两步是「清文字」而不是「Esc 被整个吞掉」。
    await page.getByTestId('sort-direction').focus()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
    expect(errors).toEqual([])
  })

  // 页脚面板打开时的 Esc 先关面板，不能被空闲态那一支抢走。去掉「焦点必须在搜索框里」之后，**只剩分支顺序**挡着这一点：
  // 面板打开时焦点在面板里（`toggleFooterPanel` 把焦点放到关闭按钮上），旧条件天然让空闲态那一支不触发；
  // 现在文字非空就清，要是空闲态分支排在面板分支前面，「面板开着 + 搜索框有字 + Esc」就会变成「清文字、面板留着」。
  // 面板的 Esc 先清自己里面的文本框（`clearFocusedTextInput`）——这里用的焦点状态是「刚点开面板」：焦点在关闭按钮上，不在任何文本框里，
  // 所以那一步不会吃掉第一发 Esc（两个面板都断言了这个前提）。
  for (const panel of [
    { name: 'Mods', button: 'footer-mods', close: 'footer-mods-close', root: 'mods-overlay', openFocus: 'mod-panel-search' },
    { name: 'Options', button: 'footer-options', close: 'footer-options-close', root: 'options-panel', openFocus: 'footer-options-close' },
  ] as const) {
    test(`${panel.name} 面板打开 + 搜索框有文字：Esc 先关面板、文字不动、仍在选歌页；第二发清文字；第三发回主菜单`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWithLibrary(page)
      const search = page.getByTestId('search-input')
      const activeId = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null)

      await search.click()
      await search.fill('43f controls 01')
      await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
      await expect(page.getByTestId(panel.button)).toBeEnabled({ timeout: 20_000 })
      // 43m-c：搜索把选中筛成单结果，全局选中等 150 ms 防抖才落定；Options 随全局选中关闭（官方 FooterButtonOptions.cs:56-65）。只有 Options 要等，Mods 不随之关。
      if (panel.name === 'Options') await globalSettled(page)
      await page.getByTestId(panel.button).click()
      await expect(page.getByTestId(panel.root)).toBeVisible()
      // 43l（D180；leader 放行 2026-10-16）原值 → 新值 + 理由：原值是两个面板都断言焦点在关闭按钮上；新值是 Mods 面板断言焦点在 Mods 搜索框里（Options 不变）。
      // 理由：官方 Mods 浮层打开时 `setTextBoxFocus(textSearchStartsActive)`（`ModSelectOverlay.cs:536`），本仓照做（leader 裁定 2026-10-16 第 6 条）。
      // 本断言要钉的前提没变：面板自己的「先清文本框」（`clearFocusedTextInput`）不会吃掉这一发 Esc——Mods 搜索框此刻是**空的**，空框不会被它清（`value === ''` 返回 false），第一发 Esc 照样只关面板。
      expect(await activeId(), '前提：面板刚打开，焦点在面板的预期落点上（Mods：搜索框，空；Options：关闭按钮）；面板自己的「先清文本框」不会吃掉这一发 Esc').toBe(panel.openFocus)
      if (panel.name === 'Mods') await expect(page.getByTestId('mod-panel-search'), '前提：Mods 搜索框是空的').toHaveValue('')
      await expect(search, '前提：搜索框里的文字还在').toHaveValue('43f controls 01')

      // 第一发：只关面板。
      await page.keyboard.press('Escape')
      await expect(page.getByTestId(panel.root), '面板应关闭').toHaveCount(0)
      await expect(search, '搜索框里的文字不得被清（面板分支必须排在空闲态分支之前）').toHaveValue('43f controls 01')
      await expect(page.getByTestId('song-select')).toBeVisible()
      await expect(page.getByTestId('main-menu')).toHaveCount(0)
      await expect(page.getByTestId('beatmap-set')).toHaveCount(1)

      // 第二发：面板已关，空闲态那一支清文字（不看焦点）。
      // 43l（Q1；leader 放行 2026-10-16）原值 → 新值 + 理由：原值是面板关闭后焦点回到页脚按钮（`panel.button`），新值是搜索框。
      // 理由：这个面板是被鼠标点开的，Q1 规则只让键盘激活打开的还给页脚按钮，其余回搜索框；Esc 不看焦点（D76 裁定），所以后面的断言与焦点落点无关、意图不变。
      // ⚠️ 判别力损失（leader 附加说明）：焦点现在在 `search-input` 上，它是 `type="search"`，浏览器原生的 Esc 也会清空它，
      // 所以这一发 Esc **区分不了**「本仓空闲态那一支清空」和「浏览器原生清空」。「D76-1b：Esc 不看 DOM 焦点」改由上面第②段守住
      // （`.focus()` 停在 `sort-direction` 上，原生不会清、只有空闲态那一支能清）；去掉空闲态清空的变异必须打红第②段（43l 变异 m31）。
      expect(await activeId(), '前提：鼠标打开的面板关闭后焦点回搜索框（Q1）').toBe('search-input')
      await page.keyboard.press('Escape')
      await expect(search).toHaveValue('')
      await expect(page.getByTestId('song-select')).toBeVisible()
      await expect(page.getByTestId('beatmap-set')).toHaveCount(3)

      // 第三发：文字已空，回主菜单。
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
      expect(errors).toEqual([])
    })
  }

  // 输入法（IME）组合中的 Esc 属于输入法。中文界面里在搜索框拼音组字是常态：此时 Esc 是「收起候选」，不能清文字、不能离开选歌页。
  // 用合成 keydown（Playwright 的键盘 API 产生不了 `isComposing`）：同时试 `isComposing: true` 与旧式 `keyCode: 229` 两种判据，
  // 面板打开时（面板分支）再试一遍——守卫放在 Esc 处理最顶端，应该两条分支都挡得住。
  test('IME 组合中的 Esc（isComposing / keyCode 229）：不清文字、不离开选歌页、不被 preventDefault；非组合的 Esc 才照常生效', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    const search = page.getByTestId('search-input')
    await search.click()
    await search.fill('43f controls 01')
    await expect(page.getByTestId('beatmap-set')).toHaveCount(1)

    const fire = (target: string, init: { isComposing?: boolean; keyCode?: number }) =>
      page.evaluate(
        ({ target, init }) => {
          const el = document.querySelector(`[data-testid="${target}"]`) as HTMLElement
          const ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, ...init })
          const notCancelled = el.dispatchEvent(ev)
          return { notCancelled, keyCode: ev.keyCode, isComposing: ev.isComposing }
        },
        { target, init },
      )

    // 仪器检查：合成事件真的带上了 isComposing / keyCode（否则下面「不清文字」会是空转的绿）。
    const a = await fire('search-input', { isComposing: true })
    expect(a.isComposing, '合成事件应带 isComposing').toBe(true)
    expect(a.notCancelled, '组合中的 Esc 不得被 preventDefault（把按键留给输入法）').toBe(true)
    await expect(search, 'isComposing 的 Esc 不得清文字').toHaveValue('43f controls 01')
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(page.getByTestId('main-menu')).toHaveCount(0)

    const b = await fire('search-input', { keyCode: 229 })
    expect(b.keyCode, '合成事件应带 keyCode 229').toBe(229)
    expect(b.notCancelled).toBe(true)
    await expect(search, 'keyCode 229 的 Esc 不得清文字').toHaveValue('43f controls 01')
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(page.getByTestId('main-menu')).toHaveCount(0)

    // 面板分支：面板打开时，组合中的 Esc 也不得关面板。
    // 43m-c：上面的搜索把选中筛成单结果，全局选中等 150 ms 防抖才落定；Options 随全局选中关闭（官方 FooterButtonOptions.cs:56-65），先等落定再开。
    await globalSettled(page)
    await expect(page.getByTestId('footer-options')).toBeEnabled({ timeout: 20_000 })
    await page.getByTestId('footer-options').click()
    await expect(page.getByTestId('options-panel')).toBeVisible()
    const c = await fire('footer-options-close', { isComposing: true })
    expect(c.notCancelled).toBe(true)
    await expect(page.getByTestId('options-panel'), '面板打开时组合中的 Esc 不得关面板').toBeVisible()
    await expect(search).toHaveValue('43f controls 01')
    const d = await fire('footer-options-close', { keyCode: 229 })
    expect(d.notCancelled).toBe(true)
    await expect(page.getByTestId('options-panel')).toBeVisible()

    // 反证：同一个派发路径上，非组合的 Esc 照常生效（先关面板，再清文字）——证明上面的「不动」是守卫挡的，不是事件没送到。
    const e = await fire('footer-options-close', {})
    expect(e.notCancelled, '非组合的 Esc 应被处理（preventDefault）').toBe(false)
    await expect(page.getByTestId('options-panel')).toHaveCount(0)
    await expect(search).toHaveValue('43f controls 01')
    const f = await fire('search-input', {})
    expect(f.notCancelled).toBe(false)
    await expect(search).toHaveValue('')
    await expect(page.getByTestId('song-select')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('搜索框空：Esc 回主菜单（与页脚返回同一条路径）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    const search = page.getByTestId('search-input')
    await search.click()
    await expect(search).toHaveValue('')

    await page.keyboard.press('Escape')

    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('song-select')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('按住不放的自动重复（event.repeat）不得把选歌页带出去', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    const search = page.getByTestId('search-input')
    await search.click()
    await search.fill('43f controls 01')
    await expect(search).toHaveValue('43f controls 01')

    // 一次按住不放：首次 keydown 清空文字，随后事件带 `repeat: true`。官方对这一档的处置见
    // `FocusedTextBox.cs:81-82`（`if (e.Repeat) return false`）——重复事件什么也不做，所以第二发
    // 不能落到「屏幕上一次 Back」上。这里用合成事件（`repeat` 无法由 Playwright 的键盘 API 直接产生），
    // 在**同一个同步块**里连发两发，中间不给渲染机会，精确复现「同一次按键的重复」。
    const result = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="search-input"]') as HTMLInputElement
      const fire = (repeat: boolean) =>
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', repeat, bubbles: true, cancelable: true }))
      const firstPrevented = !fire(false)
      const repeatPrevented = !fire(true)
      return { firstPrevented, repeatPrevented, value: el.value }
    })

    expect(result.value, '首次 Esc 应清空搜索框').toBe('')
    expect(result.firstPrevented, '首次 Esc 应被搜索框吃掉（preventDefault）').toBe(true)
    expect(result.repeatPrevented, '重复事件不该再触发一次 Back（官方 FocusedTextBox.cs:81-82 直接 return false）').toBe(false)
    await expect(page.getByTestId('song-select')).toBeVisible()
    await expect(page.getByTestId('main-menu')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

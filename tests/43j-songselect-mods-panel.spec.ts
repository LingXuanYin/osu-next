// 43j 号票（D79 + D171 + 故事 118/188，leader 裁定 2026-10-15）：选歌页 Mods 页脚浮层与 Options 弹层。
//
// 期望值的唯一来源是 `src/screens/SongSelect.svelte` 的 `<style>` 里「43j 官方 file:line 规则表」（官方出处逐行写在那里）——
// 这里**不 import 产品的数值**，把规则表里的数独立写一遍：产品改了而预期没改时，这里应该红。
//
// **规则表里的长度单位是选歌页单位 u，不是 px**（理由同 `43f-songselect-filter-controls.spec.ts` 文件头）：
// u 读 `<main data-testid="song-select">` 的 `--ss-u`，并与同一条闭式公式独立对一遍；每条尺寸断言在 u 不同的两个视口
// （1024×768：u ≈ 0.948；1920×1080：u ≈ 1.333）各跑一遍——写死 px 的实现至多在其中一个上蒙对，实际上两个都不是 1。
//
// 断言组（每条都有至少一个变异把它翻红，逐变异的日志与「用例 → 被哪些变异翻红」汇总见 `.scratch/rebuild/lane-reports-2026-10-01/43j-evidence/runs/mut-*.log.txt`、`mut-red-by-test.log.txt`）：
//   ABSENT     mania 的 Dual Stages 与 1K–10K 只在 mania 面板里（302）：mania 谱面有这 11 张卡，osu 谱面没有；搜索 Dual、keys 在 osu 谱面上得到空结果反馈。
//   RANKED     浮层页脚的 Ranked / Unranked 文字：逐 mod × 模式（mania 的 HR 是 Unranked，官方 `ManiaModHardRock.cs:13` 覆写）；页脚徽标同步。
//   WIDEN      徽标出现 ⇒ Mods 按钮宽度增量 = 5u + 徽标宽，Random / Options 右移同样的距离，徽标贴在变宽的按钮右缘上；全部撤销后复原。
//   TIMING     关到没有 mod：徽标先藏，按钮延后 240ms 才缩；有 mod 但全 Ranked：立即缩（官方 `FooterButtonMods.cs:225-252`）。
//   MODS-U     Mods 浮层内部各控件的尺寸 = 规则表 N × u，两个视口各一遍，另有不经过 u 的同屏比例。
//   OPTIONS-U  Options 弹层外框 / 标题块 / 动作按钮 / 图标 / 关闭钮 / 10u 间隔同理。
//   第三阶段（leader 裁定 2026-10-15「审第二阶段报告后」第 3、4 条）追加：
//   SCROLL     Mods 浮层的滚动结构照官方（`ModSelectOverlay.cs:183-189`、`ModSelectColumn.cs:160-165`）：三档视口（1024×768 / 1920×1080 / 2560×1080），
//              mania 溢出时只有卡片网格滚；标题、关闭钮、热键风格行、搜索框、Ranked 盒固定且都在浮层可视框内；最后一张卡完整可见；
//              Ranked 盒不与任何（可见的）卡相交；卡片在滚动区上下沿被干净地裁掉；浮层自己不滚；osu 网格装得下时（搜索收窄）不溢出。
//   OPTIONS-ORDER  Options 弹层的分组 / 顺序 / 上下文照官方（`FooterButtonOptions.Popover.cs:60-67`）。
//   OPTIONS-KEYS   数字键 1–9 触发第 N 个动作按钮（`Popover.cs:146-164`）：Ctrl、按键重复、小键盘、第 N 个不存在都不触发。
//   OPTIONS-DANGER （leader 追加）删除 / 隐藏的文字与图标 = `--danger`，禁用的隐藏 = `--danger` × 0.5（`Popover.cs:65,87`、`OsuButton.cs:132-136`）；普通动作不是红。
//   43o 改动（原因码 C1，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：OPTIONS-DANGER 里导入「两个难度的集合」之后，库里是两个集合（单难度的 `43j mods panel` + 双难度的 `43j pair`），
//              难度面板只在选中的集合里——数量断言改按 `beatmap-set` 数，点 mania 难度走 `selectDifficulty`（展开 `43j pair` 再点那一行）。
//              同理 `selectRow`（`songSelectWith` 依次导入 osu、mania 两个单难度集合，最后要选 mania 的那一行）改走 `selectDifficulty`；两个集合原先同名（`43j mods panel`），集合面板分不出谁是谁，
//              夹具标题改成 `43j mods panel <ruleset>`（唯一的另一处断言是 OPTIONS-ORDER 的「所有难度」上下文 = 谱面集显示名，期望值同步改成 `ppy - 43j mods panel osu (43j)`）。只导入一个集合的用例（自动选中并展开）行为不变。
//   LOGO       Mods 浮层打开 ⇒ logo 200ms OutQuint 淡到 0，关闭 ⇒ 淡回；不透明度写在球与频谱环上、不写在包裹层上
//              （过渡中间帧的像素读数见 `43j-logo-fade-additive.spec.ts`）。
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods, openSongSelectMods, openSongSelectOptions } from './helpers/songSelect43d'
import { selectDifficulty } from './helpers/songSelect43o'
import { advanceHandoff, freezeHandoff, installHandoffClock, outQuint, thawHandoff, waitForLogoSettled } from './helpers/sharedLogo05e'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

/** 官方 `Mod.Ranked`（出处见 `catalogue.ts` 的 `MOD_RANKED` 注释；这里独立写一遍）。
 *  22h-3 原值 → 新值：HD、FL 进面板，默认配置 Ranked（`ModHidden.cs:17`、`ModFlashlight.cs:38` = `UsesDefaultConfiguration`）；新增两项。 */
const RANKED_OSU: Record<string, boolean> = { EZ: true, HT: true, DC: true, HR: true, DT: true, NC: true, HD: true, FL: true, WU: false, WD: false, AS: false }
/** mania 另加 22h-3 的 FI、CO：FI 沿用 HD 的 `UsesDefaultConfiguration`（true）；CO 恒 true（`ManiaModCover.cs:31`）。HR 覆写为 false（`ManiaModHardRock.cs:13`）。 */
const RANKED_MANIA: Record<string, boolean> = { ...RANKED_OSU, HR: false, FI: true, CO: true }

/** 规则表（单位 u）。 */
const R = {
  cardH: 42, cardRadius: 7, cardBorder: 2, switchIdle: 54, switchActive: 70, title: 18, desc: 12, textPadX: 17.5, textPadY: 4,
  gap: 7, panelPad: 7, searchH: 42, searchTyped: 20, searchPlaceholder: 21, controlH: 30, controlFont: 16,
  rankH: 50, rankFont: 17, rankMinW: 100, rankRadius: 7,
  slotW: 116, badgeH: 30, badgeRadius: 10, badgeBorder: 2, badgeFont: 14, badgePadX: 15, badgeAbove: 5, badgeLeft: 5,
  optW: 275, optPad: 5, optRadius: 10, optGap: 3, optBtnH: 50, optBtnW: 265, optBtnRadius: 10, optBtnFont: 16, optTextPad: 40,
  optIcon: 17, optIconLeft: 15, optLabelPad: 10, optLabelHead: 16, optLabelContext: 13, optSpacer: 10,
} as const

/** Blink 的布局单位是 1/64 px，两条边各 ≤ 1/64 ⇒ 几何量误差 ≤ 2/64（同 43f）。 */
const TOL = 2 / 64
const OUT_QUINT = 'cubic-bezier(0.23, 1, 0.32, 1)' // `design/_tokens.css` 的 `--ease-out-quint`

const VIEWPORTS = [
  { label: '1024×768', width: 1024, height: 768 },
  { label: '1920×1080', width: 1920, height: 1080 },
] as const

/** 官方两层缩放链的闭式（`songSelectLayout.ts:144-147`），独立于产品代码再写一遍，只用来校对读到的 `--ss-u`。 */
function officialU(w: number, h: number): number {
  const s1 = Math.min(w / 1024, h / 768)
  return Math.min(w / 1024, (h - 40 * s1) / 768)
}

function expectUnits(actual: number, n: number, u: number, what: string): void {
  expect(Math.abs(actual - n * u), `${what}：应 = ${n}u = ${(n * u).toFixed(3)}px，读到 ${actual.toFixed(3)}px`).toBeLessThanOrEqual(TOL)
}

/** Blink 把 border 宽度按整数设备像素向下取整（43f 实测）；断言「= floor(N × u)」，精确相等。 */
function expectBorderUnits(actual: number, n: number, u: number, what: string): void {
  expect(actual, `${what}：border 宽应 = floor(${n}u) = ${Math.floor(n * u)}px（u = ${u.toFixed(4)}）`).toBe(Math.floor(n * u))
}

// ---------------------------------------------------------------------------------------------------------------------
// 夹具：ppy 自造的 MIT 夹具（`src/difficulty/<ruleset>/fixtures/diffcalc-test.osu`），按模式各导入一份。
// ---------------------------------------------------------------------------------------------------------------------
type Ruleset = 'osu' | 'mania'
const FIXTURE: Record<Ruleset, string> = { osu: 'src/difficulty/osu/fixtures/diffcalc-test.osu', mania: 'src/difficulty/mania/fixtures/diffcalc-test.osu' }
const VERSION: Record<Ruleset, string> = { osu: '43j-std', mania: '43j-mania' }
const SET_ID: Record<Ruleset, number> = { osu: 4_300_001, mania: 4_300_002 }

function buildOsz(ruleset: Ruleset): Buffer {
  let text = readFileSync(fileURLToPath(new URL(`../${FIXTURE[ruleset]}`, import.meta.url)), 'utf8')
  text = text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
  const withMeta = text.replace(
    /\[Difficulty\]/,
    `[Metadata]\nTitleUnicode:43j mods panel ${ruleset}\nTitle:43j mods panel ${ruleset}\nArtistUnicode:ppy\nArtist:ppy\nCreator:43j\nVersion:${VERSION[ruleset]}\nTags:\nBeatmapID:0\nBeatmapSetID:${SET_ID[ruleset]}\n\n[Difficulty]`,
  )
  if (withMeta === text || !withMeta.includes('[Metadata]')) throw new Error('夹具结构变了，补不上 [Metadata]')
  const wav = Uint8Array.from(Buffer.from(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }).slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [`43j-${ruleset}.osu`]: new TextEncoder().encode(withMeta), 'audio.wav': wav }))
}

async function matchCount(page: Page): Promise<number> {
  return Number((((await page.getByTestId('search-match-count').textContent()) ?? '').replace(/[^0-9]/g, '')))
}

/** 301：选歌页只列全局模式的谱面。把全局模式切到 `ruleset`（工具栏按钮；aria-pressed 落定才返回）。 */
async function switchMode(page: Page, ruleset: Ruleset): Promise<void> {
  await revealToolbar(page)
  await page.getByTestId(`toolbar-ruleset-${ruleset}`).click()
  await expect(page.getByTestId(`toolbar-ruleset-${ruleset}`)).toHaveAttribute('aria-pressed', 'true')
}

/** 进选歌页并导入指定模式的夹具（依次）。原值：导入后库内难度数 = 累计个数（列表含全部模式）；301 之后列表只含当前模式，
 *  所以每导入一张就切到它的模式、核对列表里恰有一张（导入的模式与当前模式不同时，`presentImportedRuleset` 会自动切过去，同一结果）；
 *  最后逐个模式切过去，核对库里两个模式都在。最后选中最后导入的那一行。 */
async function songSelectWith(page: Page, rulesets: readonly Ruleset[]): Promise<void> {
  await gotoSongSelect(page)
  for (const ruleset of rulesets) {
    await page.getByTestId('osz-file-input').setInputFiles({ name: `43j-${ruleset}.osz`, mimeType: 'application/octet-stream', buffer: buildOsz(ruleset) })
    await switchMode(page, ruleset)
    await expect.poll(() => matchCount(page), { timeout: 20_000 }).toBe(1)
  }
  for (const ruleset of rulesets) {
    await switchMode(page, ruleset)
    await expect.poll(() => matchCount(page), { timeout: 20_000 }).toBe(1)
  }
  await selectRow(page, rulesets[rulesets.length - 1]!)
}

async function selectRow(page: Page, ruleset: Ruleset): Promise<void> {
  await switchMode(page, ruleset)
  await selectDifficulty(page, { set: `43j mods panel ${ruleset}`, version: VERSION[ruleset] })
  await expect(page.getByTestId('footer-mods')).toBeEnabled()
}

async function readU(page: Page): Promise<number> {
  return page.getByTestId('song-select').evaluate((el) => Number.parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))
}

async function summaryMods(page: Page): Promise<string[]> {
  return ((await page.getByTestId('footer-mods-summary-mods').textContent()) ?? '').split(/\s+/).filter(Boolean)
}

async function clearAllMods(page: Page): Promise<void> {
  await page.getByTestId('footer-mods').click({ button: 'right' }) // 官方 `FooterButtonMods.cs:199-205`：右键取消全部
  await expect.poll(() => summaryMods(page)).toEqual([])
}

// ---------------------------------------------------------------------------------------------------------------------
// ABSENT
// ---------------------------------------------------------------------------------------------------------------------
test.describe('43j mania 的 Dual Stages 与 1K–10K 只在 mania 面板里（302）', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  // 官方 `ManiaRuleset.cs:260-283` 把它们当普通可选 mod（Conversion 栏）。本仓只在 mania 出现：osu! 谱面的面板里没有这 11 张卡，mania 谱面有。
  // 原生 mania 谱面上它们对谱面无效（`ManiaKeyMod.cs:24-25`、`ManiaModDualStages.cs:30-31`）。
  const MANIA_ONLY_IDS = ['ds', '1k', '2k', '3k', '4k', '5k', '6k', '7k', '8k', '9k', '10k'].map((acronym) => `mod-chip-${acronym}`)

  async function expectNoManiaOnlyChips(page: Page, what: string): Promise<void> {
    for (const id of MANIA_ONLY_IDS) await expect(page.getByTestId(id), `${what}：不应出现 ${id}`).toHaveCount(0)
  }

  async function expectManiaOnlyChips(page: Page, what: string): Promise<void> {
    for (const id of MANIA_ONLY_IDS) await expect(page.getByTestId(id), `${what}：应出现 ${id}`).toHaveCount(1)
  }

  test('PRESENT：mania 谱面的 Mods 面板有这 11 张卡；osu 谱面没有，搜索 Dual、keys 在 osu 谱面上得到空结果反馈；可选卡照常', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, ['osu', 'mania'])
    await openSongSelectMods(page)
    await expectManiaOnlyChips(page, 'mania 谱面')
    await expect(page.getByTestId('mod-chip-ez'), 'mania 谱面的可选 mod 照常').toBeEnabled()

    await closeSongSelectMods(page)
    await selectRow(page, 'osu')
    await openSongSelectMods(page)
    await expectNoManiaOnlyChips(page, 'osu 谱面')
    await expect(page.getByTestId('mod-chip-ez'), 'osu 谱面的可选 mod 照常').toBeEnabled()

    // 搜索「Dual」「keys」：osu 谱面上没有任何卡，出现官方形态的空结果反馈（`SongSelectStrings.modsNoMatch`）。
    for (const term of ['Dual', 'keys']) {
      await page.getByTestId('mod-panel-search').fill(term)
      await expect(page.locator('.ss-mod-chip'), `搜索 ${term}：没有卡`).toHaveCount(0)
      await expect(page.locator('.ss-mod-chips .feedback'), `搜索 ${term}：出现空结果反馈`).toHaveCount(1)
      await expectNoManiaOnlyChips(page, `搜索 ${term}`)
    }
    await page.getByTestId('mod-panel-search').fill('')

    await closeSongSelectMods(page)
    await selectRow(page, 'mania')
    await openSongSelectMods(page)
    await expectManiaOnlyChips(page, '回到 mania 谱面')

    // 可选卡照常：点 EZ 能选中、再点取消；面板上每张卡都是可点的真 mod（都有 aria-pressed）。
    await page.getByTestId('mod-chip-ez').click()
    await expect(page.getByTestId('mod-chip-ez')).toHaveClass(/active/)
    expect(await summaryMods(page)).toEqual(['EZ'])
    await page.getByTestId('mod-chip-ez').click()
    expect(await summaryMods(page)).toEqual([])
    await expect(page.locator('.ss-mod-chip:not([aria-pressed])'), '每张卡都带 aria-pressed').toHaveCount(0)
    expect(errors).toEqual([])
  })
})

// RANKED
// ---------------------------------------------------------------------------------------------------------------------
test.describe('43j Ranked / Unranked', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('RANKED：浮层页脚文字与页脚徽标逐 mod × 模式取官方 Ranked；多 mod 取「任一不 Ranked」', async ({ page }) => {
    // 预算（02k 段 B，D263；D47 的算法：各档位实测最大值 × 1.35）。这条用例是 osu / mania 两套 mod 表逐个点开 / 点掉，每一步都等一次页脚文字 / 徽标更新，用时随机器忙闲线性变长，断言本身没有墙钟判据。
    // 默认 30 s 在 16 个忙等进程下 5 次里超时 3 次（读数被 30 s 截断，只当下界）。放开测得的真实用时（证据 `.scratch/rebuild/lane-reports-2026-10-01/02k-evidence/segB/L{0,8,16}m-43jR.json`）：
    // 无负载 14.6–23.6 s（n = 5，同一批里别的会话在用机器，读数比同日早先的 12.0–14.1 s 慢）、8 个进程 23.3–26.8 s（n = 5）、16 个进程 23.9–35.5 s（n = 10，全部通过）。
    // 最大 35.5 s × 1.35 = 47.9 s，取 48 s。
    test.setTimeout(48_000)
    const errors = collectPageErrors(page)
    await songSelectWith(page, ['osu', 'mania'])

    const expectState = async (ranked: boolean, what: string): Promise<void> => {
      const status = page.getByTestId('mod-ranking-status')
      await expect(page.getByTestId('mod-ranking-text'), `${what}：浮层页脚文字`).toHaveText(ranked ? 'Ranked' : 'Unranked')
      await expect(status, `${what}：data-ranked`).toHaveAttribute('data-ranked', ranked ? 'true' : 'false')
      await expect(page.getByTestId('footer-unranked-badge'), `${what}：页脚徽标 ${ranked ? '不亮' : '亮'}`).toHaveClass(ranked ? /is-ranked/ : /is-unranked/)
    }

    for (const [ruleset, table] of [['osu', RANKED_OSU], ['mania', RANKED_MANIA]] as const) {
      await selectRow(page, ruleset)
      await openSongSelectMods(page)
      // 没选 mod 时是 Ranked，页脚徽标既不是 is-unranked 也不是 is-ranked（藏在默认位）。
      await expect(page.getByTestId('mod-ranking-text'), `${ruleset}：没选 mod`).toHaveText('Ranked')
      await expect(page.getByTestId('footer-unranked-badge')).not.toHaveClass(/is-unranked|is-ranked/)
      for (const [acronym, ranked] of Object.entries(table)) {
        const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
        await expect(chip, `${ruleset}：面板应有 ${acronym}`).toBeVisible()
        await chip.click()
        await expectState(ranked, `${ruleset} ${acronym}`)
        await chip.click()
        await expect(page.getByTestId('mod-ranking-text')).toHaveText('Ranked')
      }
      // 组合：EZ（Ranked）+ WU（Unranked）⇒ Unranked；去掉 WU ⇒ 回到 Ranked。
      await page.getByTestId('mod-chip-ez').click()
      await expectState(true, `${ruleset} EZ`)
      await page.getByTestId('mod-chip-wu').click()
      await expectState(false, `${ruleset} EZ+WU`)
      await page.getByTestId('mod-chip-wu').click()
      await expectState(true, `${ruleset} EZ（去掉 WU 后）`)
      await page.getByTestId('mod-chip-ez').click()
      await closeSongSelectMods(page)
    }
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// WIDEN / TIMING
// ---------------------------------------------------------------------------------------------------------------------
interface Box { x: number; y: number; w: number; h: number; right: number; bottom: number }
interface FooterGeometry { mods: Box; random: Box; options: Box; badge: Box & { opacity: number; className: string } }

async function footerGeometry(page: Page): Promise<FooterGeometry> {
  return page.evaluate(() => {
    const box = (id: string) => {
      const b = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
      return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom }
    }
    const badge = document.querySelector('[data-testid="footer-unranked-badge"]') as HTMLElement
    return { mods: box('footer-mods'), random: box('random-button'), options: box('footer-options'), badge: { ...box('footer-unranked-badge'), opacity: Number(getComputedStyle(badge).opacity), className: badge.className } }
  })
}

/** 等到三个页脚按钮的 x / 宽连续 400ms 没有变化（过渡 + 延迟都走完），超过 5s 报错。 */
async function settleFooter(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const ids = ['footer-mods', 'random-button', 'footer-options']
        const read = () => ids.flatMap((id) => { const b = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect(); return [b.x, b.width] })
        let prev = read()
        const t0 = performance.now()
        let lastChange = t0
        const tick = (): void => {
          const now = performance.now()
          const cur = read()
          if (cur.some((v, i) => Math.abs(v - prev[i]!) > 0.001)) lastChange = now
          prev = cur
          if (now - lastChange >= 400) return resolve()
          if (now - t0 > 5000) return reject(new Error('页脚几何 5 秒内没有稳定'))
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
  )
}

interface Frame { t: number; modsW: number; randomX: number; optionsX: number; badgeOpacity: number }

/** 开始逐帧记录；`t0` = 第一次 `click`（捕获阶段，`event.timeStamp`，与 rAF 时间戳同一时间线），`i0` = 它到达时已采的帧数（200：点击落在帧开始之后、同一帧的 rAF 回调之前时，这一帧的 `ts` 比 `t0` 早、采到的却已是点击之后的状态，按 `t >= 0` 筛会丢掉它，改按下标切）。 */
async function startSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = {
      t0: null as number | null,
      i0: 0,
      frames: [] as { t: number; modsW: number; randomX: number; optionsX: number; badgeOpacity: number }[],
      stop: false,
      // 02k 段 B：每次 click 的 event.timeStamp，以及 Mods 按钮上 width 过渡的 run / start / end 事件时刻（同一时间基）。只记录，不参与判定。
      clicks: [] as number[],
      trans: [] as { type: string; ts: number }[],
    }
    ;(window as unknown as { __j43: typeof state }).__j43 = state
    document.addEventListener('click', (event) => { if (state.t0 === null) { state.t0 = event.timeStamp; state.i0 = state.frames.length } state.clicks.push(event.timeStamp) }, true)
    for (const type of ['transitionrun', 'transitionstart', 'transitionend', 'transitioncancel']) {
      document.addEventListener(type, (event) => {
        const e = event as TransitionEvent
        if (e.propertyName === 'width' && e.target instanceof Element && e.target.getAttribute('data-testid') === 'footer-mods') state.trans.push({ type, ts: event.timeStamp })
      }, true)
    }
    const tick = (ts: number): void => {
      if (state.stop) return
      const get = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
      state.frames.push({
        t: ts,
        modsW: get('footer-mods').width,
        randomX: get('random-button').x,
        optionsX: get('footer-options').x,
        badgeOpacity: Number(getComputedStyle(document.querySelector('[data-testid="footer-unranked-badge"]')!).opacity),
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

/** 02k 段 B：采样器之外的读数——click 与 Mods 按钮上 width 过渡事件相对第一次 click（t0，同 `Frame.t` 的原点）的时刻，rAF 帧间隔的统计。
 *  `trans` 的 `transitionrun` 是页面把这次状态变化推到样式上的时刻（点击之后页面响应的时间，随负载变）；`transitionstart` 是延迟走完、真正开始变的时刻。
 *  要在 `stopSampler` 之前或之后调都可以（状态不清）。 */
async function samplerExtras(page: Page): Promise<{ clicksRel: number[]; trans: { type: string; rel: number }[]; frames: number; frameGapMedian: number; frameGapMax: number }> {
  return page.evaluate(() => {
    const s = (window as unknown as { __j43: { t0: number | null; frames: { t: number }[]; clicks: number[]; trans: { type: string; ts: number }[] } }).__j43
    const t0 = s.t0 ?? 0
    const gaps = s.frames.slice(1).map((f, i) => f.t - s.frames[i]!.t).sort((a, b) => a - b)
    return {
      clicksRel: s.clicks.map((c) => Math.round(c - t0)),
      trans: s.trans.map((x) => ({ type: x.type, rel: Math.round((x.ts - t0) * 10) / 10 })),
      frames: s.frames.length,
      frameGapMedian: Math.round((gaps[Math.floor(gaps.length / 2)] ?? 0) * 10) / 10,
      frameGapMax: Math.round((gaps.at(-1) ?? 0) * 10) / 10,
    }
  })
}

async function stopSampler(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const state = (window as unknown as { __j43: { t0: number | null; i0: number; frames: { t: number; modsW: number; randomX: number; optionsX: number; badgeOpacity: number }[]; stop: boolean } }).__j43
    state.stop = true
    if (state.t0 === null) throw new Error('采样期间没有发生 click')
    return state.frames.slice(state.i0).map((f) => ({ ...f, t: f.t - state.t0! }))
  })
}

for (const vp of VIEWPORTS) {
  test.describe(`43j Unranked 徽标与 Mods 按钮拉宽 @${vp.label}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('WIDEN：徽标出现 ⇒ Mods 按钮宽增量 = 5u + 徽标宽，Random / Options 右移同样距离；全部撤销后复原；徽标外形 = 规则表', async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWith(page, ['osu'])
      const u = await readU(page)
      expect(Math.abs(u - officialU(vp.width, vp.height)), `--ss-u 应 = 闭式 u；读到 ${u}`).toBeLessThan(1e-6)

      await settleFooter(page)
      const base = await footerGeometry(page)
      expectUnits(base.mods.w, R.slotW, u, '没有 mod 时 Mods 按钮宽 = BUTTON_WIDTH')
      expect(base.badge.opacity, '没有 mod 时徽标不可见').toBe(0)

      // 选一个 Unranked 的 mod（WU），关浮层。
      await openSongSelectMods(page)
      await page.getByTestId('mod-chip-wu').click()
      await closeSongSelectMods(page)
      await settleFooter(page)
      const wide = await footerGeometry(page)

      const badge = wide.badge
      expect(wide.badge.className, '徽标应处于 is-unranked').toContain('is-unranked')
      expect(badge.opacity, '徽标不透明').toBe(1)
      const extra = R.badgeLeft * u + badge.w
      expectUnits(badge.h, R.badgeH, u, '徽标高（FooterButtonMods.cs:404）')
      expect(Math.abs(wide.mods.w - (base.mods.w + extra)), `Mods 按钮宽增量应 = 5u + 徽标宽 = ${extra.toFixed(3)}px；读到 ${(wide.mods.w - base.mods.w).toFixed(3)}px`).toBeLessThanOrEqual(TOL)
      expect(wide.mods.w - base.mods.w, '增量为正').toBeGreaterThan(1)
      expect(Math.abs(wide.mods.x - base.mods.x), 'Mods 按钮的左缘不动').toBeLessThanOrEqual(TOL)
      expect(Math.abs(wide.random.x - (base.random.x + extra)), `Random 右移 = 增量（${extra.toFixed(3)}px）；读到 ${(wide.random.x - base.random.x).toFixed(3)}`).toBeLessThanOrEqual(TOL)
      expect(Math.abs(wide.options.x - (base.options.x + extra)), `Options 右移 = 增量；读到 ${(wide.options.x - base.options.x).toFixed(3)}`).toBeLessThanOrEqual(TOL)
      expect(Math.abs(wide.random.w - base.random.w), 'Random 宽不变').toBeLessThanOrEqual(TOL)
      expect(Math.abs(wide.options.w - base.options.w), 'Options 宽不变').toBeLessThanOrEqual(TOL)
      // 间距不变：Random 左缘 − Mods 右缘 = 基线的间距（官方 `ScreenFooter.cs:103-111` `Spacing = (7, 0)`）。
      expect(Math.abs(wide.random.x - wide.mods.right - (base.random.x - base.mods.right)), 'Mods 与 Random 之间的间距不变').toBeLessThanOrEqual(TOL)
      expect(Math.abs(wide.options.x - wide.random.right - (base.options.x - base.random.right)), 'Random 与 Options 之间的间距不变').toBeLessThanOrEqual(TOL)

      // 徽标的位置：左缘 = Mods 按钮左缘 + BUTTON_WIDTH + 5；底边 = 按钮顶边之上 5；右缘 = 变宽后的按钮右缘（官方 `:397-398`）。
      expectUnits(badge.x - wide.mods.x, R.slotW + R.badgeLeft, u, '徽标左缘相对按钮左缘（Margin.Left = BUTTON_WIDTH + 5）')
      expectUnits(wide.mods.y - badge.bottom, R.badgeAbove, u, '徽标底边在按钮顶边之上（Y = −5）')
      expect(Math.abs(badge.right - wide.mods.right), `徽标右缘应贴着变宽后的按钮右缘；差 ${(badge.right - wide.mods.right).toFixed(3)}px`).toBeLessThanOrEqual(TOL)

      // 徽标外形（规则表「Unranked 徽标」）。
      const look = await page.getByTestId('footer-unranked-badge').evaluate((el) => {
        const cs = getComputedStyle(el)
        const text = getComputedStyle(el.querySelector('.ss-footer-unranked-badge-text') as HTMLElement)
        const probe = document.createElement('div')
        probe.style.backgroundColor = 'var(--warning)'
        document.body.appendChild(probe)
        const warning = getComputedStyle(probe).backgroundColor
        probe.remove()
        return {
          radius: Number.parseFloat(cs.borderTopLeftRadius), border: Number.parseFloat(cs.borderTopWidth), borderColor: cs.borderTopColor,
          padL: Number.parseFloat(cs.paddingLeft), padR: Number.parseFloat(cs.paddingRight), bg: cs.backgroundColor, warning,
          font: Number.parseFloat(text.fontSize), weight: text.fontWeight, color: text.color, label: (el.textContent ?? '').trim(),
        }
      })
      expectUnits(look.radius, R.badgeRadius, u, '徽标圆角（:402）')
      expectBorderUnits(look.border, R.badgeBorder, u, '徽标白边（:406-407）')
      expect(look.borderColor, '徽标描边白色').toBe('rgb(255, 255, 255)')
      expectUnits(look.padL, R.badgePadX, u, '徽标左内边距（:427-430）')
      expectUnits(look.padR, R.badgePadX, u, '徽标右内边距')
      expectUnits(look.font, R.badgeFont, u, '徽标字号（Torus 14）')
      expect(Number(look.weight), '徽标字重 Bold').toBeGreaterThanOrEqual(700)
      expect(look.color, '徽标文字黑色').toBe('rgb(0, 0, 0)')
      expect(look.bg, '徽标橙底 = --warning').toBe(look.warning)
      expect(look.label, '徽标文字').toBe('UNRANKED')

      // Options 弹层随之右移：弹层左缘跟着第 3 槽（Options 按钮）。
      await openSongSelectOptions(page)
      const optionsLeft = await page.getByTestId('options-panel').evaluate((el) => el.getBoundingClientRect().left)
      expect(Math.abs(optionsLeft - wide.options.x), `Options 弹层左缘应跟着 Options 按钮（${wide.options.x.toFixed(2)}），读到 ${optionsLeft.toFixed(2)}`).toBeLessThanOrEqual(TOL)
      await page.getByTestId('footer-options-close').click()

      // 全部撤销 ⇒ 复原。
      await openSongSelectMods(page)
      await page.getByTestId('mod-chip-wu').click()
      await closeSongSelectMods(page)
      await settleFooter(page)
      const back = await footerGeometry(page)
      for (const key of ['mods', 'random', 'options'] as const) {
        expect(Math.abs(back[key].x - base[key].x), `撤销后 ${key} 左缘回到基线`).toBeLessThanOrEqual(TOL)
        expect(Math.abs(back[key].w - base[key].w), `撤销后 ${key} 宽回到基线`).toBeLessThanOrEqual(TOL)
      }
      expect(back.badge.opacity, '撤销后徽标不可见').toBe(0)
      expect(errors).toEqual([])
    })

    test('TIMING：没有 mod ⇒ 徽标先藏、按钮延后 240ms 才缩；有 mod 但全 Ranked ⇒ 立即缩', async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWith(page, ['osu'])
      await settleFooter(page)
      const base = await footerGeometry(page)

      // 先选 EZ（Ranked）+ WU（Unranked）并让几何稳定在拉宽态。浮层一直开着，footer 按钮在浮层下面照常量。
      await openSongSelectMods(page)
      await page.getByTestId('mod-chip-ez').click()
      await page.getByTestId('mod-chip-wu').click()
      await settleFooter(page)
      const wide = await footerGeometry(page)
      expect(wide.mods.w - base.mods.w, '拉宽态：Mods 按钮应比基线宽').toBeGreaterThan(1)
      expect(wide.badge.opacity, '拉宽态：徽标可见').toBe(1)

      // ---- 路径 1：去掉 WU ⇒ 只剩 EZ（全 Ranked）⇒ 官方 `:238-243`：无延迟地缩回、徽标左移淡出 ----
      await startSampler(page)
      await page.getByTestId('mod-chip-wu').click()
      await page.waitForTimeout(900)
      const ranked = await stopSampler(page)
      const rankedShrink = ranked.find((f) => f.modsW < wide.mods.w - 0.5)
      const ex1 = await samplerExtras(page)
      test.info().annotations.push({ type: '02k-timing-ranked', description: JSON.stringify({ firstNarrowedFrameT: rankedShrink?.t, ...ex1 }) })
      expect(rankedShrink, '全 Ranked：Mods 按钮应开始缩').toBeTruthy()
      // 「无延迟」量的是 width 过渡**建立之后**多久见到首个变窄帧（有 240 ms 延迟时 ≥ 240，没有时 ≤ 1–2 帧）。点击到过渡建立是页面响应的时间（CDP 派发 → 处理函数 → 样式重算），
      // 随负载变（02k 段 B 实测，各 n = 10：`transitionrun` 在点击后 无负载 77–84 ms、8 个忙等进程 52–83 ms、16 个忙等进程 71–163 ms；首个变窄帧最大 143 ms，已贴着 150），不是延迟，
      // 所以原点取同一次运行里读到的 `transitionrun`，不取点击。阈值 150 不变（有延迟时这个差 ≥ 240）。
      const runAt1 = ex1.trans.find((x) => x.type === 'transitionrun')?.rel
      expect(runAt1, '全 Ranked：Mods 按钮上应建立一条 width 过渡').toBeDefined()
      const sinceRun1 = rankedShrink!.t - runAt1!
      expect(sinceRun1, `全 Ranked：缩回不得有延迟（width 过渡建立于点击后 ${runAt1!.toFixed(0)}ms，首个变窄帧在点击后 ${rankedShrink!.t.toFixed(0)}ms，隔 ${sinceRun1.toFixed(0)}ms）`).toBeLessThan(150)
      expect(ranked.at(-1)!.badgeOpacity, '全 Ranked：徽标最终不可见').toBe(0)
      expect(Math.abs(ranked.at(-1)!.modsW - base.mods.w), '全 Ranked：按钮最终回到基线宽').toBeLessThanOrEqual(TOL)
      await settleFooter(page)
      const afterRanked = await footerGeometry(page)
      expect(Math.abs(afterRanked.random.x - base.random.x), 'Random 回到基线').toBeLessThanOrEqual(TOL)
      expect(Math.abs(afterRanked.options.x - base.options.x), 'Options 回到基线').toBeLessThanOrEqual(TOL)

      // ---- 路径 2：再选 WU 拉宽，然后全部取消（右键 Mods 按钮 = 官方取消全部）⇒ 没有 mod：徽标先藏，按钮延后 240ms ----
      await page.getByTestId('mod-chip-wu').click()
      await settleFooter(page)
      const wide2 = await footerGeometry(page)
      expect(wide2.mods.w - base.mods.w, '路径 2 的拉宽态').toBeGreaterThan(1)
      await startSampler(page)
      await page.getByTestId('mod-chip-ez').click() // 先取消 EZ（仍有 WU，仍 Unranked）——这一下不应触发任何缩回
      await page.getByTestId('mod-chip-wu').click() // 再取消 WU ⇒ 没有 mod
      await page.waitForTimeout(1000)
      const none = await stopSampler(page)
      // t0 是**第一次** click（取消 EZ）；以第二次 click 为准重算：取「第一次变窄」之前的静默段不影响判定，
      // 这里直接用绝对量判：徽标先藏（不透明度 ≤ 0.05），然后按钮才开始缩。
      const hiddenAt = none.find((f) => f.badgeOpacity <= 0.05)
      const shrinkAt = none.find((f) => f.modsW < wide2.mods.w - 0.5)
      const ex2 = await samplerExtras(page)
      test.info().annotations.push({ type: '02k-timing-none', description: JSON.stringify({ hiddenAtT: hiddenAt?.t, shrinkAtT: shrinkAt?.t, ...ex2 }) })
      expect(hiddenAt, '没有 mod：徽标应淡出').toBeTruthy()
      expect(shrinkAt, '没有 mod：按钮最终应缩回').toBeTruthy()
      expect(shrinkAt!.badgeOpacity, `没有 mod：按钮开始缩的那一帧，徽标应已淡出（不透明度 ${shrinkAt!.badgeOpacity}）`).toBeLessThanOrEqual(0.05)
      // 两个时刻都是按帧采到的：徽标淡到 ≤ 0.05 的时刻 = 240 ms × 0.4522 = 108.5 ms（页面 CSS 是 `cubic-bezier(0.23, 1, 0.32, 1)`，进度到 0.95 在时间的 0.4522 处，数值解），
      // 按钮在 240 ms 延迟走完之后才开始缩，两条过渡由同一次样式变化建立，起点相同，所以连续时间里「徽标藏好」到「按钮开始缩」隔 240 − 108.5 = 131.5 ms。
      // 采到的「徽标藏好」是它之后的第一帧：它前面一帧还在 108.5 ms 之前，所以采到的时刻最多晚 g = 徽标藏好那一帧与前一帧的间隔；「按钮开始缩」是延迟走完之后的第一帧，不会早于 131.5 ms 那一点。
      // 采到的间隔因此 > 131.5 − g。无负载下 g 恒为一帧（31.25 ms，远程桌面会话的垂直同步），131.5 − g = 100.3，原阈值 100 就是它的取整；
      // 负载下帧会掉（该用例的 rAF 间隔中位 31.2 ms，最大 62–94 ms），g 变大，门槛随之降到 131.5 − g，g 取**本次运行**采样里徽标藏好那一帧与前一帧的实测间隔；g 不大于一帧时仍是原来的 100，下限 0（先藏后缩的先后次序不放宽）。
      // 拔掉延迟（`.is-mods-none .ss-footer-button { transition-delay }` 去掉）时按钮在徽标之前就缩，间隔约 −108 ms，仍红。
      const hiddenIdx2 = none.indexOf(hiddenAt!)
      const gapBeforeHidden2 = hiddenIdx2 > 0 ? hiddenAt!.t - none[hiddenIdx2 - 1]!.t : 0
      const need2 = Math.max(0, Math.min(100, 131.5 - gapBeforeHidden2))
      test.info().annotations.push({ type: '02k-timing-none-need', description: JSON.stringify({ gapBeforeHidden: Math.round(gapBeforeHidden2 * 10) / 10, need: Math.round(need2 * 10) / 10, interval: Math.round((shrinkAt!.t - hiddenAt!.t) * 10) / 10 }) })
      expect(shrinkAt!.t - hiddenAt!.t, `没有 mod：徽标藏好之后按钮还要再等一会儿才缩（官方 Delay(240)）；徽标藏好 ${hiddenAt!.t.toFixed(0)}ms，按钮开始缩 ${shrinkAt!.t.toFixed(0)}ms，徽标藏好那一帧与前一帧隔 ${gapBeforeHidden2.toFixed(1)}ms，门槛 ${need2.toFixed(1)}ms`).toBeGreaterThanOrEqual(need2)
      // 延迟合同的直接证据：缩回是一条带 240ms 延迟的 width 过渡。
      expect(Math.abs(none.at(-1)!.modsW - base.mods.w), '没有 mod：按钮最终回到基线宽').toBeLessThanOrEqual(TOL)
      expect(none.at(-1)!.badgeOpacity, '没有 mod：徽标最终不可见').toBe(0)
      expect(errors).toEqual([])
    })

    test('TIMING-CONTRACT：缩回的 width 过渡 = 240ms OutQuint；「没有 mod」带 240ms 延迟，「全 Ranked」没有', async ({ page }) => {
      await songSelectWith(page, ['osu'])
      await openSongSelectMods(page)
      await page.getByTestId('mod-chip-ez').click()
      await page.getByTestId('mod-chip-wu').click()
      await settleFooter(page)

      /** 点一下，立刻读 Mods 按钮上 width 过渡的 delay / duration / easing（过渡在样式重算后才存在，所以等一帧）。 */
      const widthTransition = async (click: () => Promise<void>) => {
        await click()
        return page.evaluate(async () => {
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
          const button = document.querySelector('[data-testid="footer-mods"]')!
          const t = document.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === 'width' && (a.effect as KeyframeEffect).target === button) as CSSTransition | undefined
          if (!t) return null
          const timing = t.effect!.getTiming()
          return { delay: timing.delay, duration: timing.duration, easing: String(timing.easing) }
        })
      }

      const toRanked = await widthTransition(() => page.getByTestId('mod-chip-wu').click()) // 剩 EZ
      expect(toRanked, '全 Ranked：应有一条 width 过渡').not.toBeNull()
      expect(toRanked!.delay, '全 Ranked：无延迟').toBe(0)
      expect(toRanked!.duration, '全 Ranked：240ms').toBe(240)
      expect(toRanked!.easing, '全 Ranked：OutQuint').toBe(OUT_QUINT)
      await settleFooter(page)
      await page.getByTestId('mod-chip-wu').click()
      await settleFooter(page)
      const toNone = await widthTransition(async () => {
        await page.getByTestId('mod-chip-ez').click()
        await page.getByTestId('mod-chip-wu').click()
      })
      expect(toNone, '没有 mod：应有一条 width 过渡').not.toBeNull()
      expect(toNone!.delay, '没有 mod：延迟 240ms（官方 `FooterButtonMods.cs:226-227` `Delay(duration)`）').toBe(240)
      expect(toNone!.duration, '没有 mod：240ms').toBe(240)
      expect(toNone!.easing, '没有 mod：OutQuint').toBe(OUT_QUINT)
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// MODS-U / OPTIONS-U
// ---------------------------------------------------------------------------------------------------------------------
for (const vp of VIEWPORTS) {
  test.describe(`43j 内部控件的尺寸 = 规则表 N × u @${vp.label}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('MODS-U：卡片 / 开关区 / 字号 / 间距 / 搜索框 / 按钮 / Ranked 盒 = 规则表；另有不经过 u 的同屏比例', async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWith(page, ['osu'])
      const u = await readU(page)
      expect(Math.abs(u - officialU(vp.width, vp.height)), `--ss-u 应 = 闭式 u；读到 ${u}`).toBeLessThan(1e-6)
      await openSongSelectMods(page)
      await expect(page.getByTestId('mod-panel-search'), '搜索框默认展开').toBeVisible()

      const facts = await page.evaluate(() => {
        const q = (sel: string) => document.querySelector(sel) as HTMLElement
        const rect = (el: Element) => el.getBoundingClientRect()
        const num = (v: string) => Number.parseFloat(v)
        const chip = q('[data-testid="mod-chip-ez"]')
        const chip2 = chip.nextElementSibling as HTMLElement // 同一网格里紧跟着 EZ 的那张卡
        const chipBefore = getComputedStyle(chip, '::before')
        const text = q('[data-testid="mod-chip-ez"] .ss-mod-chip-text')
        const grid = q('.ss-mod-chips')
        const panel = q('[data-testid="mod-panel"]')
        const search = q('.ss-mod-search-box')
        const input = q('[data-testid="mod-panel-search"]')
        const close = q('[data-testid="footer-mods-close"]')
        const ranking = q('[data-testid="mod-ranking-status"]')
        const rankingText = q('[data-testid="mod-ranking-text"]')
        const matrixC = (el: Element, pseudo: string | null) => {
          const m = new DOMMatrixReadOnly(getComputedStyle(el, pseudo).transform)
          return m.c
        }
        return {
          chipH: rect(chip).height, chipRadius: num(chipBefore.borderTopLeftRadius), chipBorder: num(chipBefore.borderTopWidth),
          chipShear: matrixC(chip, '::before'), chipTextShear: matrixC(text, '::before'), chipSelfTransform: getComputedStyle(chip).transform,
          switchIdle: rect(q('[data-testid="mod-chip-ez"] .ss-mod-chip-switch')).width,
          title: num(getComputedStyle(q('[data-testid="mod-chip-ez"] .ss-mod-chip-name')).fontSize),
          titleWeight: getComputedStyle(q('[data-testid="mod-chip-ez"] .ss-mod-chip-name')).fontWeight,
          acronym: num(getComputedStyle(q('[data-testid="mod-chip-ez"] .ss-mod-chip-switch')).fontSize),
          hotkey: num(getComputedStyle(q('[data-testid="mod-chip-ez"] .ss-mod-chip-hotkey')).fontSize),
          textPadX: num(getComputedStyle(text).paddingLeft), textPadY: num(getComputedStyle(text).paddingTop),
          gridColGap: num(getComputedStyle(grid).columnGap), gridRowGap: num(getComputedStyle(grid).rowGap),
          panelPad: num(getComputedStyle(panel).paddingLeft),
          sameRowGap: rect(chip2).x - rect(chip).right, // EZ 与它的下一张卡在同一行相邻（第 2 列），见下面的自检
          sameRow: Math.abs(rect(chip2).y - rect(chip).y) < 0.5,
          searchH: rect(search).height, searchTyped: num(getComputedStyle(input).fontSize), searchPlaceholder: num(getComputedStyle(input, '::placeholder').fontSize),
          searchRadius: num(getComputedStyle(search, '::before').borderTopLeftRadius), searchShear: matrixC(search, '::before'),
          closeH: rect(close).height,
          rankH: rect(ranking).height, rankW: rect(ranking).width, rankFont: num(getComputedStyle(rankingText).fontSize),
          rankRadius: num(getComputedStyle(ranking, '::before').borderTopLeftRadius), rankBorder: num(getComputedStyle(ranking, '::before').borderTopWidth),
          rankShear: matrixC(ranking, '::before'),
        }
      })

      expectUnits(facts.chipH, R.cardH, u, '卡片高（ModSelectPanel.cs:47）')
      expectUnits(facts.chipRadius, R.cardRadius, u, '卡片圆角（:46）')
      expectBorderUnits(facts.chipBorder, R.cardBorder, u, '卡片边框（:87）')
      expect(facts.chipSelfTransform, '卡片本体不带变换（正文正立）').toBe('none')
      expect(Math.abs(facts.chipShear + 0.2), `卡片形状层斜切 c ≈ −0.2（OsuGame.SHEAR，竖边呈「/」）；读到 ${facts.chipShear}`).toBeLessThan(0.005)
      expect(Math.abs(facts.chipTextShear + 0.2), '文字区形状层斜切同号').toBeLessThan(0.005)
      expectUnits(facts.switchIdle, R.switchIdle, u, '开关区待机宽（ModPanel.cs:23）')
      expectUnits(facts.title, R.title, u, '标题字号（ModSelectPanel.cs:128）')
      expect(Number(facts.titleWeight), '标题半粗').toBe(600)
      expectUnits(facts.acronym, R.title, u, '开关区缩写字号')
      expectUnits(facts.hotkey, R.desc, u, '热键字母字号')
      expectUnits(facts.textPadX, R.textPadX, u, '文字区水平内边距（:120）')
      expectUnits(facts.textPadY, R.textPadY, u, '文字区垂直内边距（:121）')
      expectUnits(facts.gridColGap, R.gap, u, '卡片列间距（ModSelectColumn.cs:169）')
      expectUnits(facts.gridRowGap, R.gap, u, '卡片行间距')
      expectUnits(facts.panelPad, R.panelPad, u, '列内边距（:170）')
      expect(facts.sameRow, '自检：EZ 与它的下一张卡在网格同一行（否则「同行间距」读数无意义）').toBe(true)
      expectUnits(facts.sameRowGap, R.gap, u, '同一行相邻两张卡的实际间距')
      expectUnits(facts.searchH, R.searchH, u, '搜索框高（ShearedSearchTextBox.cs:54）')
      expectUnits(facts.searchTyped, R.searchTyped, u, '搜索框键入字号（:147）')
      expectUnits(facts.searchPlaceholder, R.searchPlaceholder, u, '搜索框占位字号（:118 = 文字区高的一半）')
      expectUnits(facts.searchRadius, R.cardRadius, u, '搜索框圆角（:21）')
      expect(Math.abs(facts.searchShear + 0.2), '搜索框斜切同号').toBeLessThan(0.005)
      expectUnits(facts.closeH, R.controlH, u, '关闭按钮高')
      expectUnits(facts.rankH, R.rankH, u, 'Ranked 盒高（ModFooterInformationDisplay.cs:36-44）')
      expect(facts.rankW, 'Ranked 盒宽不小于 100u').toBeGreaterThanOrEqual(R.rankMinW * u - TOL)
      expectUnits(facts.rankFont, R.rankFont, u, 'Ranked 文字字号（RankingInformationDisplay.cs:82）')
      expectUnits(facts.rankRadius, R.rankRadius, u, 'Ranked 盒圆角')
      expectBorderUnits(facts.rankBorder, R.cardBorder, u, 'Ranked 盒边框')
      expect(Math.abs(facts.rankShear + 0.2), 'Ranked 盒斜切同号').toBeLessThan(0.005)

      // 不经过 u 的同屏比例：直接比两个被测物（与 u 无关）。
      expect(facts.chipH / facts.title, '卡片高 ÷ 标题字号 = 42 / 18').toBeCloseTo(R.cardH / R.title, 2)
      expect(facts.searchH / facts.chipH, '搜索框高 ÷ 卡片高 = 42 / 42').toBeCloseTo(1, 2)
      expect(facts.rankH / facts.chipH, 'Ranked 盒高 ÷ 卡片高 = 50 / 42').toBeCloseTo(R.rankH / R.cardH, 2)
      expect(facts.closeH / facts.chipH, '按钮高 ÷ 卡片高 = 30 / 42').toBeCloseTo(R.controlH / R.cardH, 2)

      // 选中态的开关区宽 = 70u（150ms 过渡，轮询到稳定）。
      await page.getByTestId('mod-chip-ez').click()
      await expect
        .poll(() => page.locator('[data-testid="mod-chip-ez"] .ss-mod-chip-switch').evaluate((el) => el.getBoundingClientRect().width), { timeout: 3000 })
        .toBeGreaterThan(R.switchActive * u - TOL)
      const active = await page.locator('[data-testid="mod-chip-ez"] .ss-mod-chip-switch').evaluate((el) => el.getBoundingClientRect().width)
      expectUnits(active, R.switchActive, u, '开关区选中宽（ModPanel.cs:24）')
      expect(errors).toEqual([])
    })

    test('OPTIONS-U：外框 / 间距 / 标题块 / 动作按钮 / 图标 / 关闭钮 = 规则表（FooterButtonOptions.Popover.cs）', async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWith(page, ['osu'])
      const u = await readU(page)
      expect(Math.abs(u - officialU(vp.width, vp.height)), `--ss-u 应 = 闭式 u；读到 ${u}`).toBeLessThan(1e-6)
      await openSongSelectOptions(page)

      const facts = await page.evaluate(() => {
        const num = (v: string) => Number.parseFloat(v)
        const panel = document.querySelector('[data-testid="options-panel"]') as HTMLElement
        const pcs = getComputedStyle(panel)
        const actions = [...panel.querySelectorAll<HTMLElement>('.ss-options-action')].map((el) => {
          const cs = getComputedStyle(el)
          const r = el.getBoundingClientRect()
          const icon = el.querySelector('.ss-options-icon') as SVGElement
          const ir = icon.getBoundingClientRect()
          const textEl = el.querySelector('.ss-options-action-text') as HTMLElement
          return {
            id: el.getAttribute('data-testid'), x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom, radius: num(cs.borderTopLeftRadius), font: num(cs.fontSize), padL: num(cs.paddingLeft),
            iconW: ir.width, iconH: ir.height, iconLeft: ir.left - r.left, textLeft: textEl.getBoundingClientRect().left - r.left, disabled: (el as HTMLButtonElement).disabled,
          }
        })
        const labels = [...panel.querySelectorAll<HTMLElement>('.ss-options-label')].map((el) => ({
          pad: num(getComputedStyle(el).paddingLeft),
          head: num(getComputedStyle(el.querySelector('.ss-options-label-head') as HTMLElement).fontSize),
          headWeight: getComputedStyle(el.querySelector('.ss-options-label-head') as HTMLElement).fontWeight,
          context: el.querySelector('.ss-options-label-context') ? num(getComputedStyle(el.querySelector('.ss-options-label-context') as HTMLElement).fontSize) : null,
        }))
        const close = document.querySelector('[data-testid="footer-options-close"]') as HTMLElement
        const spacerEl = panel.querySelector('.ss-options-spacer') as HTMLElement
        const spacer = { h: spacerEl.getBoundingClientRect().height, isButton: spacerEl.matches('button, [role="button"]') }
        return {
          panelW: panel.getBoundingClientRect().width, panelRadius: num(pcs.borderTopLeftRadius), panelPad: num(pcs.paddingLeft), panelGap: num(pcs.rowGap),
          actions, labels, spacer, closeH: close.getBoundingClientRect().height, closeFont: num(getComputedStyle(close).fontSize),
          closeRadius: num(getComputedStyle(close, '::before').borderTopLeftRadius),
        }
      })

      // 外框：宽 = 275u（动作按钮 265 + 内边距各 5）+ 1px 描边 ×2；圆角 10；内边距 5；动作间距 3。
      expect(Math.abs(facts.panelW - (R.optW * u + 2)), `弹层宽应 = 275u + 2px = ${(R.optW * u + 2).toFixed(3)}；读到 ${facts.panelW.toFixed(3)}`).toBeLessThanOrEqual(TOL)
      expectUnits(facts.panelRadius, R.optRadius, u, '弹层圆角（OsuPopover.cs:38）')
      expectUnits(facts.panelPad, R.optPad, u, '弹层内边距（Popover.cs:51）')
      expectUnits(facts.panelGap, R.optGap, u, '弹层动作间距（Popover.cs:57）')
      // 动作顺序与分组同官方（`Popover.cs:60-67`、`SoloSongSelect.cs:63-95`）：[导入, 导入文件夹 | 删除 | 开始, 已游玩, 清空成绩]；「删除整份谱面集」排在「当前难度」之外，它是整组的动作。
      // 单难度集合不能隐藏，官方这时不列「隐藏」（`SoloSongSelect.cs:93-94`，`beatmaps.CanHide(beatmap)`），所以是 6 个（43u D174）。
      // 「导入文件夹」是浏览器形态补的入口，官方没有（票面 34c 裁定 3、段 B 目录入口）。
      expect(facts.actions.length, '动作按钮应有 6 个（导入 / 导入文件夹 / 删除 / 开始 / 已游玩 / 清空成绩；单难度集合不列隐藏）').toBe(6)
      expect(facts.actions.map((a) => a.id), '动作集合与顺序同官方（34c：通用组多一个导入文件夹）').toEqual(['footer-import', 'footer-import-directory', 'options-delete-set', 'options-start', 'options-played', 'options-clear-scores'])
      for (const a of facts.actions) {
        expectUnits(a.h, R.optBtnH, u, `${a.id} 高（Popover.cs:174）`)
        expectUnits(a.w, R.optBtnW, u, `${a.id} 宽`)
        expectUnits(a.radius, R.optBtnRadius, u, `${a.id} 圆角（:181）`)
        expectUnits(a.font, R.optBtnFont, u, `${a.id} 字号（OsuFont.cs:20）`)
        expectUnits(a.iconW, R.optIcon, u, `${a.id} 图标宽（:187）`)
        expectUnits(a.iconH, R.optIcon, u, `${a.id} 图标高`)
        expectUnits(a.iconLeft, R.optIconLeft, u, `${a.id} 图标距左（:188）`)
        expectUnits(a.textLeft, R.optTextPad, u, `${a.id} 文字距左（:199）`)
      }
      // 相邻动作按钮（中间没有标题块 / 间隔）之间的实际间距 = 3u：导入 → 导入文件夹；已游玩 → 清空。
      // 原值 → 新值 + 理由（第三阶段）：原值的配对是旧顺序里的 开始→已游玩→隐藏→清空→删除；顺序变了，配对跟着变。43u：单难度集合里没有「隐藏」，配对只剩 已游玩 → 清空。
      const byId = new Map(facts.actions.map((a) => [a.id, a]))
      const gap = (a: string, b: string) => byId.get(b)!.y - byId.get(a)!.bottom
      for (const [a, b] of [['footer-import', 'footer-import-directory'], ['options-played', 'options-clear-scores']] as const) {
        expectUnits(gap(a, b), R.optGap, u, `${a} 与 ${b} 之间的实际间距`)
      }
      // 开始 → 已游玩之间是 10u 的间隔（官方 `OsuMenuItemSpacer` ⇒ `Height = 10`，`Popover.cs:77-83`），它与前后兄弟各隔 3u ⇒ 按钮之间实际 16u。
      expectUnits(gap('options-start', 'options-played'), R.optGap + R.optSpacer + R.optGap, u, 'options-start 与 options-played 之间（3 + 10 + 3）')
      expectUnits(facts.spacer.h, R.optSpacer, u, '间隔高（SoloSongSelect.cs:68 / Popover.cs:77-83）')
      expect(facts.spacer.isButton, '间隔不是按钮（数字键序号不数它）').toBe(false)
      // 标题块：内边距 10、头 16 半粗、上下文 13。
      // 原值 → 新值 + 理由（第三阶段）：原值 2 个标题块（通用 / 当前难度）；新值 3 个（通用 / 所有难度 / 当前难度），与官方一致。
      expect(facts.labels.length, '标题块应有 3 个（通用 / 所有难度 / 当前难度）').toBe(3)
      for (const label of facts.labels) {
        expectUnits(label.pad, R.optLabelPad, u, '标题块内边距（Popover.cs:110）')
        expectUnits(label.head, R.optLabelHead, u, '标题块头字号（:113）')
        expect(Number(label.headWeight), '标题块头半粗').toBe(600)
      }
      expect(facts.labels[0]!.context, '「通用」没有上下文行').toBeNull()
      expectUnits(facts.labels[1]!.context!, R.optLabelContext, u, '「所有难度」上下文字号（:121）')
      expectUnits(facts.labels[2]!.context!, R.optLabelContext, u, '「当前难度」上下文字号（:121）')
      // 关闭钮同 Mods 浮层的关闭钮（30u 高、圆角 7、字号 16）。
      expectUnits(facts.closeH, R.controlH, u, 'Options 关闭钮高')
      expectUnits(facts.closeFont, R.controlFont, u, 'Options 关闭钮字号')
      expectUnits(facts.closeRadius, R.cardRadius, u, 'Options 关闭钮圆角')

      // 不经过 u 的同屏比例。
      const first = facts.actions[0]!
      expect(first.h / first.font, '动作按钮高 ÷ 字号 = 50 / 16').toBeCloseTo(R.optBtnH / R.optBtnFont, 2)
      expect(first.iconLeft / first.h, '图标距左 ÷ 按钮高 = 15 / 50').toBeCloseTo(R.optIconLeft / R.optBtnH, 2)
      expect(first.textLeft / first.h, '文字距左 ÷ 按钮高 = 40 / 50').toBeCloseTo(R.optTextPad / R.optBtnH, 2)
      expect((facts.panelW - 2) / first.h, '弹层内宽 ÷ 按钮高 = 275 / 50').toBeCloseTo(R.optW / R.optBtnH, 2)
      expect(errors).toEqual([])
    })

    test('OPTIONS-ORDER：分组 / 顺序 / 上下文 / 间隔照官方（Popover.cs:60-67）：通用 → 所有难度（删除）→ 当前难度（开始 · 间隔 · 标记 · 清空 · 隐藏（仅多难度集合））', async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWith(page, ['osu'])
      const u = await readU(page)
      await openSongSelectOptions(page)
      const items = await page.evaluate(() => {
        const panel = document.querySelector('[data-testid="options-panel"]')!
        return [...panel.children]
          .filter((el) => !el.classList.contains('ss-footer-panel-heading'))
          .map((el) => {
            const r = el.getBoundingClientRect()
            const base = { top: r.top, bottom: r.bottom, height: r.height }
            if (el.classList.contains('ss-options-label')) {
              return { kind: 'label', name: el.querySelector('.ss-options-label-head')!.textContent!.trim(), context: el.querySelector('.ss-options-label-context')?.textContent?.trim() ?? null, ...base }
            }
            if (el.classList.contains('ss-options-action')) return { kind: 'button', name: el.getAttribute('data-testid')!, context: null, ...base }
            if (el.classList.contains('ss-options-spacer')) return { kind: 'spacer', name: '', context: null, ...base }
            return { kind: 'other', name: el.className, context: null, ...base }
          })
      })
      expect(items.map((i) => (i.kind === 'spacer' ? 'spacer' : `${i.kind}:${i.name}`)), 'DOM 顺序').toEqual([
        'label:通用', 'button:footer-import', 'button:footer-import-directory',
        'label:所有难度', 'button:options-delete-set',
        'label:当前难度', 'button:options-start', 'spacer', 'button:options-played', 'button:options-clear-scores',
      ])
      // 43u 改（D174）：原值 = 末尾还有 'button:options-hide'（单难度集合里画成禁用）；新值 = 不列出。官方 `SoloSongSelect.cs:93-94`：不能隐藏就不出现。
      // 视觉顺序也要是这个顺序（不能靠 CSS `order` 之类把 DOM 顺序抵消掉）：自上而下不重叠。
      for (let i = 1; i < items.length; i++) expect(items[i]!.top, `${items[i]!.name || items[i]!.kind} 应在 ${items[i - 1]!.name || items[i - 1]!.kind} 之下`).toBeGreaterThanOrEqual(items[i - 1]!.bottom - TOL)
      // 上下文：「通用」没有；「所有难度」= 谱面集显示名「艺术家 - 标题 (谱师)」；「当前难度」= 难度名（只有难度名，不带标题）。
      const byName = new Map(items.map((i) => [i.name, i]))
      expect(byName.get('通用')!.context, '「通用」没有上下文').toBeNull()
      expect(byName.get('所有难度')!.context, '「所有难度」的上下文 = 谱面集显示名（官方 BeatmapSetInfo.ToString()）').toBe('ppy - 43j mods panel osu (43j)')
      expect(byName.get('当前难度')!.context, '「当前难度」的上下文只有难度名（官方 beatmap.DifficultyName）').toBe(VERSION.osu)
      // 间隔：10u，且夹在「开始」与「标记」之间（两侧各留 3u 的流式间距）。
      const spacer = items.find((i) => i.kind === 'spacer')!
      expectUnits(spacer.height, R.optSpacer, u, '间隔高')
      expectUnits(spacer.top - byName.get('options-start')!.bottom, R.optGap, u, '开始 → 间隔')
      expectUnits(byName.get('options-played')!.top - spacer.bottom, R.optGap, u, '间隔 → 标记')
      // 删除整份谱面集不再挂在「当前难度」下面：它在「所有难度」之后、「当前难度」之前。
      expect(byName.get('options-delete-set')!.top, '删除在「所有难度」标题之下').toBeGreaterThanOrEqual(byName.get('所有难度')!.bottom - TOL)
      expect(byName.get('options-delete-set')!.bottom, '删除在「当前难度」标题之上').toBeLessThanOrEqual(byName.get('当前难度')!.top + TOL)
      expect(errors).toEqual([])
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// SCROLL（第三阶段，leader 裁定 2026-10-15「审第二阶段报告后」第 3 条）：Mods 浮层的滚动结构照官方
//   `ModSelectOverlay.cs:183-189` 搜索框在列上方、不随列滚动；`ModSelectColumn.cs:160-165` 每列自己纵向滚动；Ranked / Unranked 在浮层页脚。
//   本仓：只有 `[data-testid="mod-chips-scroll"]`（包着卡片网格）滚；浮层自己不滚。
// ---------------------------------------------------------------------------------------------------------------------
const VIEWPORTS3 = [
  { label: '1024×768', width: 1024, height: 768 },
  { label: '1920×1080', width: 1920, height: 1080 },
  { label: '2560×1080', width: 2560, height: 1080 },
] as const

interface Rect4 { top: number; bottom: number; left: number; right: number; width: number; height: number }
interface ModsLayout {
  vw: number
  vh: number
  overlay: Rect4
  overlayScroll: { top: number; height: number; client: number }
  title: Rect4
  close: Rect4
  search: Rect4
  panel: Rect4
  scroller: Rect4
  scrollerScroll: { top: number; height: number; client: number }
  grid: Rect4
  ranking: Rect4
  chips: (Rect4 & { id: string; skew: number })[]
}

async function modsLayout(page: Page): Promise<ModsLayout> {
  return page.evaluate(() => {
    const rect = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
    }
    const q = (sel: string) => document.querySelector(sel) as HTMLElement
    const overlay = q('[data-testid="mods-overlay"]')
    const scroller = q('[data-testid="mod-chips-scroll"]')
    return {
      vw: window.innerWidth,
      vh: window.innerHeight,
      overlay: rect(overlay),
      overlayScroll: { top: overlay.scrollTop, height: overlay.scrollHeight, client: overlay.clientHeight },
      title: rect(q('[data-testid="mods-overlay"] .ss-footer-panel-heading h2')),
      close: rect(q('[data-testid="footer-mods-close"]')),
      search: rect(q('.ss-mod-search-box')),
      panel: rect(q('[data-testid="mod-panel"]')),
      scroller: rect(scroller),
      scrollerScroll: { top: scroller.scrollTop, height: scroller.scrollHeight, client: scroller.clientHeight },
      grid: rect(q('.ss-mod-chips')),
      ranking: rect(q('[data-testid="mod-ranking-status"]')),
      // skew = 形状层 `::before` 的 skewX 矩阵 c（= tan 角，负值）；变换轴在 right top，所以左下角比卡的左缘再往左 |c| × 卡高。
      chips: [...document.querySelectorAll('.ss-mod-chip')].map((c) => ({ id: c.getAttribute('data-testid')!, ...rect(c), skew: new DOMMatrixReadOnly(getComputedStyle(c, '::before').transform).c })),
    }
  })
}

function insideBox(inner: Rect4, outer: { top: number; bottom: number; left: number; right: number }, eps = 0.5): boolean {
  return inner.top >= outer.top - eps && inner.bottom <= outer.bottom + eps && inner.left >= outer.left - eps && inner.right <= outer.right + eps
}

/** 一张卡在滚动区里**可见**的那一部分（滚动区会把卡裁掉）；完全被裁掉时返回 null。 */
function visiblePart(chip: Rect4, scroller: Rect4): Rect4 | null {
  const top = Math.max(chip.top, scroller.top)
  const bottom = Math.min(chip.bottom, scroller.bottom)
  const left = Math.max(chip.left, scroller.left)
  const right = Math.min(chip.right, scroller.right)
  if (bottom <= top || right <= left) return null
  return { top, bottom, left, right, width: right - left, height: bottom - top }
}

function overlaps(a: Rect4, b: Rect4, eps = 0.5): boolean {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > eps && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > eps
}

/** 把鼠标移到网格上用滚轮滚到底（真实输入，不是改 scrollTop），等到 scrollTop 稳定。 */
async function wheelGridToBottom(page: Page): Promise<void> {
  const box = (await page.getByTestId('mod-chips-scroll').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect
    .poll(
      async () => {
        await page.mouse.wheel(0, 800)
        return page.getByTestId('mod-chips-scroll').evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop))
      },
      { timeout: 10_000, intervals: [60] },
    )
    .toBeLessThanOrEqual(1)
}

/** 让一张卡压在滚动区的上沿或下沿（露出一半、另一半在边外），返回它的 testid；找不到能做到这一点的卡就返回 null。 */
async function straddleEdge(page: Page, edge: 'top' | 'bottom'): Promise<string | null> {
  return page.evaluate((which) => {
    const scroller = document.querySelector('[data-testid="mod-chips-scroll"]') as HTMLElement
    const max = scroller.scrollHeight - scroller.clientHeight
    const sr = scroller.getBoundingClientRect()
    for (const chip of document.querySelectorAll<HTMLElement>('.ss-mod-chip')) {
      const r = chip.getBoundingClientRect()
      const contentY = r.top - sr.top + scroller.scrollTop
      const target = which === 'top' ? contentY + r.height / 2 : contentY + r.height / 2 - scroller.clientHeight
      if (target > 2 && target < max - 2) {
        scroller.scrollTop = target
        return chip.getAttribute('data-testid')
      }
    }
    return null
  }, edge)
}

for (const vp of VIEWPORTS3) {
  test.describe(`43j Mods 浮层滚动结构 @${vp.label}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('SCROLL：mania 溢出时只有卡片网格滚；标题 / 关闭钮 / 搜索框固定且在可视框内；最后一张卡完整可见；页脚里的 Ranked 盒不与卡相交；卡在滚动区边缘被干净裁掉', async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWith(page, ['mania'])
      const u = await readU(page)
      expect(Math.abs(u - officialU(vp.width, vp.height)), `--ss-u 应 = 闭式 u；读到 ${u}`).toBeLessThan(1e-6)
      await openSongSelectMods(page)
      const f0 = await modsLayout(page)

      // 自检：这一档视口里 mania 的网格确实溢出（否则没走到「滚」这件事），且停在顶部。
      expect(f0.scrollerScroll.height, `自检：${vp.label} 里 mania 的卡片网格应溢出（scrollHeight > clientHeight）`).toBeGreaterThan(f0.scrollerScroll.client + 1)
      expect(f0.scrollerScroll.top, '自检：网格停在顶部').toBe(0)
      // 浮层自己不滚（不溢出）：溢出只由网格这一层吃掉。
      expect(f0.overlayScroll.height, '浮层自己不应溢出（scrollHeight ≤ clientHeight）').toBeLessThanOrEqual(f0.overlayScroll.client + 1)

      // 43u 改：原值 fixedKeys 含 'ranking'（Ranked 盒在浮层主体里、固定在面板下方 7u）；新值去掉。理由：D172 把它挪进页脚行，不再属于浮层可视框（位置另由 43u 的 spec 断言）。
      const fixedKeys = ['title', 'close', 'search'] as const
      const viewport = { top: 0, left: 0, bottom: f0.vh, right: f0.vw }
      for (const key of fixedKeys) {
        expect(insideBox(f0[key], f0.overlay), `起始：${key} 应在浮层可视框内`).toBe(true)
        expect(insideBox(f0[key], viewport), `起始：${key} 应在视口内`).toBe(true)
      }
      // 43u 改：原值 = Ranked 盒固定在面板下方 7u；新值 = 它在页脚行里，整个盒子在浮层（含面板）的下沿之下。
      expect(f0.ranking.top, 'Ranked 盒在页脚行：上沿在浮层下沿之下').toBeGreaterThanOrEqual(f0.overlay.bottom - 0.5)
      // 网格上下 / 左右留出的余量：焦点环（2px 轮廓 + 2px 间距 = 4px）与斜切形状层左下角的探出不被滚动区裁掉。
      const first = f0.chips[0]!
      expect(first.top - f0.scroller.top, '网格上沿到滚动区上沿 ≥ 4px（焦点环不被裁）').toBeGreaterThanOrEqual(4 - TOL)
      // 原值 → 新值 + 理由（第三阶段第四轮视觉）：原值 = 第一列卡左缘到滚动区左缘 ≥ 0.2 × 42u（只按最矮的卡算）；
      // 新值 = 每张卡的斜切左下角（左缘 + c × 卡高，c = 形状层 skewX 矩阵的 c）都不越过滚动区左缘。理由：斜切左下角随卡高探出，内边距 10u 只够 42u 的卡，
      // 这条守「斜切角不被滚动区裁掉」。
      for (const chip of f0.chips) {
        const cornerX = chip.left + chip.skew * chip.height
        expect(cornerX, `${chip.id} 的斜切左下角（${cornerX.toFixed(1)}）不越过滚动区左缘（${f0.scroller.left.toFixed(1)}）`).toBeGreaterThanOrEqual(f0.scroller.left - 0.5)
      }

      // ---- 滚轮滚到底 ----
      await wheelGridToBottom(page)
      const f1 = await modsLayout(page)
      expect(f1.overlayScroll.top, '滚的是网格，不是浮层').toBe(0)
      expect(f1.scrollerScroll.top, '网格应已往下滚').toBeGreaterThan(0)
      for (const key of fixedKeys) {
        expect(insideBox(f1[key], f1.overlay), `滚到底后：${key} 仍在浮层可视框内`).toBe(true)
        expect(insideBox(f1[key], viewport), `滚到底后：${key} 仍在视口内`).toBe(true)
        expect(Math.abs(f1[key].top - f0[key].top), `${key} 不随网格滚动（top 不变）；${f0[key].top.toFixed(2)} → ${f1[key].top.toFixed(2)}`).toBeLessThanOrEqual(TOL)
        expect(Math.abs(f1[key].left - f0[key].left), `${key} 不随网格滚动（left 不变）`).toBeLessThanOrEqual(TOL)
      }
      const last = f1.chips.at(-1)!
      expect(insideBox(last, f1.scroller), `最后一张卡（${last.id}）完整落在滚动区内`).toBe(true)
      expect(insideBox(last, viewport), `${last.id} 在视口内`).toBe(true)
      expect(last.bottom, `${last.id} 不被 Ranked 盒压住：卡下沿 ≤ 盒上沿`).toBeLessThanOrEqual(f1.ranking.top + 0.5)
      const hit = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest('.ss-mod-chip')?.getAttribute('data-testid') ?? null,
        { x: (last.left + last.right) / 2, y: (last.top + last.bottom) / 2 },
      )
      expect(hit, `${last.id} 中心点真的落在它自己这张卡上（没有被别的元素盖住）`).toBe(last.id)
      for (const chip of f1.chips) {
        const seen = visiblePart(chip, f1.scroller)
        expect(seen !== null && overlaps(seen, f1.ranking), `Ranked 盒不得与 ${chip.id} 的可见部分相交`).toBe(false)
      }
      expect(f1.ranking.top, 'Ranked 盒在滚动区下方').toBeGreaterThanOrEqual(f1.scroller.bottom - 0.5)
      // 容差 0.5px：scrollTop 按设备像素取整，最大滚动位置可差不到 1px（实测 3.92）。
      expect(f1.scroller.bottom - last.bottom, '网格下沿到滚动区下沿 ≈ 4px（焦点环不被裁）').toBeGreaterThanOrEqual(4 - 0.5)

      // ---- B3：卡压在滚动区上 / 下沿，被干净地裁掉；标题与搜索框仍在原位 ----
      for (const edge of ['top', 'bottom'] as const) {
        const id = await straddleEdge(page, edge)
        expect(id, `自检：应能让某张卡压在滚动区${edge === 'top' ? '上' : '下'}沿（否则没测到裁剪）`).not.toBeNull()
        const f2 = await modsLayout(page)
        const chip = f2.chips.find((c) => c.id === id)!
        const edgeY = edge === 'top' ? f2.scroller.top : f2.scroller.bottom
        expect(chip.top < edgeY - 1 && chip.bottom > edgeY + 1, `${id} 应跨在滚动区${edge}沿（卡 ${chip.top.toFixed(1)}–${chip.bottom.toFixed(1)}，沿 ${edgeY.toFixed(1)}）`).toBe(true)
        const cx = (chip.left + chip.right) / 2
        const probe = await page.evaluate(
          ({ x, outsideY, insideY }) => ({
            outside: document.elementFromPoint(x, outsideY)?.closest('.ss-mod-chip')?.getAttribute('data-testid') ?? null,
            inside: document.elementFromPoint(x, insideY)?.closest('.ss-mod-chip')?.getAttribute('data-testid') ?? null,
          }),
          { x: cx, outsideY: edge === 'top' ? edgeY - 2 : edgeY + 2, insideY: edge === 'top' ? edgeY + chip.height / 4 : edgeY - chip.height / 4 },
        )
        expect(probe.outside, `滚动区${edge}沿之外 2px、卡的横向中心处不应点到任何卡（被裁掉了）`).toBeNull()
        expect(probe.inside, `滚动区${edge}沿之内 1/4 卡高处应点到 ${id}（可见的那一半）`).toBe(id)
        for (const key of fixedKeys) {
          expect(Math.abs(f2[key].top - f0[key].top), `${edge} 压边时 ${key} 仍在原位`).toBeLessThanOrEqual(TOL)
        }
        for (const other of f2.chips) {
          const seen = visiblePart(other, f2.scroller)
          expect(seen !== null && overlaps(seen, f2.ranking), `${edge} 压边时 Ranked 盒不得与 ${other.id} 的可见部分相交`).toBe(false)
        }
      }
      expect(errors).toEqual([])
    })

    test('SCROLL-OSU：osu 网格装得下时（搜索收窄）不溢出（没有滚动、没有滚动条），版面逐项等于「标题 → 设置行 → 搜索框 → 网格」按 7u 间距叠放（同第二阶段；Ranked 盒 43u 起在页脚行）', async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWith(page, ['osu'])
      const u = await readU(page)
      await openSongSelectMods(page)
      // 门禁修复（22e 之后）原值 → 新值 + 理由：原值直接量 osu 的整张网格，前提是 osu 的卡装得下（43j 当时 16 张）。22e（23b5f2ac）照官方
      // `OsuRuleset.cs:165-176`（减难 EZ、NF、HT/DC；加难 HR、SD/PF……）补上 NF、SD、PF，osu 变成 19 张，三档视口都多出一行、网格溢出
      // （1024×768 scrollHeight 467 > clientHeight 442；1920×1080 与 2560×1080 653 > 636）——溢出时只滚网格，正是 SCROLL 用例验的结构（官方每列也自己滚，
      // `ModSelectColumn.cs:160-165`）。本用例验的是票面「osu 模式不溢出时，版面与第二阶段的读数一致」这一支，所以新值先用浮层自己的搜索框把网格收窄到
      // HT、DT 两张（与以后再补多少 mod 无关），再量同一组断言；断言与容差一条没改。
      await page.getByTestId('mod-panel-search').fill('time')
      await expect(page.locator('.ss-mod-chip')).toHaveCount(2)
      await expect(page.getByTestId('mod-chip-ht')).toBeVisible()
      await expect(page.getByTestId('mod-chip-dt')).toBeVisible()
      const f = await modsLayout(page)
      expect(f.scrollerScroll.height, 'osu 的网格不溢出').toBeLessThanOrEqual(f.scrollerScroll.client + 1)
      expect(f.overlayScroll.height, 'osu 的浮层不溢出').toBeLessThanOrEqual(f.overlayScroll.client + 1)
      const hasScrollbar = await page.getByTestId('mod-chips-scroll').evaluate((el) => (el as HTMLElement).offsetWidth - el.clientWidth)
      expect(hasScrollbar, '没有滚动条占宽').toBe(0)
      // 面板内部从上到下：边框 1px + 内边距 7u，然后是搜索框；搜索框与卡片网格之间 7u。
      expect(Math.abs(f.search.top - (f.panel.top + 1 + R.gap * u)), '搜索框距面板内边距（热键风格与自动聚焦两项已挪进设置页，51 R2）').toBeLessThanOrEqual(TOL)
      expectUnits(f.grid.top - f.search.bottom, R.gap, u, '网格与搜索框之间')
      // 门禁修复（22j 之后）原值 → 新值 + 理由：22j 在 Mods 浮层最左边加了预设列（官方 `ModSelectOverlay.cs:322-328`，选歌页 `SongSelect.cs:333` `ShowPresets = true`），
      // 它与卡片网格的滚动区排成一行。原值（网格下沿 = 面板下沿 − 1 − 7u、网格左缘 = 面板左缘 + 1 + 7u）把「网格独占这一行的高度与宽度」当前提，官方没有这个前提：
      // 所有列同高、都占满列区——`ModSelectColumn.cs:71-72`（`RelativeSizeAxes = Axes.Y`；`ModPresetColumn.cs` 全文没有 AutoSizeAxes / RelativeSizeAxes，继承它），
      // 包着列的 `ColumnDimContainer`（`ModSelectOverlay.cs:782-783`）与 `ColumnFlowContainer`（`:174-175`）也都是 `RelativeSizeAxes = Y`，列区占满浮层剩下的高度（`:151-164`）；
      // 行高不由任何一列的内容决定，列里内容比列矮时下面是空的（列内自己滚，`ModSelectColumn.cs:160-165`）。本站浮层按内容高收缩是 43j 的适配，这一行现在有两个成员：
      // 预设列（最小高 200u，`contain: size`，自己的内容不撑高）与网格的滚动区，行高取较高者、两列 flex stretch 同高（对应官方各列同高）。
      // 搜索收窄到 HT、DT 时网格只剩一行 42u，行被预设列撑到 200u，网格内容贴在列区顶部、下面空着——与官方「列里内容比列矮」一致，不是版面错位。
      // 新值量「列区」：预设列与网格同顶、列区下沿到面板下沿 = 边框 1px + 内边距 7u、网格内容不超出列区；预设列贴面板左内边距，列右缘到网格左缘 14u
      // （`SongSelect.svelte` `.ss-mod-body` 的 gap；网格滚动区的左内边距 14u 与 −14u 外边距相抵）；右缘不变（仍没被滚动容器的负外边距挪位）。其余断言与容差一条没改。
      const preset = await page.getByTestId('mod-preset-column').evaluate((el) => {
        const r = el.getBoundingClientRect()
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
      })
      expect(Math.abs(preset.top - f.grid.top), '预设列与网格同顶（同一个列区）').toBeLessThanOrEqual(TOL)
      expect(Math.abs(f.panel.bottom - (preset.bottom + 1 + R.gap * u)), '列区下沿到面板下沿 = 边框 1px + 内边距 7u').toBeLessThanOrEqual(TOL)
      expect(f.grid.bottom, '网格内容不超出列区').toBeLessThanOrEqual(preset.bottom + TOL)
      expect(Math.abs(preset.left - (f.panel.left + 1 + R.gap * u)), '预设列贴着面板内边距').toBeLessThanOrEqual(TOL)
      expectUnits(f.grid.left - preset.right, 14, u, '预设列右缘到网格左缘')
      expect(Math.abs(f.panel.right - (f.grid.right + 1 + R.gap * u)), '网格右缘').toBeLessThanOrEqual(TOL)
      expect(f.ranking.top, 'Ranked 盒在页脚行：上沿在浮层下沿之下（43u 原值：与面板相隔 7u）').toBeGreaterThanOrEqual(f.overlay.bottom - 0.5)
      expect(errors).toEqual([])
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// OPTIONS-KEYS（第三阶段，leader 裁定第 4 条）：数字键 1–9 触发 Options 弹层里第 N 个动作按钮（`Popover.cs:146-164`）。
// 序号（单难度集合、没有成绩时）：1 导入 · 2 导入文件夹 · 3 删除整份谱面集 · 4 开始 · 5 标记已 / 未游玩 · 6 清空成绩（43u 起总是可点）· 隐藏不列出（单难度集合不能隐藏）⇒ 没有第 7 个。
// ---------------------------------------------------------------------------------------------------------------------
test.describe('43j Options 数字键', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  const unchanged = async (page: Page, what: string): Promise<void> => {
    await page.waitForTimeout(250) // 动作若被触发，面板会在这段时间内关闭 / 弹出对话框
    await expect(page.getByTestId('options-panel'), `${what}：弹层应仍开着`).toBeVisible()
    await expect(page.getByTestId('options-played'), `${what}：「标记」状态应不变`).toHaveText('标记为已游玩')
    await expect(page.getByTestId('confirm-dialog'), `${what}：不应弹出确认框`).toHaveCount(0)
  }

  // 数字键触发的是弹层里按顺序的第 N 个动作按钮（`Popover.cs:155`）：1 导入 / 2 导入文件夹 / 3 删除 / 5 标记 / 6 清空，7 8 9 0 不触发；第 4 个是「开始」，按下会开局，本用例不按。
  // 「Ctrl+5、按键重复 5」这两条不该触发的断言本来就是被修饰键 / 重复挡掉的。
  test('OPTIONS-KEYS：1 导入 / 2 导入文件夹 / 3 删除（确认框）/ 5 标记 / 6 清空（确认框）；Ctrl+5、按键重复、小键盘、不存在的第 N 个（7 8 9 0）都不触发', async ({ page }) => {
    const errors = collectPageErrors(page)
    // 文件选择器的拦截要等 Playwright 经 CDP 异步打开；监听放在最前面（并在按键前等一下），否则紧跟 `waitForEvent` 的按键会赶在拦截生效之前、事件丢失。
    let choosers = 0
    page.on('filechooser', () => { choosers += 1 })
    await songSelectWith(page, ['osu'])
    await openSongSelectOptions(page)
    await expect(page.getByTestId('options-played')).toHaveText('标记为已游玩')
    // 隐藏不列出、清空总是可点（6 触发确认框）（43u D174）。
    await expect(page.getByTestId('options-hide'), '前提：单难度集合不能隐藏，官方不列出').toHaveCount(0)
    await expect(page.getByTestId('options-clear-scores'), '前提：清空成绩总是列出、总可点').toBeEnabled()

    // ---- 不该触发的 ----
    await page.keyboard.press('Control+5')
    await unchanged(page, 'Ctrl+5')
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit5', key: '5', repeat: true, bubbles: true, cancelable: true })))
    await unchanged(page, '按住不放的自动重复 5')
    await page.keyboard.press('Numpad5')
    await unchanged(page, '小键盘 5')
    for (const key of ['7', '8', '9', '0']) {
      await page.keyboard.press(key)
      await unchanged(page, `按 ${key}（7 8 9 没有这个序号，0 不是 1–9）`)
    }

    // ---- 该触发的 ----
    expect(choosers, '前面那些不该触发的按键都没有打开文件选择器').toBe(0)
    await page.keyboard.press('1')
    await expect.poll(() => choosers, { message: '1 触发「导入 .osz」：打开了文件选择器', timeout: 5000 }).toBe(1)
    await expect(page.getByTestId('options-panel'), '导入只开文件选择器、不关弹层').toBeVisible()

    await page.keyboard.press('2')
    await expect.poll(() => choosers, { message: '2 触发「导入文件夹」：又打开了一个文件选择器（目录选择）', timeout: 5000 }).toBe(2)
    await expect(page.getByTestId('options-panel'), '导入文件夹同样只开文件选择器、不关弹层').toBeVisible()

    await page.keyboard.press('3')
    await expect(page.getByTestId('confirm-dialog'), '3 触发「删除整份谱面集」（标题块与间隔不计数，所以删除是第 3 个）').toBeVisible()
    await expect(page.getByTestId('confirm-dialog')).toContainText('删除整份谱面集')
    await expect(page.getByTestId('options-panel')).toHaveCount(0)
    await page.getByTestId('confirm-dialog-cancel').click()
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)

    await openSongSelectOptions(page)
    await page.keyboard.press('6')
    await expect(page.getByTestId('confirm-dialog'), '6 触发「清空本地成绩」（总是列出、总可点，D174）').toBeVisible()
    await expect(page.getByTestId('confirm-dialog')).toContainText('清空本地成绩')
    await expect(page.getByTestId('options-panel')).toHaveCount(0)
    await page.getByTestId('confirm-dialog-cancel').click()
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)

    await openSongSelectOptions(page)
    await page.keyboard.press('5')
    await expect(page.getByTestId('options-panel'), '5 触发「标记为已游玩」，弹层随之关闭').toHaveCount(0)
    await openSongSelectOptions(page)
    await expect(page.getByTestId('options-played'), '5 真的把它标成了已游玩').toHaveText('标记为未游玩')
    await page.keyboard.press('5')
    await expect(page.getByTestId('options-panel')).toHaveCount(0)
    await openSongSelectOptions(page)
    await expect(page.getByTestId('options-played'), '再按一次 5 标回未游玩').toHaveText('标记为已游玩')
    expect(errors).toEqual([])
  })

  test('OPTIONS-KEYS-GATE：Options 没开时数字键不触发（没有弹层 / Mods 浮层开着）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, ['osu'])
    await page.keyboard.press('5')
    await page.waitForTimeout(250)
    // 43l（leader 裁定 2026-10-16 Q3）原值 → 新值 + 理由：原值是按完 5 直接去开 Options；新值是先断言 5 进了搜索框、再清空。
    // 理由：搜索框常驻焦点之后，Options 没开时的 5 就是文字（官方：数字键只在 Popover 里是按钮热键，其余是文本框的文字，`FooterButtonOptions.Popover.cs:146-165`），
    // 5 会留在搜索框里把列表筛空、后面的步骤找不到选中的难度，所以断言之后要清掉。「5 没有标记已游玩」这条原意不变，仍由下一行断言。
    await expect(page.getByTestId('search-input'), 'Options 没开时按 5：5 是文字，进了搜索框').toHaveValue('5')
    await page.getByTestId('search-input').fill('')
    await openSongSelectOptions(page)
    await expect(page.getByTestId('options-played'), '没有弹层时按 5 不得标记').toHaveText('标记为已游玩')
    await page.getByTestId('footer-options-close').click()
    await expect(page.getByTestId('options-panel')).toHaveCount(0)

    await openSongSelectMods(page)
    await page.keyboard.press('5')
    await page.waitForTimeout(250)
    await expect(page.getByTestId('mods-overlay'), 'Mods 浮层开着时按 5 不得关它').toBeVisible()
    expect(await summaryMods(page), 'Mods 浮层开着时按 5 不得改已选 mod').toEqual([])
    // 数字键的处理只属于 Options 弹层：Mods 浮层的搜索框里照常能输入数字（吃掉按键会让搜索框打不进 5）。
    const search = page.getByTestId('mod-panel-search')
    await search.fill('')
    await search.click()
    await page.keyboard.press('5')
    await expect(search, 'Mods 浮层的搜索框里按 5 应输入 5（Options 的数字键不得吃掉它）').toHaveValue('5')
    await search.fill('')
    await closeSongSelectMods(page)
    await openSongSelectOptions(page)
    await expect(page.getByTestId('options-played'), 'Mods 浮层开着时按 5 不得标记').toHaveText('标记为已游玩')
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// OPTIONS-DANGER（第三阶段，leader 追加）：破坏性动作的文字 / 图标颜色用红，禁用时是变暗的红
//   官方 `FooterButtonOptions.Popover.cs:65,87`：删除与 `MenuItemType.Destructive`（隐藏）的 `OptionButton.TextColour = colours.Red1`，文字与图标同色；
//   `OsuButton.cs:132-136`：禁用时整颗按钮 `FadeColour(Color4.Gray)`（× 0.5）⇒ 红字变暗红，不是变灰。
//   本仓：删除 / 隐藏 = `var(--danger)`；禁用的破坏性动作 = `--danger` × 0.5；普通动作禁用 = `--text-muted`（灰，不是红）。
// 原值 → 新值 + 理由：原值 = `--danger-subtle`（hsl(350 70% 90%)，近白），1920 档读数里与普通动作的白字几乎分不开；新值 = `--danger`。
// ---------------------------------------------------------------------------------------------------------------------
type Rgb = [number, number, number]

/** 把 getComputedStyle 的颜色串（rgb() / rgba() / color(srgb r g b)）换成 0–255 的三元组。 */
function parseColor(text: string): Rgb {
  const srgb = /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(text)
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255]
  const rgb = /^rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)/.exec(text)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  throw new Error(`读不出颜色：${text}`)
}

function buildPairOsz(): Buffer {
  const files: Record<string, Uint8Array> = {}
  for (const ruleset of ['osu', 'mania'] as const) {
    let text = readFileSync(fileURLToPath(new URL(`../${FIXTURE[ruleset]}`, import.meta.url)), 'utf8')
    text = text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
    const withMeta = text.replace(
      /\[Difficulty\]/,
      `[Metadata]\nTitleUnicode:43j pair\nTitle:43j pair\nArtistUnicode:ppy\nArtist:ppy\nCreator:43j\nVersion:${VERSION[ruleset]}\nTags:\nBeatmapID:0\nBeatmapSetID:4300003\n\n[Difficulty]`,
    )
    if (withMeta === text || !withMeta.includes('[Metadata]')) throw new Error('夹具结构变了，补不上 [Metadata]')
    files[`43j-pair-${ruleset}.osu`] = new TextEncoder().encode(withMeta)
  }
  files['audio.wav'] = Uint8Array.from(Buffer.from(synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 }).slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync(files))
}

async function optionColors(page: Page): Promise<{ danger: Rgb; byId: Record<string, { color: Rgb; icon: Rgb; disabled: boolean }> }> {
  const raw = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--danger)'
    document.body.append(probe)
    const danger = getComputedStyle(probe).color
    probe.remove()
    const byId: Record<string, { color: string; icon: string; disabled: boolean }> = {}
    for (const el of document.querySelectorAll<HTMLButtonElement>('[data-testid="options-panel"] .ss-options-action')) {
      byId[el.getAttribute('data-testid')!] = { color: getComputedStyle(el).color, icon: getComputedStyle(el.querySelector('.ss-options-icon')!).stroke, disabled: el.disabled }
    }
    return { danger, byId }
  })
  return {
    danger: parseColor(raw.danger),
    byId: Object.fromEntries(Object.entries(raw.byId).map(([id, v]) => [id, { color: parseColor(v.color), icon: parseColor(v.icon), disabled: v.disabled }])),
  }
}

const near = (a: Rgb, b: Rgb, eps = 1.5): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= eps)

test.describe('43j Options 破坏性动作的颜色', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('OPTIONS-DANGER：删除 / 可用的隐藏 = --danger（单难度集合不列隐藏）；图标同色；普通动作（含总可点的清空成绩）不是红', async ({ page }) => {
    const errors = collectPageErrors(page)
    await songSelectWith(page, ['osu'])
    await openSongSelectOptions(page)
    const single = await optionColors(page)
    const { danger } = single
    // 单难度集合：隐藏不列出、清空成绩可点（没有成绩也可点）、删除可用。
    // 43u 改（D174）：原值 = 隐藏禁用且 = --danger × 0.5、清空成绩禁用且是灰；新值 = 隐藏不列出，清空成绩是可用的普通动作。官方 `SoloSongSelect.cs:88,93-94`。
    expect(single.byId['options-hide'], '前提：单难度集合不能隐藏，不列出').toBeUndefined()
    expect(single.byId['options-clear-scores']!.disabled, '前提：清空成绩总可点').toBe(false)
    expect(single.byId['options-delete-set']!.disabled, '前提：删除可用').toBe(false)
    expect(near(single.byId['options-delete-set']!.color, danger), `删除整份谱面集的文字应 = --danger（${danger.map(Math.round)}）；读到 ${single.byId['options-delete-set']!.color.map(Math.round)}`).toBe(true)
    expect(near(single.byId['options-delete-set']!.icon, danger), '删除的图标与文字同色').toBe(true)
    // 与普通动作区分开：标记为已游玩的文字不是红。
    const played = single.byId['options-played']!.color
    expect(near(played, danger, 20), `普通动作的文字不应接近 --danger；读到 ${played.map(Math.round)}`).toBe(false)
    expect(played[0] - Math.max(played[1], played[2]), '普通动作的文字不偏红').toBeLessThan(40)
    // 清空成绩是普通动作：文字与「已游玩」同色，不是红也不是被压暗的灰。
    const clear = single.byId['options-clear-scores']!.color
    expect(near(clear, played, 2), `清空成绩与已游玩同为普通动作的文字色；读到 ${clear.map(Math.round)} 对 ${played.map(Math.round)}`).toBe(true)
    await page.getByTestId('footer-options-close').click()
    await expect(page.getByTestId('options-panel')).toHaveCount(0)

    // 两个难度的集合：隐藏可用 ⇒ 与删除同一个红。
    await page.getByTestId('osz-file-input').setInputFiles({ name: '43j-pair.osz', mimeType: 'application/octet-stream', buffer: buildPairOsz() })
    await expect.poll(() => page.getByTestId('beatmap-set').count(), { timeout: 20_000 }).toBe(2)
    // 301：mania 难度只在 mania 模式下列出，先切过去再展开 `43j pair` 选它。
    await switchMode(page, 'mania')
    await selectDifficulty(page, { set: '43j pair', version: VERSION.mania })
    await expect(page.getByTestId('footer-options')).toBeEnabled()
    await openSongSelectOptions(page)
    const pair = await optionColors(page)
    expect(pair.byId['options-hide']!.disabled, '前提：两个难度的集合可以隐藏').toBe(false)
    expect(near(pair.byId['options-hide']!.color, pair.danger), `可用的隐藏应 = --danger；读到 ${pair.byId['options-hide']!.color.map(Math.round)}`).toBe(true)
    expect(near(pair.byId['options-hide']!.icon, pair.danger), '可用的隐藏图标同色').toBe(true)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// LOGO
// ---------------------------------------------------------------------------------------------------------------------
// 05e：logo 是 `App.svelte` 里全站唯一的共享层（`[data-testid="shared-logo"]`），选歌页只留页脚占位（`song-select-logo`，空盒）。
// 淡出不再是球与环上的 CSS 过渡，而是共享层按交接时钟逐帧写在球与环各自身上（`logoLayer.ts` 的 `dimmed` 补间，200 ms OutQuint，官方 `FadeOut(200, OutQuint)`）；
// 包裹层 `.shared-logo` 的不透明度仍恒为 1。曲线用冻结的交接时钟按毫秒推进读出（期望值按 OutQuint 闭式独立重算）。
test.describe('43j logo 淡出', () => {
  test.use({ viewport: { width: 1920, height: 1080 } })

  test('LOGO：Mods 浮层打开 ⇒ 球与频谱环 200ms OutQuint 淡到 0，关闭 ⇒ 淡回；包裹层始终不透明度 1（不让加法混合丢掉）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installHandoffClock(page)
    await songSelectWith(page, ['osu'])
    await settleFooter(page)
    await waitForLogoSettled(page)

    const read = () =>
      page.evaluate(() => {
        const wrap = document.querySelector('[data-testid="shared-logo"]') as HTMLElement
        const ball = wrap.querySelector('[data-testid="menu-logo"]') as HTMLElement
        const ring = wrap.querySelector('.logo-visualiser') as HTMLElement
        const eff = (el: Element): number => {
          let a = 1
          for (let n: Element | null = el; n; n = n.parentElement) a *= Number.parseFloat(getComputedStyle(n).opacity)
          return a
        }
        return { wrapOpacity: getComputedStyle(wrap).opacity, ball: eff(ball), ring: eff(ring) }
      })

    const closed = await read()
    expect(closed.wrapOpacity, '关闭态：包裹层不透明度 1').toBe('1')
    expect(closed.ball, '关闭态：球完全不透明').toBe(1)
    expect(closed.ring, '关闭态：频谱环 = 默认 0.5').toBeCloseTo(0.5, 3)

    // 一、曲线：冻结交接时钟，点开 Mods（真实点击），按毫秒推进，读球 / 环的有效不透明度，对 OutQuint 闭式。
    await freezeHandoff(page)
    await page.getByTestId('footer-mods').click()
    await advanceHandoff(page, 0)
    let elapsed = 0
    for (const t of [20, 50, 100, 150, 200]) {
      await advanceHandoff(page, t - elapsed)
      elapsed = t
      const f = await read()
      const k = 1 - outQuint(t / 200)
      expect(f.wrapOpacity, `${t} ms：包裹层不透明度 1`).toBe('1')
      expect(Math.abs(f.ball - k), `${t} ms：球 ${f.ball.toFixed(3)} ≈ 1 - OutQuint(${t}/200) = ${k.toFixed(3)}`).toBeLessThanOrEqual(0.03)
      expect(Math.abs(f.ring - 0.5 * k), `${t} ms：环 ${f.ring.toFixed(3)} ≈ 0.5 × ${k.toFixed(3)}`).toBeLessThanOrEqual(0.03)
    }
    await advanceHandoff(page, 100)
    const gone = await read()
    expect(gone.ball, '淡完：球 0').toBeLessThanOrEqual(0.001)
    expect(gone.ring, '淡完：环 0').toBeLessThanOrEqual(0.001)
    await thawHandoff(page)

    // 二、关闭 ⇒ 淡回（球 1、环 0.5），包裹层仍是 1。
    await page.getByTestId('footer-mods-close').click()
    await expect.poll(async () => (await read()).ball, { timeout: 3000 }).toBe(1)
    const reopened = await read()
    expect(reopened.ring, '关闭后环回到 0.5').toBeCloseTo(0.5, 3)
    expect(reopened.wrapOpacity).toBe('1')

    // 三、真实时间：再点开一次，逐帧记录，球 / 环单调淡到 0，过程中包裹层始终 1，整段落在 200 ms 过渡的量级里。
    await page.evaluate(() => {
      const state = { t0: null as number | null, frames: [] as { t: number; ball: number; ring: number; wrap: string }[], stop: false }
      ;(window as unknown as { __j43l: typeof state }).__j43l = state
      document.addEventListener('click', (event) => { if (state.t0 === null) state.t0 = event.timeStamp }, true)
      const wrap = document.querySelector('[data-testid="shared-logo"]') as HTMLElement
      const ball = wrap.querySelector('[data-testid="menu-logo"]') as HTMLElement
      const ring = wrap.querySelector('.logo-visualiser') as HTMLElement
      const eff = (el: Element): number => { let a = 1; for (let n: Element | null = el; n; n = n.parentElement) a *= Number.parseFloat(getComputedStyle(n).opacity); return a }
      const tick = (ts: number): void => {
        if (state.stop) return
        state.frames.push({ t: ts, ball: eff(ball), ring: eff(ring), wrap: getComputedStyle(wrap).opacity })
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await page.getByTestId('footer-mods').click()
    await page.waitForTimeout(700)
    const opening = await page.evaluate(() => {
      const s = (window as unknown as { __j43l: { t0: number; frames: { t: number; ball: number; ring: number; wrap: string }[]; stop: boolean } }).__j43l
      s.stop = true
      return s.frames.map((f) => ({ ...f, t: f.t - s.t0 })).filter((f) => f.t >= 0)
    })
    expect(opening.length, '应采到若干帧').toBeGreaterThan(5)
    expect(opening.every((f) => f.wrap === '1'), '过渡全程包裹层不透明度必须是 1（< 1 会把环关进隔离组、丢掉对页面的加法）').toBe(true)
    expect(opening.some((f) => f.ball > 0.02 && f.ball < 0.98), '应能采到球的过渡中间值（否则是瞬变，不是 200ms 过渡）').toBe(true)
    expect(opening.some((f) => f.ring > 0.01 && f.ring < 0.49), '应能采到环的过渡中间值').toBe(true)
    for (let i = 1; i < opening.length; i++) expect(opening[i]!.ball, `球的不透明度单调不增（第 ${i} 帧）`).toBeLessThanOrEqual(opening[i - 1]!.ball + 1e-6)
    const zeroAt = opening.find((f) => f.ball <= 0.001)
    expect(zeroAt, '球最终淡到 0').toBeTruthy()
    expect(zeroAt!.t, `球淡到 0 用了 ${zeroAt!.t.toFixed(0)}ms：应与 200ms 过渡同量级（不是瞬变，也不是很慢）`).toBeGreaterThan(100)
    expect(zeroAt!.t).toBeLessThan(450)
    expect(opening.at(-1)!.ring, '环最终也是 0').toBeLessThanOrEqual(0.001)
    expect(errors).toEqual([])
  })
})

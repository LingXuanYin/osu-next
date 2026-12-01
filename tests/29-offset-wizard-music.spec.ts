// 29：偏移向导打开时，正在响的音乐必须让位、关闭时恢复；向导里的点击与敲击不能把它重新叫起来。
//
// 读的是真实的音频状态：点唱机的 `<audio>` 元素（`tests/helpers/jukeboxLoadWindow.ts` 的探针，页面里包 `window.Audio` 与 `HTMLMediaElement.prototype.play`）的 `paused` 与 `play()` 次数，
// 不读 DOM 文字、不读点唱机的内部状态。入口：主菜单上的设置、选歌页上的设置、游玩暂停中的设置。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { clickStart, importSets, openJukeboxPopover, closeJukeboxPopover, rowOf, type TestSet } from './helpers/jukeboxFlow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { installJukeboxAudioProbe, readJukeboxAudioProbe, type JukeboxAudioElementSeen } from './helpers/jukeboxLoadWindow'

test.setTimeout(120_000)

const SET_A: TestSet = { setId: 290001, title: '29 甲', audioSeconds: 60, lastObjectMs: 30_000 }

/** 点唱机此刻唯一的那个元素（持有 blob、没被释放）。 */
async function jukeboxElement(page: Page): Promise<JukeboxAudioElementSeen> {
  const live = (await readJukeboxAudioProbe(page)).filter((e) => e.src !== null)
  expect(live, '点唱机应当只有一个活着的元素').toHaveLength(1)
  return live[0]!
}

/** 起点：选歌页上导入一份谱面、选中它，点唱机开始出声。 */
async function songSelectWithMusic(page: Page): Promise<void> {
  await page.addInitScript(installJukeboxAudioProbe)
  await gotoSongSelect(page)
  const rows = await importSets(page, [SET_A])
  await rowOf(rows, SET_A).click()
  await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '前置：点唱机在响' }).toBe(false)
}

async function openWizardFromToolbar(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-audio-offset-wizard').click()
  await expect(page.getByTestId('offset-wizard')).toBeVisible()
}

/** 向导里点「开始」并敲几下：真实的指针与键盘事件，都会落到 window 级监听上。 */
async function pokeWizard(page: Page): Promise<void> {
  await page.getByTestId('offset-wizard-start').click()
  await expect(page.getByTestId('offset-wizard')).toHaveAttribute('data-phase', 'running', { timeout: 10_000 })
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('z')
    await page.waitForTimeout(150)
  }
  await page.waitForTimeout(800)
}

/** 元素停着。 */
async function expectSilent(page: Page, label: string): Promise<JukeboxAudioElementSeen> {
  const el = await jukeboxElement(page)
  expect(el.paused, `${label}：点唱机的元素应当停着`).toBe(true)
  return el
}

async function closeWizard(page: Page): Promise<void> {
  await page.getByTestId('offset-wizard-cancel').click()
  await expect(page.getByTestId('offset-wizard')).toBeHidden()
}

test('29 主菜单上的设置 → 偏移向导：音乐让位，点「开始」与敲击都不会把它叫回来，关闭后恢复', async ({ page }) => {
  await songSelectWithMusic(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '前置：主菜单上点唱机在响' }).toBe(false)
  await revealToolbar(page)

  await openWizardFromToolbar(page)
  await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '向导打开后音乐停下' }).toBe(true)
  const afterOpen = await jukeboxElement(page)

  await pokeWizard(page)
  const afterPoke = await expectSilent(page, '点「开始」并敲击之后')
  expect(afterPoke.playCalls, '向导开着时点唱机没有再 play()').toBe(afterOpen.playCalls)

  await closeWizard(page)
  await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '向导关闭后音乐恢复' }).toBe(false)
})

test('29 选歌页上的设置 → 偏移向导：音乐让位，点「开始」与敲击之后仍然是停的，关闭后恢复', async ({ page }) => {
  await songSelectWithMusic(page)
  await openWizardFromToolbar(page)
  await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '向导打开后音乐停下' }).toBe(true)
  const afterOpen = await jukeboxElement(page)

  await pokeWizard(page)
  const afterPoke = await expectSilent(page, '点「开始」并敲击之后')
  expect(afterPoke.playCalls).toBe(afterOpen.playCalls)

  await closeWizard(page)
  await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '向导关闭后音乐恢复' }).toBe(false)
})

test('29 游玩暂停中的设置 → 偏移向导：点唱机一直是停的，向导关闭后也不会冒出声音', async ({ page }) => {
  await songSelectWithMusic(page)
  const rows = page.getByTestId('beatmap-set')
  await clickStart(page, rows, SET_A)
  await waitForGameplayPlaying(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await expectSilent(page, '游玩暂停中')
  await revealToolbar(page)

  await openWizardFromToolbar(page)
  await pokeWizard(page)
  await expectSilent(page, '向导里点「开始」并敲击之后')

  await closeWizard(page)
  await page.waitForTimeout(1000)
  await expectSilent(page, '向导关闭之后（游玩还停着，点唱机本来就不该响）')
})

test('29 用户先把音乐暂停了：开向导、点「开始」、关向导，都不会让它自己响起来', async ({ page }) => {
  await songSelectWithMusic(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect.poll(async () => (await jukeboxElement(page)).paused).toBe(false)

  const popover = await openJukeboxPopover(page)
  await popover.getByTestId('jukebox-play-pause').click()
  await expect.poll(async () => (await jukeboxElement(page)).paused, { message: '前置：用户已把音乐暂停' }).toBe(true)
  await closeJukeboxPopover(page)
  await revealToolbar(page)

  await openWizardFromToolbar(page)
  await pokeWizard(page)
  await expectSilent(page, '向导里点「开始」并敲击之后')
  await closeWizard(page)
  await page.waitForTimeout(1200)
  await expectSilent(page, '向导关闭之后：本来就没在响，不能被向导带起来')
})

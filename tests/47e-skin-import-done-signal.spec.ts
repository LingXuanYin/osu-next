// 47e：经设置页导入皮肤的共用 helper（`tests/helpers/skinImport.ts`）要等到「导入真的完成」才返回，失败要立即报错。
//
// 做法：用 init script 把皮肤导入拖住（判重要算 SHA-256，`src/storage/sha256.ts` 走 `crypto.subtle.digest`；门关着时它不返回，导入流程停在写库之前），
// 门是测试手里的开关，不靠固定延迟。门关着时：
//   - 旧写法等的 `settings-skin-import-label` 早已可见（39l 起它是「当前皮肤」下拉的常驻标签），「等它」判别不了导入有没有完成；
//   - 导入没有完成：下拉仍是内置皮肤、页面上没有成功通知。helper 在这时不能返回；放行之后才返回。导入只进库、点完成通知才切：
//     `importSkinFileInSettings` 返回时皮肤已选中（它点了卡）；`importSkinFileInSettingsNoSwitch` 返回时成功通知在、仍是内置皮肤（不点卡）。
// 把 helper 改回旧写法（`setInputFiles` 后等常驻标签可见）重跑，第一条在「helper 不得在导入完成前返回」处红；见报告里的先红记录。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuBackgroundOsk } from './helpers/menu05b'
import { importSkinFileInSettings, importSkinFileInSettingsNoSwitch, waitSkinSelectionPersisted } from './helpers/skinImport'
import { BUILTIN_SKIN_ID } from '../src/skin/skinLibrary.ts'

interface DigestGate {
  closed: boolean
  waiters: (() => void)[]
}
type GateWindow = Window & { __owDigestGate?: DigestGate }

/** 装一道门：`closed` 为真时，`crypto.subtle.digest` 一律挂起，直到放行。必须在第一次导航之前装（`addInitScript`）。 */
async function installDigestGate(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as GateWindow
    const gate: DigestGate = { closed: false, waiters: [] }
    w.__owDigestGate = gate
    const original = crypto.subtle.digest.bind(crypto.subtle)
    crypto.subtle.digest = ((...args: Parameters<SubtleCrypto['digest']>) => {
      if (!gate.closed) return original(...args)
      return new Promise<void>((resolve) => gate.waiters.push(resolve)).then(() => original(...args))
    }) as SubtleCrypto['digest']
  })
}

async function closeGate(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as GateWindow).__owDigestGate!.closed = true
  })
}

async function openGate(page: Page): Promise<void> {
  await page.evaluate(() => {
    const gate = (window as GateWindow).__owDigestGate!
    gate.closed = false
    for (const release of gate.waiters.splice(0)) release()
  })
}

const infoCards = (page: Page) => page.locator('[data-testid="notification-item"][data-kind="info"]')

test('导入被拖住时，helper 等到导入完成才返回；放行后返回时皮肤已选中（点了完成卡）、选中已写回设置', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installDigestGate(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const select = page.getByTestId('settings-skin-select')
  await expect(select).toHaveAttribute('data-value', BUILTIN_SKIN_ID)

  await closeGate(page)
  const outcome: { done: boolean; id?: string; error?: unknown } = { done: false }
  const pending = importSkinFileInSettings(page, buildMenuBackgroundOsk(), 'fixture-47e.osk').then(
    (id) => {
      outcome.done = true
      outcome.id = id
    },
    (error: unknown) => {
      outcome.done = true
      outcome.error = error
    },
  )

  // 给一个「只等常驻标签」的旧写法足够的时间：它此刻早就该返回了。
  await page.waitForTimeout(1500)
  // 前提：门确实把导入拖住了（旧信号，常驻标签，此刻早已可见，而导入没有完成：判别不了，所以不能用它）。
  await expect(select, '前提：导入被拖住，选中的仍是内置皮肤').toHaveAttribute('data-value', BUILTIN_SKIN_ID)
  await expect(infoCards(page), '前提：导入被拖住，没有成功通知').toHaveCount(0)
  expect(outcome.done, 'helper 不得在导入完成前返回（旧写法在这里就已返回）').toBe(false)

  await openGate(page)
  await pending
  expect(outcome.error, '放行后导入应成功').toBeUndefined()
  expect(outcome.id, '返回的是导入的那一套，不是内置皮肤').toBeTruthy()
  expect(outcome.id).not.toBe(BUILTIN_SKIN_ID)
  await expect(select).toHaveAttribute('data-value', outcome.id!)

  // 刷新类用例在 helper 之后再等的这一步：选中写回设置。
  await page.getByTestId('settings-close').click()
  expect(await waitSkinSelectionPersisted(page)).toBe(outcome.id)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('NoSwitch 形式：放行后返回时成功通知已出、选中仍是内置皮肤（不点卡就不切换）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installDigestGate(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const select = page.getByTestId('settings-skin-select')

  await closeGate(page)
  const outcome: { done: boolean } = { done: false }
  const pending = importSkinFileInSettingsNoSwitch(page, buildMenuBackgroundOsk(), 'fixture-47e-ns.osk').then(() => {
    outcome.done = true
  })
  pending.catch(() => {})
  await page.waitForTimeout(1500)
  expect(outcome.done, '导入被拖住时 helper 不得返回').toBe(false)
  await expect(infoCards(page), '前提：导入被拖住，没有成功通知').toHaveCount(0)

  await openGate(page)
  await pending
  await expect(infoCards(page), '返回时成功通知已经出现').toHaveCount(1)
  await expect(select, '导入只进库：当前皮肤不变（官方：点完成通知才切）').toHaveAttribute('data-value', BUILTIN_SKIN_ID)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('连续导入两套皮肤：第二次等的是第二次自己的成功通知，不被第一次留在托盘里的成功卡提前满足', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installDigestGate(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  // 第一次导入不点成功卡：它（12 s 才自动消失）留在托盘里。
  await importSkinFileInSettingsNoSwitch(page, buildMenuBackgroundOsk([220, 40, 120]), 'fixture-47e-a.osk')
  await expect(infoCards(page)).toHaveCount(1)
  await closeGate(page)
  const outcome: { done: boolean; id?: string } = { done: false }
  const pending = importSkinFileInSettings(page, buildMenuBackgroundOsk([20, 200, 120]), 'fixture-47e-b.osk').then((id) => {
    outcome.done = true
    outcome.id = id
  })
  pending.catch(() => {})
  await page.waitForTimeout(1500)
  expect(outcome.done, '第二次导入被拖住时 helper 不得返回（托盘里还留着第一次的成功卡）').toBe(false)
  await expect(page.getByTestId('settings-skin-select'), '前提：第二次导入还没完成，选中的仍是内置皮肤（第一次没点卡）').toHaveAttribute('data-value', BUILTIN_SKIN_ID)

  await openGate(page)
  await pending
  expect(outcome.id, '第二次导入完成后点了它自己的卡，选中的是新的一套').not.toBe(BUILTIN_SKIN_ID)
  await expect(infoCards(page), '第一次留下的卡还在，第二次的卡点掉了').toHaveCount(1)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('导入失败（不是皮肤压缩包）：helper 立即带着产品的错误通知报错，不等到超时', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  const started = Date.now()
  const failure = await importSkinFileInSettings(page, Buffer.from('this is not a zip archive'), 'broken-47e.osk').then(
    () => null,
    (error: unknown) => error as Error,
  )
  const elapsed = Date.now() - started
  expect(failure, '坏文件必须让 helper 抛出').not.toBeNull()
  expect(failure!.message, '消息要点明是导入失败、并带上产品错误通知的文字').toMatch(/导入皮肤「broken-47e\.osk」失败，产品弹出的错误通知：\S+/)
  expect(elapsed, `失败要立即报出，不等 20 s 的超时（实际 ${elapsed} ms）`).toBeLessThan(5000)
  await expect(page.getByTestId('settings-skin-select'), '失败的导入不改选中').toHaveAttribute('data-value', BUILTIN_SKIN_ID)
  // 页面错误里不应有未处理的异常；失败走的是产品自己的错误通知，不是崩溃。
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

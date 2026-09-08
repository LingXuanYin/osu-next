import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'

// 冒烟：空壳能被构建、被服务、被打开，且**没有任何东西被静默忽略**。
//
// 「凡是打开页面的 spec 都必须收集 console error / pageerror 并断言为空」是 spec 的硬要求
// （.scratch/rebuild/spec.md · Testing Decisions）。归档做得不彻底——22 个会打开页面的 spec 里
// 只有 16 个装了收集器，那个缺口不再重演。收集器本身是共享 helper（tests/helpers/pageErrors.ts，
// 02 号票），全部会打开页面的 spec 都从那里 import，不再各自就地写一份。

test('the shell builds, serves, and opens clean', async ({ page }) => {
  const errors = collectPageErrors(page)

  await page.goto('/')

  const shell = page.getByTestId('shell')
  await expect(shell).toBeVisible()
  await expect(shell.getByRole('heading', { level: 1 })).toHaveText('osu!web')

  expect(errors, 'nothing may be silently ignored').toEqual([])
})

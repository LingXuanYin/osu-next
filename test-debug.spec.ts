import { test, expect } from '@playwright/test'
test('can click gameplay button', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '设置' }).click()
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  const gameplay = page.getByRole('button', { name: '游玩', exact: true })
  await expect(gameplay).toBeVisible({ timeout: 10000 })
  await gameplay.click()
  await page.screenshot({ path: 'gameplay-debug.png' })
  const switches = await page.getByRole('switch').all()
  console.log('Found switches:', switches.length)
  for (const sw of switches) {
    const label = await sw.getAttribute('aria-label')
    console.log('Switch:', label)
  }
})

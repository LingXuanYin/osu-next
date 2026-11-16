import { expect, test } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(120_000)

const probe = `
  window.__ddlog = []
  const t0 = performance.now()
  const trig = () => document.querySelector('[data-testid="settings-hud-visibility-mode"]')
  const tick = () => {
    const el = trig()
    const menu = document.querySelector('[data-testid="settings-hud-visibility-mode-menu"]')
    const drawer = document.querySelector('[data-shown]')
    if (el) {
      const r = el.getBoundingClientRect()
      const m = menu ? menu.getBoundingClientRect() : null
      window.__ddlog.push(Math.round(performance.now() - t0) + 'ms trig=' + r.left.toFixed(0) + ',' + r.top.toFixed(0) + '-' + r.bottom.toFixed(0) + ' menu=' + (m ? m.left.toFixed(0) + ',' + m.top.toFixed(0) + '-' + m.bottom.toFixed(0) + ' below=' + menu.classList.contains('is-below') + ' sty=' + menu.style.cssText.slice(0, 80) : '-') + ' tf=' + (drawer ? getComputedStyle(drawer).transform : '') + ' exp=' + el.getAttribute('aria-expanded') + ' hit=' + (() => { const h = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2); return h ? h.tagName + '.' + String(h.className).slice(0, 40) + '#' + (h.getAttribute('data-testid') || '') : 'null' })())
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
`

test('diag-162', async ({ page }) => {
  await gotoSongSelect(page)
  await page.evaluate(probe)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const trigger = page.getByTestId('settings-hud-visibility-mode')
  await trigger.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await expect(trigger).toBeVisible()
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await page.waitForTimeout(1200)
  const log = await page.evaluate(() => (window as unknown as { __ddlog: string[] }).__ddlog)
  const compact: string[] = []
  for (const l of log) if (compact.length === 0 || compact[compact.length - 1]!.replace(/^\d+ms /, '') !== l.replace(/^\d+ms /, '')) compact.push(l)
  console.log('DIAG162\n' + compact.join('\n'))
})

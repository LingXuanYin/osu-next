import { test } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(120_000)

test('diag', async ({ page }) => {
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await page.getByTestId('settings-screen').waitFor({ state: 'visible' })
  const log = await page.evaluate(async () => {
    const raf = (): Promise<number> => new Promise((r) => requestAnimationFrame((t) => r(t)))
    const out: string[] = []
    const trigger = document.querySelector<HTMLElement>('[data-testid="settings-hud-visibility-mode"]')!
    const drawer = document.querySelector<HTMLElement>('[data-testid="settings-screen"]')!
    trigger.scrollIntoView({ block: 'start' })
    const t0 = await raf()
    for (let i = 0; i < 120; i++) {
      const t = await raf()
      const r = trigger.getBoundingClientRect()
      let sc: HTMLElement | null = trigger.parentElement
      while (sc && getComputedStyle(sc).overflowY !== 'auto' && getComputedStyle(sc).overflowY !== 'scroll') sc = sc.parentElement
      const d = drawer.closest<HTMLElement>('[data-shown]')
      out.push(
        `${Math.round(t - t0)}ms left=${r.left.toFixed(1)} top=${r.top.toFixed(1)} scrollTop=${sc?.scrollTop.toFixed(1)} sh=${sc?.scrollHeight} drawerTf=${d ? getComputedStyle(d).transform : 'n/a'} shown=${d?.dataset.shown}`,
      )
    }
    return out
  })
  console.log('DIAG\n' + log.join('\n'))
})

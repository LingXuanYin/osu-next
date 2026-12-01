// 44：`seededTest` 的闸本身——种子在就放行；种子丢了就补写、告警，补写后读得到才放行。
// 用不着起应用：探针页的请求被拦成空白页，只读这个 origin 下的 IndexedDB。
import { expect } from '@playwright/test'
import { SETTINGS_SCHEMA } from '../../src/settings/schema.ts'
import { FIRST_VISIT_STORAGE, firstRunDismissedStorage, readStoredSetting } from './firstRunStorage41'
import { assertSeedReadable, expectedSettingSeeds, test } from './seededTest'

const ORIGIN = 'http://localhost:4173'
const SEEDED = firstRunDismissedStorage(ORIGIN, {}, { precompiled: false })

test('种子清单：只认设置库里的记录；新访客的空存储没有要查的东西', () => {
  expect(expectedSettingSeeds(SEEDED)).toEqual([{ origin: ORIGIN, key: SETTINGS_SCHEMA.showFirstRunSetup.key, value: false }])
  expect(expectedSettingSeeds(FIRST_VISIT_STORAGE)).toEqual([])
  expect(expectedSettingSeeds(undefined)).toEqual([])
  expect(expectedSettingSeeds('some/path.json')).toEqual([])
})

test.describe('配置里预置了种子的上下文', () => {
  test.use({ storageState: SEEDED })
  test('page 夹具放行时，设置库里已经读得到 showFirstRunSetup = false', async ({ page }) => {
    await page.route('**/*', (route) => route.fulfill({ body: '<html></html>', contentType: 'text/html' }))
    await page.goto(ORIGIN + '/')
    const stored = await page.evaluate(
      (key) =>
        new Promise((resolve) => {
          const open = indexedDB.open('settings')
          open.onsuccess = () => {
            const get = open.result.transaction('kv', 'readonly').objectStore('kv').get(key)
            get.onsuccess = () => resolve(get.result)
          }
        }),
      SETTINGS_SCHEMA.showFirstRunSetup.key,
    )
    expect(stored).toBe(false)
  })
})

test.describe('新访客的上下文', () => {
  test.use({ storageState: FIRST_VISIT_STORAGE })
  test('不播种也不查：闸直接放行', async ({ page }) => {
    await assertSeedReadable(page.context(), FIRST_VISIT_STORAGE, 200)
    expect(page.context().pages()).toHaveLength(1)
  })
})

test.describe('种子丢了的上下文', () => {
  test.use({ storageState: FIRST_VISIT_STORAGE })
  test('期望里有种子、库里却是空的：补写并告警，之后读得到 showFirstRunSetup = false', async ({ page }) => {
    const warnings: string[] = []
    const orig = console.warn
    console.warn = (...args: unknown[]) => void warnings.push(args.join(' '))
    try {
      await assertSeedReadable(page.context(), SEEDED, 300)
    } finally {
      console.warn = orig
    }
    expect(warnings.join('\n')).toMatch(/种子丢了.*已补写.*showFirstRunSetup.*应为 false.*读到 空/s)
    expect(page.context().pages()).toHaveLength(1) // 探针页已收掉
    await page.route('**/*', (route) => route.fulfill({ body: '<html></html>', contentType: 'text/html' }))
    await page.goto(ORIGIN + '/')
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.showFirstRunSetup.key)).toBe(false)
  })
})

// Run a test body in a disk-backed (non-incognito) Chromium profile.
//
// Playwright's default `page` fixture lives in an incognito (off-the-record) context. There,
// IndexedDB is in memory and values over 64 KiB are held as in-memory blobs. A real player's
// profile is disk-backed: IndexedDB values go to files. Use this helper when a test's claim
// depends on the disk-backed storage path (10b storage-failure, 41 first-run).
//
// Launch options mirror the project's `use` exactly: channel, headless, launchOptions args/env/
// ignoreDefaultArgs, and baseURL. Under `OW_E2E_GPU=1` that means the real-GPU arguments from
// playwright.isolated.config.ts. The profile directory is created fresh under `os.tmpdir()`
// (<remote-runner> points TMPDIR at the slot's own tmp/) and deleted together with the context, so no
// cache survives between runs.

import { chromium } from '@playwright/test'
import type { BrowserContext, LaunchOptions, Page, TestInfo } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { firstRunDismissedStorage } from './firstRunStorage41'

/** 启动前改写 profile（在 launchPersistentContext 之前，目录已建好、还没有内容）。 */
export interface PersistentPageOptions {
  prepareProfile?: (profileDir: string) => void
  /**
   * 41：缺省 true——启动后往上下文里写入「已走完首次运行向导」的存储（`firstRunDismissedStorage`），与默认上下文的 `use.storageState` 同一份内容。
   * 持久化上下文不继承 `use.storageState`（它是 `launchPersistentContext`，不是 `browser.newContext`），不写入向导会在主菜单上弹出并挡住点击。
   * 站点存储被拒的 profile（`siteStorageDenied`）里写不进 IndexedDB，传 false。
   */
  seedFirstRunDismissed?: boolean
}

/**
 * 站点存储被拒（10b 修复轮 2d，与 probe-storage-block 同一造法）：profile 的 Preferences 里把本站 cookies 设成 block（2），
 * 站点数据（含 IndexedDB）随之被禁。`origin` 是页面的 origin（如 `http://localhost:42570`），设置按它的 origin 匹配。
 */
export function siteStorageDenied(origin: string): (profileDir: string) => void {
  return (profileDir) => {
    fs.mkdirSync(path.join(profileDir, 'Default'), { recursive: true })
    const prefs = { profile: { content_settings: { exceptions: { cookies: { [`${origin},*`]: { setting: 2 } } } } } }
    fs.writeFileSync(path.join(profileDir, 'Default', 'Preferences'), JSON.stringify(prefs))
  }
}

/** Run `body` with the first page of a fresh disk-backed persistent context (see the header). */
export async function withPersistentPage<T>(
  testInfo: TestInfo,
  body: (page: Page) => Promise<T>,
  options: PersistentPageOptions = {},
): Promise<T> {
  const use = testInfo.project.use as {
    baseURL?: string
    channel?: string
    headless?: boolean
    launchOptions?: LaunchOptions
  }
  const lo: LaunchOptions = use.launchOptions ?? {}
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playwright_chromiumdev_profile-persistent-'))
  options.prepareProfile?.(dir)
  let context: BrowserContext | undefined

  try {
    context = await chromium.launchPersistentContext(dir, {
      channel: use.channel,
      headless: use.headless ?? true,
      args: lo.args,
      env: lo.env,
      ignoreDefaultArgs: lo.ignoreDefaultArgs,
      baseURL: use.baseURL,
    })
    if ((options.seedFirstRunDismissed ?? true) && use.baseURL) {
      await context.setStorageState(firstRunDismissedStorage(new URL(use.baseURL).origin))
    }
    const page = context.pages()[0] ?? (await context.newPage())
    return await body(page)
  } finally {
    await context?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}


import { chromium } from '@playwright/test'
import type { BrowserContext, LaunchOptions, Page, TestInfo } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 启动前改写 profile（在 launchPersistentContext 之前，目录已建好、还没有内容）。 */
export interface PersistentPageOptions {
  prepareProfile?: (profileDir: string) => void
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
    const page = context.pages()[0] ?? (await context.newPage())
    return await body(page)
  } finally {
    await context?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

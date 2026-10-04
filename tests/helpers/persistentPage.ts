
import { chromium } from '@playwright/test'
import type { BrowserContext, LaunchOptions, Page, TestInfo } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Run `body` with the first page of a fresh disk-backed persistent context (see the header). */
export async function withPersistentPage<T>(testInfo: TestInfo, body: (page: Page) => Promise<T>): Promise<T> {
  const use = testInfo.project.use as {
    baseURL?: string
    channel?: string
    headless?: boolean
    launchOptions?: LaunchOptions
  }
  const lo: LaunchOptions = use.launchOptions ?? {}
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playwright_chromiumdev_profile-persistent-'))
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

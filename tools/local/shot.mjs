#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  REPO_ROOT,
  acquireBrowserLock,
  assertPortFree,
  build,
  die,
  killTree,
  requireBuilt,
  requirePort,
  requireSlot,
  slotTempEnv,
  startPreview,
  takeFrom,
  waitForHttp,
} from './lib.mjs'

const [slotArg, portArg, scriptArg, ...argv] = process.argv.slice(2)
const { fromDir, rest } = takeFrom(argv)
const slot = requireSlot(slotArg)
const port = requirePort(portArg)
if (!scriptArg || !existsSync(scriptArg)) die('用法：node tools/local/shot.mjs <槽位> <端口> <截图脚本.tmp.mjs> [--gpu] [--no-build]')
const script = resolve(scriptArg)
const gpu = rest.includes('--gpu') || process.env.OW_E2E_GPU === '1'
const noBuild = rest.includes('--no-build')

const outDir = noBuild ? requireBuilt(slot, fromDir) : build(slot, fromDir)
acquireBrowserLock(slot)
// 端口在拿到锁之后才查，理由同 e2e.mjs。
await assertPortFree(port)

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
const shotDir = join(REPO_ROOT, '.tmp', `${slot}-shots`, stamp)
mkdirSync(shotDir, { recursive: true })

const preview = startPreview(slot, outDir, port)
const stop = () => killTree(preview)
process.on('SIGINT', () => {
  stop()
  process.exit(130)
})

let status = 1
try {
  const baseUrl = `http://127.0.0.1:${port}`
  await waitForHttp(baseUrl)
  console.log(`[local ${slot}] 截图脚本 ${scriptArg} → ${shotDir}`)
  status = await new Promise((resolveStatus) => {
    const child = spawn(process.execPath, [script], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: { ...process.env, OW_BASE_URL: baseUrl, OW_SHOT_DIR: shotDir, ...(gpu ? { OW_E2E_GPU: '1' } : {}), ...slotTempEnv(slot) },
    })
    child.on('exit', (code) => resolveStatus(code ?? 1))
  })
} catch (err) {
  console.error(`[local ${slot}] ${err.message}`)
} finally {
  stop()
}
console.log(`[local ${slot}] 截图脚本退出码 ${status}；PNG 在 ${shotDir}`)
process.exit(status)

#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { PLAYWRIGHT_CLI, REPO_ROOT, acquireBrowserLock, assertPortFree, build, requireBuilt, requirePort, requireSlot, slotTempEnv, takeFrom } from './lib.mjs'

const [slotArg, portArg, ...argv] = process.argv.slice(2)
const { fromDir, rest } = takeFrom(argv)
const slot = requireSlot(slotArg)
const port = requirePort(portArg)
const gpu = rest.includes('--gpu') || process.env.OW_E2E_GPU === '1'
const noBuild = rest.includes('--no-build')
const pwArgs = rest.filter((a) => a !== '--gpu' && a !== '--no-build')

// 会话条件写进日志头（02g 裁定第 3 条）：本机 rAF 约 32 fps 是远程桌面会话（RDP）的属性，门禁结果要能对上会话类型。
console.log(`SESSIONNAME=${process.env.SESSIONNAME ?? 'unset'}`)

await assertPortFree(port)
const outDir = noBuild ? requireBuilt(slot, fromDir) : build(slot, fromDir)
const resultsDir = join('.tmp', `${slot}-results`)
acquireBrowserLock(slot)

console.log(`[local ${slot}] playwright（isolated，:${port}${gpu ? '，GPU' : ''}，失败现场 → ${resultsDir}）${pwArgs.join(' ')}`)
const r = spawnSync(process.execPath, [PLAYWRIGHT_CLI, 'test', '-c', 'playwright.isolated.config.ts', ...pwArgs], {
  cwd: REPO_ROOT,
  stdio: 'inherit',
  env: {
    ...process.env,
    OW_E2E_PORT: String(port),
    OW_E2E_DIST: outDir,
    OW_E2E_RESULTS: resultsDir,
    ...(gpu ? { OW_E2E_GPU: '1' } : {}),
    ...slotTempEnv(slot),
  },
})
process.exit(r.status ?? 1)

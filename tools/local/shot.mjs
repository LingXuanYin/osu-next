#!/usr/bin/env node
// 本机视觉验证循环的截图入口：
//
//   node tools/local/shot.mjs <槽位> <端口> <截图脚本.tmp.mjs> [--gpu] [--no-build] [--from <副本目录>]
//
// 构建进 .tmp/<槽位>-dist → 在自己的端口起 vite preview（记下 PID）→ 跑你的截图脚本 →
// 按 PID 结束 preview。每次运行的 PNG 落在新的 .tmp/<槽位>-shots/<时间戳>/，旧的不删。
//
// 截图脚本的契约（与云端版相同，脚本可以原样复用）：
//   - 基址读 process.env.OW_BASE_URL
//   - PNG 全部写进 process.env.OW_SHOT_DIR（已建好、为空）
//   - `import { chromium } from 'playwright'`
//   - 要真 GPU 时，OW_E2E_GPU 为 '1'：从 tools/local/chromium-gpu-args.mjs 取启动参数；Windows 上的独显 LUID 由本脚本拿锁后探测一次，经 OW_GPU_ADAPTER_LUID 交给它（同 e2e.mjs，210）
//   - 失败时非零退出
// 截完要用读图模型亲眼看 PNG（CLAUDE.md「视觉验证循环」）。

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
import { HANDOFF_ENV, adapterLine, discreteAdapterSync } from './gpu-adapter.mjs'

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

// 独显 LUID 与 e2e.mjs 一样：拿到锁之后在这里探测一次，经 HANDOFF_ENV 交给截图脚本。它的 chromium-gpu-args.mjs 直接用这个结果，
// 不再在子进程里探测（以前探测发生在截图脚本进程里，结果与运行开头的说明行都不在本进程；现在与 e2e.mjs 一致）。
const gpuEnv = {}
if (gpu && process.platform === 'win32') {
  const { luid, source } = discreteAdapterSync()
  gpuEnv[HANDOFF_ENV] = luid
  console.log(adapterLine(luid, source))
}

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
      env: { ...process.env, OW_BASE_URL: baseUrl, OW_SHOT_DIR: shotDir, ...(gpu ? { OW_E2E_GPU: '1' } : {}), ...gpuEnv, ...slotTempEnv(slot) },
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

#!/usr/bin/env node
// 80 号票：Pages 构建的验收入口，截图脚本契约与 `shot.mjs` 相同，区别只在被测的东西：
//
//   node tools/local/pages-shot.mjs <槽位> <端口> <验收脚本.mjs> [--gpu] [--no-build]
//
// `npm run build:pages` → 产物 `dist-pages/` → 在本进程里起 `pages-serve.mjs` 的静态服务器（子路径 `/<old-pages-base>/`、无 COOP / COEP、缺文件真 404）
// → 拿浏览器锁（`tools/local/README.md`「浏览器锁」）→ 跑你的脚本 → 关服务器。
// 脚本读 `OW_BASE_URL`（= `http://127.0.0.1:<端口>/<old-pages-base>/`，带末尾斜杠）、把 PNG 写进 `OW_SHOT_DIR`、`OW_E2E_GPU=1` 时取真 GPU 参数、失败非零退出。
// 构建不占锁；锁被占时退出码 75，45 秒后重跑并加 `--no-build`。

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { REPO_ROOT, VITE_CLI, acquireBrowserLock, assertPortFree, die, requirePort, requireSlot, slotTempEnv } from './lib.mjs'
import { startPagesServer } from './pages-serve.mjs'

const [slotArg, portArg, scriptArg, ...rest] = process.argv.slice(2)
const slot = requireSlot(slotArg)
const port = requirePort(portArg)
if (!scriptArg || !existsSync(scriptArg)) die('用法：node tools/local/pages-shot.mjs <槽位> <端口> <验收脚本.mjs> [--gpu] [--no-build]')
const script = resolve(scriptArg)
const gpu = rest.includes('--gpu') || process.env.OW_E2E_GPU === '1'

if (!rest.includes('--no-build')) {
  console.log(`[pages ${slot}] vite build --mode pages → dist-pages`)
  const r = spawnSync(process.execPath, [VITE_CLI, 'build', '--mode', 'pages'], { cwd: REPO_ROOT, stdio: 'inherit', env: { ...process.env, ...slotTempEnv(slot) } })
  if (r.status !== 0) die(`[pages ${slot}] 构建失败（exit ${r.status}）`, r.status ?? 1)
}
acquireBrowserLock(slot)
await assertPortFree(port)

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
const shotDir = join(REPO_ROOT, '.tmp', `${slot}-shots`, stamp)
mkdirSync(shotDir, { recursive: true })

const served = await startPagesServer({ dir: join(REPO_ROOT, 'dist-pages'), port })
let status = 1
try {
  console.log(`[pages ${slot}] ${served.url}；验收脚本 ${scriptArg} → ${shotDir}`)
  status = await new Promise((resolveStatus) => {
    const child = spawn(process.execPath, [script], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: { ...process.env, OW_BASE_URL: served.url, OW_SHOT_DIR: shotDir, ...(gpu ? { OW_E2E_GPU: '1' } : {}), ...slotTempEnv(slot) },
    })
    child.on('exit', (code) => resolveStatus(code ?? 1))
  })
} finally {
  await served.close()
}
console.log(`[pages ${slot}] 验收脚本退出码 ${status}；PNG 在 ${shotDir}`)
process.exit(status)

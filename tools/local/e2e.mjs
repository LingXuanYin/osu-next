#!/usr/bin/env node
// 本机跑自己票的 spec：
//
//   node tools/local/e2e.mjs <槽位> <端口> [--gpu] [--no-build] [--release] [--from <副本目录>] [spec 与其他 playwright 参数...]
//
// 先把产物构建进 .tmp/<槽位>-dist，再用 playwright.isolated.config.ts 在自己的端口上起 preview
// 跑指定的 spec——不碰 dist/ 与 4173，不会测到别人的构建，也不会把别人的实例顶下线。
// 全量门禁也用它：leader 用 node tools/local/e2e.mjs gate <端口> --gpu --trace off（tools/local/README.md「常用命令」）。
// --gpu 等同 OW_E2E_GPU=1：注入 tools/local/chromium-gpu-args.mjs 里的真 GPU 启动参数。Windows 上的独显 LUID 在拿到锁之后
// 探测一次（tools/local/gpu-adapter.mjs），运行开头打一行说明用的是哪块适配器，结果经 HANDOFF_ENV 交给 playwright 子进程。
// --no-build 复用上一次的 .tmp/<槽位>-dist（只在确知它是最新时用）。上一次构建的来源（工作树或哪个副本）
// 与这次不同时拒绝：每次构建在 dist 里写 .ow-build-source.json（2026-10-28 起，见 lib.mjs 的 requireBuilt）。
// --release（issue #4）：构建用默认模式（`vite build`，`__OW_TEST_HOOKS__` 为 false，钩子整段剥掉），spec 收到 OW_E2E_RELEASE=1，
// tests/release-no-hooks.spec.ts 这类发布专用的 spec 只在这个模式下真跑。发布构建与 e2e 构建互不复用（来源记录里的 mode 不同）。
// --from <副本目录> 从 tools/local/mut-copy.mjs 建的变异副本构建，跑的仍是工作树里的 tests/——
// 拔线变异就这样做，工作树源码一个字节都不为变异而改。变异槽位另起名（如 <票号>-m1）：用本道的槽位，
// 副本的构建会盖掉工作树的那份。
// 失败现场写进 .tmp/<槽位>-results（不是共用的 test-results/），下一次同槽位开跑时才清空。
// 整次运行默认 110 分钟封顶（playwright.isolated.config.ts 的 globalTimeout）；前台调用要自己加
// --global-timeout，给一个低于那次 Bash 超时的值，否则超时被掐断时浏览器与 preview 会留成孤儿。

import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { PLAYWRIGHT_CLI, REPO_ROOT, acquireBrowserLock, assertPortFree, build, requireBuilt, requirePort, requireSlot, slotTempEnv, takeFrom } from './lib.mjs'
import { HANDOFF_ENV, adapterLine, discreteAdapterSync } from './gpu-adapter.mjs'

const [slotArg, portArg, ...argv] = process.argv.slice(2)
const { fromDir, rest } = takeFrom(argv)
const slot = requireSlot(slotArg)
const port = requirePort(portArg)
const gpu = rest.includes('--gpu') || process.env.OW_E2E_GPU === '1'
const noBuild = rest.includes('--no-build')
const release = rest.includes('--release')
const pwArgs = rest.filter((a) => a !== '--gpu' && a !== '--no-build' && a !== '--release')

// 会话条件写进日志头（02g 裁定第 3 条）：本机 rAF 约 32 fps 是远程桌面会话（RDP）的属性，门禁结果要能对上会话类型。
console.log(`SESSIONNAME=${process.env.SESSIONNAME ?? 'unset'}`)

const outDir = noBuild ? requireBuilt(slot, fromDir, release) : build(slot, fromDir, release)
const resultsDir = join('.tmp', `${slot}-results`)
acquireBrowserLock(slot)
// 端口在拿到锁之后才查：排队期间端口被谁短暂占着，不该让本槽位以退出码 2 掉出队列（2026-11-10，21b）。
await assertPortFree(port)

// 独显 LUID 只在这里探测一次（起浏览器，所以放在拿到锁之后）。结果经 HANDOFF_ENV 交给 playwright 子进程，它的配置加载时直接用，
// 不再各自探测：以前每个 worker 进程都可能重探一次，探测失败时每次都要等满超时，而且同一次运行里前后两次的结论可能不一样。
// 运行开头这一行说明本次用的是哪块适配器；没用上独显时是醒目的警告，读数不是独显读数。
const gpuEnv = {}
if (gpu && process.platform === 'win32') {
  const { luid, source } = discreteAdapterSync()
  gpuEnv[HANDOFF_ENV] = luid
  console.log(adapterLine(luid, source))
}

console.log(`[local ${slot}] playwright（isolated，:${port}${gpu ? '，GPU' : ''}${release ? '，发布构建' : ''}，失败现场 → ${resultsDir}）${pwArgs.join(' ')}`)
const r = spawnSync(process.execPath, [PLAYWRIGHT_CLI, 'test', '-c', 'playwright.isolated.config.ts', ...pwArgs], {
  cwd: REPO_ROOT,
  stdio: 'inherit',
  env: {
    ...process.env,
    OW_E2E_PORT: String(port),
    OW_E2E_DIST: outDir,
    OW_E2E_RESULTS: resultsDir,
    ...(gpu ? { OW_E2E_GPU: '1' } : {}),
    ...(release ? { OW_E2E_RELEASE: '1' } : {}),
    ...gpuEnv,
    ...slotTempEnv(slot),
  },
})
process.exit(r.status ?? 1)

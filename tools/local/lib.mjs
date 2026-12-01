// tools/local/ 两个脚本（e2e.mjs、shot.mjs）共用的小工具。
//
// 2026-10-12 起开发回到本机（CLAUDE.md「执行环境」），这两个脚本走「槽位 + 端口」约定与
// 统一的截图脚本契约，全部在本机跑。
// 子进程一律用 node 直接起 vite / playwright 的 JS 入口，不经 npx 与 shell——这样记下的 PID
// 就是真正的服务进程，收尾时按 PID 连同子进程树一起结束，不按进程名批量结束任何东西。
// 子进程的临时目录指进 .tmp/<槽位>-tmp（见 slotTempEnv），因为 Playwright 的浏览器 profile 与 transform cache
// 默认落在系统临时目录，而本仓不往工作区外写文件。

import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * 从 from（默认 REPO_ROOT）起逐级向上，找第一个含 node_modules/<pkg>/package.json 的目录，返回 node_modules/<pkg>。
 * 查找顺序与 Node 解析裸包名相同：worktree（.claude/worktrees/<名>/）里没有自己的 node_modules 时，落到主仓的那份。
 */
export function findPackageDir(pkg, from = REPO_ROOT) {
  let dir = from
  for (;;) {
    const candidate = join(dir, 'node_modules', pkg)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    const parent = dirname(dir)
    if (parent === dir) throw new Error(`找不到包 ${pkg}：从 ${from} 往上到文件系统根都没有 node_modules/${pkg}/package.json`)
    dir = parent
  }
}

export const VITE_CLI = join(findPackageDir('vite'), 'bin', 'vite.js')
export const PLAYWRIGHT_CLI = join(findPackageDir('@playwright/test'), 'cli.js')

const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,40}$/
const PORT_MIN = 42000
const PORT_MAX = 42999

export function die(msg, code = 2) {
  console.error(msg)
  process.exit(code)
}

export function requireSlot(raw) {
  if (!raw || !SLOT_RE.test(raw)) die(`槽位要是小写字母、数字、连字符（建议用票号），收到：${raw ?? '（空）'}`)
  return raw
}

export function requirePort(raw) {
  const port = Number(raw)
  if (!Number.isInteger(port) || port < PORT_MIN || port > PORT_MAX) {
    die(`端口取 ${PORT_MIN}-${PORT_MAX}（4173 归主配置），收到：${raw ?? '（空）'}`)
  }
  return port
}

/** 端口被占就拒绝，不去结束占用它的进程——那可能是别的会话的实例。 */
export function assertPortFree(port) {
  return new Promise((resolvePromise) => {
    const srv = createServer()
    srv.once('error', () => die(`端口 ${port} 已被占用，换一个`))
    srv.listen(port, '0.0.0.0', () => srv.close(() => resolvePromise()))
  })
}

export function slotDist(slot) {
  return join('.tmp', `${slot}-dist`)
}

// 构建来源记录：每次构建在 dist 里写一份，`--no-build` 只复用同一来源的构建。
// 起因（2026-10-28，21b-1 b2 段）：带 `--from` 的副本构建与工作树的构建写进同一个 `.tmp/<槽位>-dist`，
// 之后不带 `--from` 的 `--no-build` 跑的是副本，结论作废了一批。副本请用独立槽位（`<票号>-m1` 一类）。
const BUILD_SOURCE_FILE = '.ow-build-source.json'

function buildSourceOf(fromDir) {
  return fromDir ? resolve(REPO_ROOT, fromDir).split('\\').join('/') : null
}

/** 子进程的 TEMP、TMP、TMPDIR 指进 .tmp/<槽位>-tmp（先建好目录）。 */
export function slotTempEnv(slot) {
  const dir = join(REPO_ROOT, '.tmp', `${slot}-tmp`)
  mkdirSync(dir, { recursive: true })
  return { TEMP: dir, TMP: dir, TMPDIR: dir }
}

/**
 * 构建进 .tmp/<槽位>-dist。默认是 e2e 构建（`--mode e2e`，测试钩子打开）；`release` 为真时是发布构建（默认模式，钩子整段剥掉），
 * 给 `e2e.mjs --release` 用。两种构建在来源记录里的 `mode` 不同，`--no-build` 不会拿一种冒充另一种。
 */
export function build(slot, fromDir, release = false) {
  const outDir = slotDist(slot)
  mkdirSync(dirname(join(REPO_ROOT, outDir)), { recursive: true })
  // --from：从 .tmp/ 里的变异副本构建（mut-copy.mjs 建的）。配置仍用仓库根的 vite.config.ts；副本里的 src/
  // 解析 npm 包时逐级往上，用第一个有该包的 node_modules（没有自己 node_modules 的 worktree 里即主仓根的那份）。
  // outDir 必须给绝对路径，否则会相对副本根解析。
  const modeArgs = release ? [] : ['--mode', 'e2e']
  const args = fromDir
    ? [VITE_CLI, 'build', ...modeArgs, resolve(REPO_ROOT, fromDir), '--config', join(REPO_ROOT, 'vite.config.ts'), '--outDir', join(REPO_ROOT, outDir), '--emptyOutDir']
    : [VITE_CLI, 'build', ...modeArgs, '--outDir', outDir, '--emptyOutDir']
  console.log(`[local ${slot}] vite build${release ? '（发布构建：默认模式，无测试钩子）' : ''}${fromDir ? `（副本 ${fromDir}）` : ''} → ${outDir}`)
  const r = spawnSync(process.execPath, args, { cwd: REPO_ROOT, stdio: 'inherit', env: { ...process.env, ...slotTempEnv(slot) } })
  if (r.status !== 0) die(`[local ${slot}] 构建失败（exit ${r.status}）`, r.status ?? 1)
  writeFileSync(join(REPO_ROOT, outDir, BUILD_SOURCE_FILE), JSON.stringify({ from: buildSourceOf(fromDir), mode: release ? 'release' : 'e2e', builtAt: new Date().toISOString() }) + '\n')
  return outDir
}

/** 取 `--from <dir>` 的值，并把这两个参数从列表里拿掉。 */
export function takeFrom(args) {
  const i = args.indexOf('--from')
  if (i < 0) return { fromDir: undefined, rest: args }
  const fromDir = args[i + 1]
  if (!fromDir || !existsSync(join(REPO_ROOT, fromDir, 'index.html'))) die(`--from 要指向含 index.html 的副本目录，收到：${fromDir ?? '（空）'}`)
  return { fromDir, rest: [...args.slice(0, i), ...args.slice(i + 2)] }
}

/** `--no-build`：复用 `.tmp/<槽位>-dist`，但只在上一次构建的来源与这次相同时（都是工作树，或是同一个 `--from` 副本）。 */
export function requireBuilt(slot, fromDir, release = false) {
  const outDir = slotDist(slot)
  if (!existsSync(join(REPO_ROOT, outDir, 'index.html'))) die(`没有 ${outDir}/index.html，去掉 --no-build 先构建一次`)
  const stampPath = join(REPO_ROOT, outDir, BUILD_SOURCE_FILE)
  if (!existsSync(stampPath)) die(`${outDir} 没有构建来源记录（${BUILD_SOURCE_FILE}，旧版工具建的），去掉 --no-build 重建一次`)
  const stamp = JSON.parse(readFileSync(stampPath, 'utf8'))
  const built = stamp.from ?? null
  const want = buildSourceOf(fromDir)
  // 旧版来源记录没有 mode，那时候的构建都是 e2e 构建。
  const builtMode = stamp.mode ?? 'e2e'
  const wantMode = release ? 'release' : 'e2e'
  if (built !== want || builtMode !== wantMode) {
    const describe = (from, mode) => `${mode === 'release' ? '发布构建' : 'e2e 构建'}（${from ? `副本 ${from}` : '工作树'}）`
    die(`${outDir} 上一次构建的是${describe(built, builtMode)}，这次要的是${describe(want, wantMode)}：--no-build 会测到别的代码或别的构建。去掉 --no-build 重建；副本与发布构建各用独立槽位（<票号>-m1 一类）`)
  }
  return outDir
}

/** 按 PID 结束进程及其子进程树。只用于本脚本自己起的进程。 */
export function killTree(child) {
  if (!child || child.exitCode !== null || child.pid === undefined) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }
}

export function startPreview(slot, outDir, port) {
  const child = spawn(
    process.execPath,
    [VITE_CLI, 'preview', '--outDir', outDir, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', env: { ...process.env, ...slotTempEnv(slot) } },
  )
  console.log(`[local ${slot}] vite preview :${port}（PID ${child.pid}）`)
  child.stdout.on('data', () => {})
  child.stderr.on('data', (d) => process.stderr.write(`[preview] ${d}`))
  return child
}

export async function waitForHttp(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // 还没起来
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`${url} 在 ${timeoutMs} ms 内没有响应`)
}

// 浏览器锁（2026-11-10，并行实现时加）：e2e.mjs、shot.mjs 构建完、起浏览器之前拿锁，
// 整台机器同一时刻只有一个槽位在跑浏览器（计时敏感的用例在多个 Chromium 抢 CPU 时会假红）。
// 锁文件与排队登记放在 git 公共目录里，所有 worktree 共用一份。
// 拿不到时立即退出（退出码 75），不在进程里等：等着的进程在 Bash 超时被掐断后会留成孤儿，过后拿到锁，替没人看的终端跑一遍。
// 持锁的 PID 已不在时视为残留锁，直接接管。
// 排队（同日）：谁先撞上谁拿，会把重试间隔长的槽位一直饿着（43q、43w 各等了 20–40 分钟）。
// 每次尝试在 ow-browser-queue/<槽位> 登记首次排队的时刻；锁空出来时只有排在最前的能拿。10 分钟没再来的登记作废。
export const LOCK_BUSY = 75
const QUEUE_STALE_MS = 10 * 60_000

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

/** 登记（或刷新）本槽位，返回排在它前面、仍有效的槽位。 */
function queueAhead(queueDir, slot) {
  mkdirSync(queueDir, { recursive: true })
  const now = Date.now()
  let queuedAt = now
  try {
    queuedAt = JSON.parse(readFileSync(join(queueDir, slot), 'utf8')).queuedAt
  } catch {
    // 第一次来
  }
  writeFileSync(join(queueDir, slot), JSON.stringify({ queuedAt, seenAt: now }) + '\n')
  const ahead = []
  for (const name of readdirSync(queueDir)) {
    if (name === slot) continue
    let entry
    try {
      entry = JSON.parse(readFileSync(join(queueDir, name), 'utf8'))
    } catch {
      continue
    }
    if (now - entry.seenAt > QUEUE_STALE_MS) rmSync(join(queueDir, name), { force: true })
    else if (entry.queuedAt < queuedAt || (entry.queuedAt === queuedAt && name < slot)) ahead.push({ name, queuedAt: entry.queuedAt })
  }
  return ahead.sort((a, b) => a.queuedAt - b.queuedAt).map((e) => e.name)
}

export function acquireBrowserLock(slot) {
  const commonDir = resolve(REPO_ROOT, spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: REPO_ROOT, encoding: 'utf8' }).stdout.trim())
  const lockPath = join(commonDir, 'ow-browser.lock')
  const queueDir = join(commonDir, 'ow-browser-queue')
  const ahead = queueAhead(queueDir, slot)
  const retry = '45 秒后重跑（源码自上次构建没改就加 --no-build）'
  for (;;) {
    let holder = null
    let age = Infinity
    try {
      age = Date.now() - statSync(lockPath).mtimeMs
      holder = JSON.parse(readFileSync(lockPath, 'utf8'))
    } catch {
      // 没有锁，或对方刚建文件、还没写完（一分钟还读不出来才当残留）
    }
    const held = holder ? isAlive(holder.pid) : age < 60_000
    if (held) {
      const who = holder ? `槽位 ${holder.slot}（PID ${holder.pid}，自 ${holder.since}）` : '另一个槽位'
      const queue = ahead.length ? `你前面还排着 ${ahead.join('、')}` : '你排在最前'
      die(`[local ${slot}] 浏览器锁被${who}占用；${queue}。${retry}。`, LOCK_BUSY)
    }
    if (ahead.length) die(`[local ${slot}] 浏览器锁空着，但 ${ahead.join('、')} 排在你前面，先让它跑。${retry}。`, LOCK_BUSY)
    if (age !== Infinity) rmSync(lockPath, { force: true })
    try {
      writeFileSync(lockPath, JSON.stringify({ slot, pid: process.pid, since: new Date().toISOString() }) + '\n', { flag: 'wx' })
      break
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
  }
  rmSync(join(queueDir, slot), { force: true })
  console.log(`[local ${slot}] 拿到浏览器锁 ${lockPath}`)
  process.on('exit', () => {
    try {
      if (JSON.parse(readFileSync(lockPath, 'utf8')).pid === process.pid) rmSync(lockPath)
    } catch {
      // 已经不在了
    }
  })
}

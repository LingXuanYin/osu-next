
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const VITE_CLI = join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
export const PLAYWRIGHT_CLI = join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js')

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

/** 子进程的 TEMP、TMP、TMPDIR 指进 .tmp/<槽位>-tmp（先建好目录）。 */
export function slotTempEnv(slot) {
  const dir = join(REPO_ROOT, '.tmp', `${slot}-tmp`)
  mkdirSync(dir, { recursive: true })
  return { TEMP: dir, TMP: dir, TMPDIR: dir }
}

export function build(slot, fromDir) {
  const outDir = slotDist(slot)
  mkdirSync(dirname(join(REPO_ROOT, outDir)), { recursive: true })
  const args = fromDir
    ? [VITE_CLI, 'build', resolve(REPO_ROOT, fromDir), '--config', join(REPO_ROOT, 'vite.config.ts'), '--outDir', join(REPO_ROOT, outDir), '--emptyOutDir']
    : [VITE_CLI, 'build', '--outDir', outDir, '--emptyOutDir']
  console.log(`[local ${slot}] vite build${fromDir ? `（副本 ${fromDir}）` : ''} → ${outDir}`)
  const r = spawnSync(process.execPath, args, { cwd: REPO_ROOT, stdio: 'inherit', env: { ...process.env, ...slotTempEnv(slot) } })
  if (r.status !== 0) die(`[local ${slot}] 构建失败（exit ${r.status}）`, r.status ?? 1)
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

export function requireBuilt(slot) {
  const outDir = slotDist(slot)
  if (!existsSync(join(REPO_ROOT, outDir, 'index.html'))) die(`没有 ${outDir}/index.html，去掉 --no-build 先构建一次`)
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

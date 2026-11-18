#!/usr/bin/env node
// 本机（Windows 双显卡笔记本）让 headless Chromium 渲染在独显上：找出独显的适配器 LUID，
// 交给 Chromium 的 `--use-adapter-luid=<高位>,<低位>`（十进制）。
//
// 为什么要这样（2026-10-12 实测，RTX 4060 Laptop + Intel UHD）：`--use-angle=d3d11` 让 ANGLE 走 D3D11
// 硬件渲染，但默认适配器是核显；`--force_high_performance_gpu` 在 headless 下不起作用（四种组合都还是
// Intel）；`--use-adapter-luid=0,69331` 在 headless-shell 与完整 Chromium 下都拿到
// `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU …, D3D11)`。十六进制写法不行（WebGL 上下文建不起来）。
// LUID 每次开机都可能变，所以不能写死：用一次 headless 读 `chrome://gpu` 的适配器列表，按开机时刻缓存。
//
// 探测的结论只看子进程 stdout 里的 LUID（2026-11-18，207 的现场；209 在 CPU 负载下复现过）：
// 子进程一探到独显就把 LUID 同步写到 stdout，然后才关浏览器；关浏览器只给短超时，超时就直接 process.exit，
// 由 Playwright 的退出钩子用 taskkill 按 PID 树结束浏览器。父进程只要 stdout 里有合法 LUID 就采用并写缓存，
// 不管子进程是正常退出还是被超时结束（负载下关浏览器可以慢到 74 s；以前 LUID 要等正常退出才写出，超时被杀时就丢了）。
//
// 用法：
//   node tools/local/gpu-adapter.mjs           打印独显的「高位,低位」，没找到就打印空行（探测子进程也是这样跑的）
//   import { discreteAdapterArgsSync } …       Chromium 启动参数：有父进程交接的结果就用它，否则读缓存、未命中时现场探测
//   import { discreteAdapterSync, adapterLine, HANDOFF_ENV } …
//                                              e2e.mjs 拿到浏览器锁之后探测一次，打出运行开头那一行，再经 HANDOFF_ENV 交给 playwright 子进程

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { uptime } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = fileURLToPath(import.meta.url)
const REPO_ROOT = resolve(dirname(HERE), '..', '..')
const CACHE = join(REPO_ROOT, '.tmp', 'local-gpu-adapter.json')
// 探测子进程的临时目录指进工作区：Chromium 的 profile 默认落在系统临时目录，本仓不往工作区外写文件。
const TEMP_DIR = join(REPO_ROOT, '.tmp', 'gpu-adapter-tmp')
// 独显厂商：NVIDIA、AMD。Intel（0x8086）与 Microsoft Basic Render Driver（0x1414）不算。
const DISCRETE_VENDORS = ['0x10de', '0x1002']
// 探测子进程的上限，只兜底：正常路径约 2–8 s。超过它也不丢已经探到的 LUID（见上面的说明）。
const PROBE_TIMEOUT_MS = 90_000
// 关浏览器的短超时：探测结论已经写到 stdout 了，关不掉就不等，交给退出时的清理。
const CLOSE_TIMEOUT_MS = 5_000
const LUID_RE = /^-?\d+,\d+$/
/**
 * e2e.mjs 探测一次之后，经这个环境变量交给 playwright 子进程（它的配置加载时会取一次 Chromium 参数）。
 * 值是 LUID；空串表示没找到独显。没有这个变量时，子进程自己按缓存 / 现场探测。
 */
export const HANDOFF_ENV = 'OW_GPU_ADAPTER_LUID'

function bootKey() {
  return Math.round((Date.now() - uptime() * 1000) / 60_000)
}

/** 关浏览器，最多等 ms 毫秒。超时就放手：调用方随后 process.exit，Playwright 的 exit 钩子会用 taskkill /T 按 PID 树结束浏览器。 */
async function closeWithin(browser, ms) {
  let timer
  const timedOut = await Promise.race([
    browser.close().then(
      () => false,
      () => false,
    ),
    new Promise((done) => {
      timer = setTimeout(() => done(true), ms)
    }),
  ])
  clearTimeout(timer)
  if (timedOut) process.stderr.write(`[gpu-adapter] 关浏览器超过 ${ms} ms，不再等，交给退出时的清理\n`)
}

/** 探测（在子进程里跑）。找到独显的那一刻先调 onFound(luid)，再去关浏览器；没找到返回空串。 */
async function discover(onFound) {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({
    channel: 'chromium', // headless-shell 没有 chrome://gpu
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  })
  try {
    const page = await browser.newPage()
    await page.goto('chrome://gpu')
    // 页面内容在 web component 的 shadow DOM 里，innerText 读不到，要自己遍历。
    const readAll = () => {
      const walk = (n) => (n.shadowRoot ? walk(n.shadowRoot) : '') + Array.from(n.childNodes || []).map((c) => (c.nodeType === 3 ? c.textContent : walk(c))).join(' ')
      return walk(document.body)
    }
    // 等的是独显那一行，不是任意一行：chrome://gpu 先出一行占位（VENDOR=0x0000 LUID={0,0}），适配器列表稍后才填全。
    // 只等到占位就读，会把「还没填全」读成「没有独显」（2026-11-18 sanity 运行里出现过一次）。等不到（没有独显的机器）就照常读。
    await page.waitForFunction(`(${readAll.toString()})().search(/VENDOR=\\s*(?:${DISCRETE_VENDORS.join('|')})[^\\n]*?LUID=\\{/i) >= 0`, null, { timeout: 15_000 }).catch(() => {})
    const text = await page.evaluate(readAll)
    const seen = []
    for (const m of text.matchAll(/VENDOR=\s*(0x[0-9a-f]+)[^\n]*?LUID=\{(-?\d+),(\d+)\}/gi)) {
      const vendor = m[1].toLowerCase()
      const luid = `${m[2]},${m[3]}`
      if (DISCRETE_VENDORS.includes(vendor)) {
        process.stderr.write(`[gpu-adapter] 探测到独显 VENDOR=${vendor} LUID=${luid}\n`)
        onFound?.(luid)
        return luid
      }
      seen.push(`VENDOR=${vendor} LUID=${luid}`)
    }
    // 没读到独显：把看到的适配器写出来，运行输出里能看见这次探测到了什么（D279）。
    process.stderr.write(`[gpu-adapter] 探测没读到独显，看到的适配器：${seen.join('；') || '（无）'}\n`)
    return ''
  } finally {
    await closeWithin(browser, CLOSE_TIMEOUT_MS)
  }
}

function readCache(cacheFile = CACHE) {
  if (!existsSync(cacheFile)) return undefined
  try {
    const c = JSON.parse(readFileSync(cacheFile, 'utf8'))
    // 空串不算命中：D279 之前写下的空缓存（探测没读到独显）要重新探测。
    return c.bootKey === bootKey() && c.luid ? c.luid : undefined
  } catch {
    return undefined
  }
}

function writeCache(cacheFile, luid) {
  mkdirSync(dirname(cacheFile), { recursive: true })
  writeFileSync(cacheFile, JSON.stringify({ bootKey: bootKey(), luid }))
}

/** 子进程 stdout 里第一行合法的 LUID；没有就是空串。 */
function luidFromStdout(stdout) {
  for (const line of String(stdout ?? '').split('\n')) {
    const t = line.trim()
    if (LUID_RE.test(t)) return t
  }
  return ''
}

/**
 * 同步取本次运行的独显 LUID：缓存（同一次开机）优先，否则起一次探测子进程。返回 { luid, source }，luid 为空串表示没有独显；
 * source 是给人看的来历，写进运行输出。只缓存探到了独显的结果（D279）。
 * opts 只给单测用（换探测子进程、超时、缓存文件、临时目录）；正常调用不传。
 */
export function discreteAdapterSync({ probeArgv = [HERE], timeoutMs = PROBE_TIMEOUT_MS, cacheFile = CACHE, tempDir = TEMP_DIR } = {}) {
  const cached = readCache(cacheFile)
  if (cached !== undefined) return { luid: cached, source: '缓存，同一次开机' }
  mkdirSync(tempDir, { recursive: true })
  const r = spawnSync(process.execPath, probeArgv, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { ...process.env, TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir },
  })
  // 子进程的探测说明原样转到这里的 stderr。
  for (const line of (r.stderr || '').split('\n')) if (line.startsWith('[gpu-adapter]')) process.stderr.write(`${line}\n`)
  // 结论只看 stdout 里的 LUID：子进程正常退出还是被超时结束都不影响它（207：LUID 已经探到，关浏览器时超时被杀）。
  const luid = luidFromStdout(r.stdout)
  const ended = r.status === 0 && r.signal === null && !r.error
  const how = `status=${r.status} signal=${r.signal} error=${r.error?.code ?? '无'}`
  if (luid) {
    writeCache(cacheFile, luid)
    return { luid, source: ended ? '本次探测，已写缓存' : `本次探测，已写缓存；探测子进程没有正常结束（${how}），LUID 已在输出里` }
  }
  if (ended) return { luid: '', source: '探测没找到独显，未写缓存，下次 --gpu 运行重新探测' }
  return { luid: '', source: `探测失败（${how}），未写缓存，下次 --gpu 运行重新探测` }
}

/** 运行输出里的适配器说明，一行。没用上独显时写成醒目的警告：这次的读数不是独显读数。 */
export function adapterLine(luid, source) {
  return luid
    ? `[gpu-adapter] 本次用独显 LUID=${luid}（${source}）`
    : `[gpu-adapter] !!! 本次没有用上独显，D3D11 走默认适配器（通常是核显），这次的读数不是独显读数（${source}）!!!`
}

/**
 * Chromium 启动参数：找到独显就是 `['--use-adapter-luid=…']`，否则空数组。
 * 父进程交接过结果（HANDOFF_ENV）时直接用它：不读缓存、不探测，也不再打说明（父进程已经在运行开头打过了）。
 */
export function discreteAdapterArgsSync(opts = {}) {
  const handed = process.env[HANDOFF_ENV]
  if (handed !== undefined) {
    if (handed !== '' && !LUID_RE.test(handed)) throw new Error(`${HANDOFF_ENV} 不是 LUID（高位,低位）：${handed}`)
    return handed ? [`--use-adapter-luid=${handed}`] : []
  }
  const { luid, source } = discreteAdapterSync(opts)
  process.stderr.write(`${adapterLine(luid, source)}\n`)
  return luid ? [`--use-adapter-luid=${luid}`] : []
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  // 探测子进程（也是 CLI）：找到就立刻同步写 stdout，没找到写一个空行，然后退出。
  const writeLine = (s) => writeSync(1, `${s}\n`)
  try {
    const luid = await discover(writeLine)
    if (!luid) writeLine('')
  } catch (err) {
    process.stderr.write(`[gpu-adapter] 探测出错：${err?.message ?? err}\n`)
    process.exitCode = 1
  }
  // 不等浏览器与句柄：关浏览器超时时，Playwright 的 exit 钩子在这里按 PID 树结束浏览器。
  process.exit()
}

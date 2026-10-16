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
// 两种用法：
//   node tools/local/gpu-adapter.mjs           打印独显的「高位,低位」，没找到就打印空行
//   import { discreteAdapterArgsSync } …       同步取 Chromium 参数（缓存未命中时起子进程跑上面那条）

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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

function bootKey() {
  return Math.round((Date.now() - uptime() * 1000) / 60_000)
}

async function discover() {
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
    await page.waitForFunction(`(${readAll.toString()})().includes('LUID={')`, null, { timeout: 15_000 })
    const text = await page.evaluate(readAll)
    for (const m of text.matchAll(/VENDOR=\s*(0x[0-9a-f]+)[^\n]*?LUID=\{(-?\d+),(\d+)\}/gi)) {
      if (DISCRETE_VENDORS.includes(m[1].toLowerCase())) return `${m[2]},${m[3]}`
    }
    return ''
  } finally {
    await browser.close()
  }
}

function readCache() {
  if (!existsSync(CACHE)) return undefined
  try {
    const c = JSON.parse(readFileSync(CACHE, 'utf8'))
    return c.bootKey === bootKey() ? c.luid : undefined
  } catch {
    return undefined
  }
}

/** Chromium 启动参数：找到独显就是 `['--use-adapter-luid=…']`，否则空数组（并在 stderr 说明）。 */
export function discreteAdapterArgsSync() {
  let luid = readCache()
  if (luid === undefined) {
    mkdirSync(TEMP_DIR, { recursive: true })
    const r = spawnSync(process.execPath, [HERE], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 90_000,
      env: { ...process.env, TEMP: TEMP_DIR, TMP: TEMP_DIR, TMPDIR: TEMP_DIR },
    })
    if (r.status !== 0) {
      process.stderr.write(`[gpu-adapter] 探测失败（exit ${r.status}），D3D11 会用默认适配器：${(r.stderr || '').split('\n')[0]}\n`)
      return []
    }
    luid = r.stdout.trim()
    mkdirSync(dirname(CACHE), { recursive: true })
    writeFileSync(CACHE, JSON.stringify({ bootKey: bootKey(), luid }))
  }
  if (!luid) {
    process.stderr.write('[gpu-adapter] 没找到独显，D3D11 会用默认适配器（通常是核显）\n')
    return []
  }
  return [`--use-adapter-luid=${luid}`]
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(await discover())
}

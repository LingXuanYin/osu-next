// 260：启动期预编的调度。接缝是 `startBootPrecompile` 的依赖注入（挂 / 卸副本、渲染帧、定时器、标记），单测不碰真 DOM。
// 副本是否真把 GPU 程序编好，由端到端 `tests/260-boot-precompile.spec.ts`（新浏览器 trace 数 `shader_compile`）判。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BOOT_PRECOMPILE_FRAMES, BOOT_PRECOMPILE_MARKS, BOOT_PRECOMPILE_RECORD, BOOT_PRECOMPILE_TIMEOUT_MS, bootBuildKeyFromHtml, bootPrecompileNeeded, startBootPrecompile, type BootPrecompileDeps } from './bootPrecompile.ts'

function harness(options: { attachThrows?: boolean } = {}) {
  const log: string[] = []
  const frames: Array<() => void> = []
  const timers: Array<{ cb: () => void; ms: number; cleared: boolean }> = []
  const errors: unknown[] = []
  const deps: BootPrecompileDeps = {
    attach() {
      if (options.attachThrows) throw new Error('attach failed')
      log.push('attach')
      return () => log.push('detach')
    },
    nextFrame(cb) {
      frames.push(cb)
    },
    setTimer(cb, ms) {
      const t = { cb, ms, cleared: false }
      timers.push(t)
      return () => {
        t.cleared = true
      }
    },
    mark(name, detail) {
      log.push(detail === undefined ? `mark ${name}` : `mark ${name} ${detail}`)
    },
    remember() {
      log.push('remember')
    },
    reportError(err) {
      errors.push(err)
    },
  }
  /** 放一个渲染帧：叫醒此刻排着的全部 rAF 回调（回调里新排的留到下一帧）。 */
  const frame = (): void => {
    for (const cb of frames.splice(0)) cb()
  }
  return { deps, log, frames, timers, errors, frame }
}

test('260：开始时立即挂上副本并打起点标记；放行之前一直挂着，不排帧、不起定时器', () => {
  const h = harness()
  startBootPrecompile(h.deps)
  assert.deepEqual(h.log, [`mark ${BOOT_PRECOMPILE_MARKS.start}`, 'attach'])
  assert.equal(h.frames.length, 0)
  assert.equal(h.timers.length, 0)
})

test('260：放行（应用挂上）之后再等满渲染帧数才卸掉副本，卸掉时打终点标记（done）并记下本构建，超时定时器撤掉', () => {
  const h = harness()
  const handle = startBootPrecompile(h.deps)
  handle.release()
  for (let i = 0; i < BOOT_PRECOMPILE_FRAMES - 1; i++) h.frame()
  assert.ok(!h.log.includes('detach'), `${BOOT_PRECOMPILE_FRAMES - 1} 帧时还挂着`)
  assert.ok(!h.log.includes('remember'), '卸掉之前不记')
  h.frame()
  assert.deepEqual(h.log, [`mark ${BOOT_PRECOMPILE_MARKS.start}`, 'attach', 'detach', `mark ${BOOT_PRECOMPILE_MARKS.done} done`, 'remember'])
  assert.ok(h.timers.every((t) => t.cleared), '超时定时器已撤')
  assert.equal(h.frames.length, 0, '卸掉之后不再排帧')
})

test('260：放行之后帧一直不来（后台标签页），到超时照样卸掉，结果记 timeout、不记下本构建（副本可能没画出来）；之后来的帧不再重复卸', () => {
  const h = harness()
  startBootPrecompile(h.deps).release()
  assert.equal(h.timers.length, 1)
  assert.equal(h.timers[0]!.ms, BOOT_PRECOMPILE_TIMEOUT_MS)
  h.timers[0]!.cb()
  assert.deepEqual(h.log.slice(-2), ['detach', `mark ${BOOT_PRECOMPILE_MARKS.done} timeout`])
  for (let i = 0; i < BOOT_PRECOMPILE_FRAMES + 2; i++) h.frame()
  assert.equal(h.log.filter((l) => l === 'detach').length, 1)
  assert.ok(!h.log.includes('remember'))
})

test('260：release 调两次只算一次', () => {
  const h = harness()
  const handle = startBootPrecompile(h.deps)
  handle.release()
  handle.release()
  assert.equal(h.timers.length, 1)
  for (let i = 0; i < BOOT_PRECOMPILE_FRAMES; i++) h.frame()
  assert.equal(h.log.filter((l) => l === 'detach').length, 1)
})

test('260：挂副本抛错不拦启动：报出去、打 failed 标记，release 什么也不做', () => {
  const h = harness({ attachThrows: true })
  const handle = startBootPrecompile(h.deps)
  assert.equal(h.errors.length, 1)
  assert.deepEqual(h.log, [`mark ${BOOT_PRECOMPILE_MARKS.start}`, `mark ${BOOT_PRECOMPILE_MARKS.done} failed`], '不记下本构建')
  handle.release()
  assert.equal(h.frames.length, 0)
  assert.equal(h.timers.length, 0)
})

/** 一份 Vite 生产构建的 `index.html` 的样子（标签与属性照 `vite build` 产出：模块脚本、modulepreload、样式表都在 head 里）。 */
const BUILT_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <style>#ow-boot-spinner { opacity: 0 }</style>
    <script type="module" crossorigin src="/assets/index-iSKiqhK4.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor-AbC123.js">
    <link rel="stylesheet" crossorigin href="/assets/index-r9FOd2yY.css">
  </head>
  <body><div id="app"></div></body>
</html>`

test('260 构建标识：模块脚本与样式表的地址按文档顺序拼起来；图标、modulepreload、内联样式不算', () => {
  assert.equal(bootBuildKeyFromHtml(BUILT_HTML), '/assets/index-iSKiqhK4.js|/assets/index-r9FOd2yY.css')
})

test('260 构建标识：只改了样式（样式表哈希变了）或只改了代码（脚本哈希变了），标识都会变', () => {
  const base = bootBuildKeyFromHtml(BUILT_HTML)
  assert.notEqual(bootBuildKeyFromHtml(BUILT_HTML.replace('index-r9FOd2yY.css', 'index-Zz9Yy8Xx.css')), base)
  assert.notEqual(bootBuildKeyFromHtml(BUILT_HTML.replace('index-iSKiqhK4.js', 'index-Qq1Ww2Ee.js')), base)
})

test('260 构建标识：属性大小写、单引号、无引号、rel 多值都按同一套规则认；经典脚本不算', () => {
  const html = `<SCRIPT TYPE='module' SRC=/a.js></SCRIPT><link rel='preload stylesheet' href="/b.css"><script src="/classic.js"></script>`
  assert.equal(bootBuildKeyFromHtml(html), '/a.js|/b.css')
})

test('260 要不要预编：没有记录、记录是别的构建时要；记录是本构建时不要', async () => {
  const store = (value: unknown) => ({ get: async (key: string) => (key === BOOT_PRECOMPILE_RECORD.key ? value : undefined) })
  assert.equal(await bootPrecompileNeeded(store(undefined), 'k1'), true)
  assert.equal(await bootPrecompileNeeded(store('k0'), 'k1'), true)
  assert.equal(await bootPrecompileNeeded(store('k1'), 'k1'), false)
})

test('260 要不要预编：读记录失败（隐私模式、IndexedDB 不可用）时不预编——记不住就会每次启动都付这份代价', async () => {
  assert.equal(await bootPrecompileNeeded({ get: () => Promise.reject(new Error('blocked')) }, 'k1'), false)
})

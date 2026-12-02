// 画布文字的字族与加载等待（46d 2b，D249）的单测。
//
// 直接证明契约：loadCanvasTextFonts 必须等 document.fonts.load 完成才返回（栅格化排在它之后）；
// 字族读 --font-family-base 令牌；加载失败不抛出、记 console.warn。
// 这些用例用假的 document / getComputedStyle 跑在 node 里，不依赖浏览器。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canvasFontFamily, loadCanvasTextFonts } from './canvasText.ts'

const g = globalThis as Record<string, unknown>
const TOKEN = "'Manrope Variable', 'Noto Sans SC Variable', 'Noto Sans KR Variable', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"

function installDom(fonts: { load: (font: string, text: string) => Promise<unknown> } | undefined, token: string): void {
  g.document = { documentElement: {}, fonts }
  g.getComputedStyle = () => ({ getPropertyValue: (name: string) => (name === '--font-family-base' ? token : '') })
}

function uninstallDom(): void {
  delete g.document
  delete g.getComputedStyle
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))

test('无 DOM 时字族回落到 sans-serif', () => {
  assert.equal(typeof document, 'undefined')
  assert.equal(canvasFontFamily(), 'sans-serif')
})

test('字族读 --font-family-base 令牌，去掉首尾空白', () => {
  installDom(undefined, `  ${TOKEN}  `)
  try {
    assert.equal(canvasFontFamily(), TOKEN)
  } finally {
    uninstallDom()
  }
})

test('令牌为空时回落到 sans-serif', () => {
  installDom(undefined, '   ')
  try {
    assert.equal(canvasFontFamily(), 'sans-serif')
  } finally {
    uninstallDom()
  }
})

test('loadCanvasTextFonts 等 document.fonts.load 完成后才返回（不是 fire-and-forget）', async () => {
  let resolveLoad: () => void = () => {}
  const calls: [string, string][] = []
  installDom(
    {
      load: (font, text) => {
        calls.push([font, text])
        return new Promise<void>((r) => {
          resolveLoad = r
        })
      },
    },
    TOKEN,
  )
  try {
    let returned = false
    const pending = loadCanvasTextFonts('123456789').then(() => {
      returned = true
    })
    await tick()
    assert.equal(calls.length, 1, '应当恰好发出一次 load 调用')
    assert.equal(returned, false, '字体加载未完成时 loadCanvasTextFonts 不得返回')
    resolveLoad()
    await pending
    assert.equal(returned, true, '加载完成后才返回')
  } finally {
    uninstallDom()
  }
})

test('load 的字体串是 700 20px <令牌>，样本原样传入', async () => {
  const calls: [string, string][] = []
  installDom(
    {
      load: (font, text) => {
        calls.push([font, text])
        return Promise.resolve([])
      },
    },
    TOKEN,
  )
  try {
    await loadCanvasTextFonts('0123456789 PERFECT GREAT GOOD OK MEH MISS')
    assert.deepEqual(calls, [[`700 20px ${TOKEN}`, '0123456789 PERFECT GREAT GOOD OK MEH MISS']])
  } finally {
    uninstallDom()
  }
})

test('字重可选（20h F1）：传 400 时 load 的字体串是 400 20px <令牌>（mania 判定字的 Regular）；缺省仍是 700（osu、taiko 的调用不变）', async () => {
  const calls: [string, string][] = []
  installDom(
    {
      load: (font, text) => {
        calls.push([font, text])
        return Promise.resolve([])
      },
    },
    TOKEN,
  )
  try {
    await loadCanvasTextFonts('PERFECT GREAT GOOD OK MEH MISS 0123456789', 400)
    await loadCanvasTextFonts('123456789')
    assert.deepEqual(calls, [
      [`400 20px ${TOKEN}`, 'PERFECT GREAT GOOD OK MEH MISS 0123456789'],
      [`700 20px ${TOKEN}`, '123456789'],
    ])
  } finally {
    uninstallDom()
  }
})

test('加载失败不抛出，记一条 console.warn 后返回（画面回落到系统字族）', async () => {
  installDom({ load: () => Promise.reject(new Error('network down')) }, TOKEN)
  const warnings: unknown[][] = []
  const originalWarn = console.warn
  console.warn = (...args: unknown[]) => {
    warnings.push(args)
  }
  try {
    await loadCanvasTextFonts('123456789')
    assert.equal(warnings.length, 1)
  } finally {
    console.warn = originalWarn
    uninstallDom()
  }
})

// 310：启动预编副本的提示卡（`BootPrecompile.svelte`）与正式组件（`MenuTipDisplay.svelte`）逐条一致。
// 副本存在的理由是让同一批 GPU 程序在启动期先编好（260）；副本的版式或样式一旦与正式组件不同，编的就是另一批程序，首访的第一次卡顿又回来。
// 判据（静态，读源码）：两处的 `.mm-tip`、`.mm-tip-card`、`.mm-tip-title`、`.mm-tip-body` 的声明逐条相同（副本的 `animation` 只为合成层存在，不计入）；
// 两处的卡片都用 `style:corner-shape` 指令写超椭圆；两处都画 `<Icon name="lightbulb" />`，标题与正文的结构相同。
// 卡片底与描边也守着（末尾的用例）：`color-mix` 写法、1px 描边 `--border-strong`、无外阴影。
// 拔线：把副本的 `.mm-tip-card` 字号改回 14，本用例必须报出来。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const formal = readFileSync(new URL('../screens/menu/MenuTipDisplay.svelte', import.meta.url), 'utf8')
const precompile = readFileSync(new URL('./BootPrecompile.svelte', import.meta.url), 'utf8')

/** 取某个精确选择器（缩进后的 `.sel {`）的声明：去注释，按 `;` 切开，去掉 `animation`，规范化空白后排序。 */
function declarationsOf(css: string, selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`\\n\\s*${escaped} \\{([^}]*)\\}`).exec(css)
  assert.ok(match, `找不到选择器 ${selector}`)
  return match[1]!
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(';')
    .map((decl) => decl.replace(/\s+/g, ' ').trim())
    .filter((decl) => decl.length > 0 && !decl.startsWith('animation:'))
    .sort()
}

const SELECTORS = ['.mm-tip', '.mm-tip-card', '.mm-tip-title', '.mm-tip-body', '.mm-tip-title b'] as const

test('副本与正式组件的提示卡样式逐条相同（.mm-tip / .mm-tip-card / .mm-tip-title / .mm-tip-body）', () => {
  for (const selector of SELECTORS) {
    assert.deepEqual(declarationsOf(precompile, selector), declarationsOf(formal, selector), `${selector} 的声明与正式组件不同`)
  }
})

test('副本与正式组件的卡片都用 style:corner-shape 写超椭圆（svelte-check 的 CSS 词表不认这个属性，所以不写进 <style>）', () => {
  for (const [name, src] of [['MenuTipDisplay.svelte', formal], ['BootPrecompile.svelte', precompile]] as const) {
    assert.ok(src.includes('class="mm-tip-card" ') && src.includes('style:corner-shape="superellipse(1.3219)"'), `${name} 的卡片没有超椭圆指令`)
  }
})

test('副本与正式组件都画灯泡图标，标题与正文的结构相同（标题行里一个图标，正文另起一块）', () => {
  for (const [name, src] of [['MenuTipDisplay.svelte', formal], ['BootPrecompile.svelte', precompile]] as const) {
    assert.ok(src.includes('<Icon name="lightbulb" />'), `${name} 没有画灯泡图标`)
    assert.ok(src.includes('class="mm-tip-title"'), `${name} 没有标题行`)
    assert.ok(src.includes('class="mm-tip-body"'), `${name} 没有另起一段的正文`)
  }
})

test('卡片底与描边：两处都是 color-mix（--surface-2 的 75% 加透明）、都有 1px 描边 --border-strong、都没有外阴影', () => {
  for (const [name, src] of [['MenuTipDisplay.svelte', formal], ['BootPrecompile.svelte', precompile]] as const) {
    const decls = declarationsOf(src, '.mm-tip-card')
    assert.ok(decls.includes('background: color-mix(in srgb, var(--surface-2) 75%, transparent)'), `${name} 的卡片底不是 color-mix 写法`)
    assert.ok(decls.includes('border: 1px solid var(--border-strong)'), `${name} 的卡片没有 1px 描边`)
    assert.ok(!decls.some((decl) => decl.startsWith('box-shadow:')), `${name} 的卡片不应有外阴影`)
  }
})

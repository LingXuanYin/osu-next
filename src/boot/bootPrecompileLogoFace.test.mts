// 347：启动期副本的字样（`BootPrecompile.svelte` 的 `.logo-face`）与主菜单 logo 的字样（`MenuLogo.svelte` 的 `.menu-logo-face`）逐条一致。
// 副本存在的理由是让同一批 GPU 程序在启动期先编好（260）；字样的文字、字号式、字体、字重、字距或颜色一旦与正式组件不同，编的就是另一批字形与程序。
// 端到端没有观察到副本的字样：它的 logo 部分要等预编队列挂到第四组，应用挂上、放行四帧后就卸掉；红提交的首访用例里一次也没见到（`tests/347-display-name.spec.ts` 的头注释），所以这里读源码。
// 判据（静态，读源码）：两处的文字都是 `osu!next`；两处的字号都是 `diameter * 系数`，系数相同（不写死在本文件里）；
// 两处的字样声明逐条相同。副本不接收输入，`user-select` 与 `pointer-events` 不计入。
// 拔线：把副本的文字改回 `su!webo`，或把副本的字号系数改成别的数，本文件必须报出来。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const formal = readFileSync(new URL('../screens/menu/MenuLogo.svelte', import.meta.url), 'utf8')
const precompile = readFileSync(new URL('./BootPrecompile.svelte', import.meta.url), 'utf8')

/** 取某个精确选择器（缩进后的 `.sel {`）的声明：去注释，按 `;` 切开，去掉 `skip` 前缀的声明，规范化空白后排序。 */
function declarationsOf(css: string, selector: string, skip: readonly string[]): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`\\n\\s*${escaped} \\{([^}]*)\\}`).exec(css)
  assert.ok(match, `找不到选择器 ${selector}`)
  return match[1]!
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(';')
    .map((decl) => decl.replace(/\s+/g, ' ').trim())
    .filter((decl) => decl.length > 0 && !skip.some((prefix) => decl.startsWith(prefix)))
    .sort()
}

/** 模板里字样的那一个 span：`style:font-size` 的式子与文字。 */
function faceOf(src: string, className: string): { size: string; text: string } {
  const match = new RegExp(`<span class="${className}" style:font-size="\\{([^}]*)\\}px">([^<]*)</span>`).exec(src)
  assert.ok(match, `找不到 class="${className}" 的字样 span`)
  return { size: match[1]!, text: match[2]! }
}

test('启动期副本的字样与主菜单 logo 的字样都是 osu!next', () => {
  const menu = faceOf(formal, 'menu-logo-face')
  const copy = faceOf(precompile, 'logo-face')
  assert.equal(menu.text, 'osu!next', `主菜单字样应为 osu!next，实际 ${menu.text}`)
  assert.equal(copy.text, menu.text, `启动期副本的字样 ${copy.text} 与主菜单 ${menu.text} 不同`)
})

test('启动期副本的字号式与主菜单 logo 相同：diameter * 系数（系数写在模板里，两处相同）', () => {
  const menu = faceOf(formal, 'menu-logo-face')
  const copy = faceOf(precompile, 'logo-face')
  assert.match(menu.size, /^diameter \* 0\.\d+$/, `主菜单字号式 ${menu.size} 不是 diameter * 系数`)
  assert.equal(copy.size, menu.size, `启动期副本的字号式 ${copy.size} 与主菜单 ${menu.size} 不同`)
})

test('启动期副本的字样声明与主菜单 logo 逐条相同（副本不接收输入，user-select / pointer-events 不计入）', () => {
  const skip = ['user-select:', 'pointer-events:']
  assert.deepEqual(declarationsOf(precompile, '.logo-face', skip), declarationsOf(formal, '.menu-logo-face', skip))
})

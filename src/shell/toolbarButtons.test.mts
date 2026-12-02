// 73a：工具栏图标钮的常量对官方：宽 40、设置与主菜单 ×1.4、图标 20；用到的图标都在 `icons.ts` 里且字形与 FA5.15.4 包内读数一致。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { ICONS } from './icons.ts'
import { TOOLBAR_BUTTONS, TOOLBAR_ICON_SIZE, toolbarButtonWidth, type FixedWidthButtonId } from './toolbarButtons.ts'

test('按钮内容区宽：设置与主菜单 56（40×1.4），谱面列表与通知 40（音乐钮随内容，不在表里）；图标 20（官方 ToolbarButton.cs:74,117、Toolbar{Settings,Home}Button.cs）', () => {
  const widths: Record<FixedWidthButtonId, number> = { settings: 56, home: 56, listing: 40, notifications: 40 }
  for (const id of Object.keys(widths) as FixedWidthButtonId[]) assert.equal(toolbarButtonWidth(id), widths[id], id)
  assert.equal(TOOLBAR_ICON_SIZE, 20)
})

test('每个工具栏按钮的图标都在 ICONS 里，且五个互不相同', () => {
  const names = Object.values(TOOLBAR_BUTTONS).map((b) => b.icon)
  for (const name of names) assert.ok(name in ICONS, name)
  assert.equal(new Set(names).size, names.length)
})

// 字形逐字取自 `@fortawesome/free-solid-svg-icons@5.15.4`（home 576×512 U+F015、music 512×512 U+F001、bell 448×512 U+F0F3、layer-group 512×512 U+F5FD）；
// 下面钉住 `svgPathData` 的 SHA-256（取包时当场算的读数，来源 `registry.npmmirror.com`）。
test('新加的四个图标与 FA 5.15.4 包内读数一致', () => {
  const expected = {
    home: [576, 'b0c9a6e122a9becb6e55908f11d29af5a527b71623b20fb5e3cac722760c3e8b'],
    music: [512, '13ce3bc198e03ca094d81b9476ce566d6237ae96ab4dee15f3f4ee7defb60aa9'],
    bell: [448, 'c701618a761e654d5f9d28b4543f71e1dcbe822e03bb8e7bb97d532e76d786e7'],
    'layer-group': [512, 'd1341504e9c461a486212409a1c6ba7b296b37d14e0207648e919902355c824f'],
  } as const
  for (const [name, [width, sha]] of Object.entries(expected)) {
    const glyph = ICONS[name as keyof typeof expected]
    assert.equal(glyph.width, width, name)
    assert.equal(glyph.height, 512, name)
    assert.equal(createHash('sha256').update(glyph.path).digest('hex'), sha, name)
  }
})

// 46d 2b（D235）：选歌页上的中文不回落到微软雅黑。
//
// 契约：选歌页上每一个带中文的文字节点，它的父元素实际由哪些平台字体画，都不含微软雅黑（YaHei）。
// 缘由：UA 给 button / input / select / textarea 的字族是 Arial（不含 CJK）。文字落进这些控件时，字族栈的第一项 Arial 截走了
// Noto Sans SC，中文只能落到系统回落（微软雅黑）。修法是这四类控件 `font-family: inherit`（`src/app.css`）。
// 判据读渲染结果，不读样式声明：每个带中文的文字节点的父元素，用 CDP `CSS.getPlatformFontsForNode` 读它实际由哪些字体画。
// 非空前提：选歌页上必须确实有带中文的文字节点，否则判据是空的，这个用例会假绿。
// 拔线：副本里把这四类控件的 `font-family: inherit` 改回 `revert`，这个用例必须红（拔线表见 46d 报告）。
import { test, expect } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'

test('选歌页：每个带中文的文字节点，它的父元素实际不由微软雅黑画（CDP 平台字体，按父元素读）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
  await page.getByTestId('beatmap-set').first().waitFor({ state: 'visible', timeout: 60_000 })
  await page.waitForTimeout(1200) // 字体与列表落定

  // 给每个带中文的文字节点的父元素打一个测试专用标记，只为让 CDP 能按 id 找到它；不改样式，也不改应用状态。
  const marked = await page.evaluate(() => {
    const isCjk = (c: number): boolean =>
      (c >= 0x3000 && c <= 0x303f) || (c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xff00 && c <= 0xffef)
    const out: { id: number; tag: string; text: string }[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let id = 0
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const s = node.textContent ?? ''
      let hasCjk = false
      for (const ch of s) {
        if (isCjk(ch.codePointAt(0) ?? 0)) {
          hasCjk = true
          break
        }
      }
      const parent = node.parentElement
      if (!hasCjk || !parent) continue
      if (!parent.hasAttribute('data-probe-id')) {
        id += 1
        parent.setAttribute('data-probe-id', String(id))
      }
      out.push({ id: Number(parent.getAttribute('data-probe-id')), tag: parent.tagName, text: s.trim().slice(0, 40) })
    }
    return out
  })
  expect(marked.length, '选歌页应有带中文的文字节点（否则判据为空）').toBeGreaterThan(0)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 })
  const yahei: string[] = []
  for (const m of marked) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-probe-id="${m.id}"]` })
    if (!nodeId) continue
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
    if (fonts.some((f: { familyName: string }) => /YaHei|雅黑/i.test(f.familyName))) yahei.push(`${m.tag}「${m.text}」`)
  }
  expect(yahei, '中文由微软雅黑画出的文字节点（控件的 UA 字族 Arial 截走了 Noto Sans SC）').toEqual([])
  expect(errors).toEqual([])
})

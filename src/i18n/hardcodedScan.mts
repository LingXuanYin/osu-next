// 33 段 A：硬编码中文字面量的扫描器（`hardcodedStrings.test.mts` 用，不进产物）。
//
// 查什么：源码里**写成字面量**的 CJK 字符（汉字、假名、谚文、CJK 标点与全角形式）——字符串、模板字符串、正则字面量，
// 以及 `.svelte` 的模板文字、属性值与 `<style>`。注释不算（TS 注释不是 AST 节点；Svelte 的 HTML 注释跳过；CSS 先剥块注释）。
// 查的是**源码文本**而不是求值结果：`'中'` 这种转义写法不算字面量（需要在代码里放一个 CJK 字符且不是界面文案时的出口，
// 如检测 CJK 的正则范围）。
//
// 做法：`.ts` 用 TypeScript 自己的解析器取字面量节点；`.svelte` 用 `svelte/compiler` 的 `parse`（modern AST）遍历
// `Text` / `Literal` / `TemplateElement` 节点，`<script>` 与模板表达式里的 JS 一视同仁。解析不过就抛错（带文件名），不吞。

import ts from 'typescript'
import { parse } from 'svelte/compiler'

/** 汉字（含扩展 A 与兼容区）、假名、谚文音节与字母、CJK 符号和标点、半角 / 全角形式。用转义写，免得本文件自己带 CJK。 */
const CJK = /[ᄀ-ᇿ　-ヿ㄰-㆏㐀-䶿一-鿿가-힯豈-﫿＀-￯]/

export interface CjkLiteral {
  readonly line: number
  /** 字面量的源码文本（截到 80 字符，给报错用）。 */
  readonly text: string
}

function lineOf(text: string, offset: number): number {
  let line = 1
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++
  return line
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 80 ? `${flat.slice(0, 80)}…` : flat
}

function scanTypeScript(text: string, fileName: string): CjkLiteral[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true)
  const found: CjkLiteral[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      node.kind === ts.SyntaxKind.RegularExpressionLiteral
    ) {
      const raw = node.getText(source)
      if (CJK.test(raw)) found.push({ line: lineOf(text, node.getStart(source)), text: clip(raw) })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

interface AstNode {
  readonly type?: string
  readonly start?: number
  readonly data?: string
  readonly raw?: string
  readonly value?: unknown
  readonly [key: string]: unknown
}

function walkSvelte(node: unknown, text: string, found: CjkLiteral[]): void {
  if (node === null || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walkSvelte(child, text, found)
    return
  }
  const n = node as AstNode
  if (n.type === 'Comment') return
  const at = typeof n.start === 'number' ? n.start : 0
  if (n.type === 'Text' && typeof n.data === 'string' && CJK.test(n.data)) {
    found.push({ line: lineOf(text, at), text: clip(n.data) })
  } else if (n.type === 'Literal' && typeof n.raw === 'string' && CJK.test(n.raw)) {
    found.push({ line: lineOf(text, at), text: clip(n.raw) })
  } else if (n.type === 'TemplateElement') {
    const raw = (n.value as { raw?: string } | undefined)?.raw
    if (typeof raw === 'string' && CJK.test(raw)) found.push({ line: lineOf(text, at), text: clip(raw) })
  }
  for (const [key, child] of Object.entries(n)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'range') continue
    walkSvelte(child, text, found)
  }
}

interface SvelteRoot {
  readonly fragment: unknown
  readonly instance: { readonly content: unknown } | null
  readonly module: { readonly content: unknown } | null
  readonly css: { readonly content: { readonly start: number; readonly end: number } } | null
}

function scanSvelte(text: string, fileName: string): CjkLiteral[] {
  let root: SvelteRoot
  try {
    root = parse(text, { modern: true, filename: fileName }) as unknown as SvelteRoot
  } catch (error) {
    throw new Error(`hardcodedScan: ${fileName} 解析失败：${(error as Error).message}`)
  }
  const found: CjkLiteral[] = []
  walkSvelte(root.fragment, text, found)
  walkSvelte(root.instance?.content, text, found)
  walkSvelte(root.module?.content, text, found)
  if (root.css !== null) {
    const { start, end } = root.css.content
    const style = text.slice(start, end)
    const stripped = style.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    for (const [index, line] of stripped.split('\n').entries()) {
      if (CJK.test(line)) found.push({ line: lineOf(text, start) + index, text: clip(line) })
    }
  }
  return found.sort((a, b) => a.line - b.line)
}

/** 一个源文件里写成字面量的 CJK 文字；`.svelte` 与 `.ts` 之外的扩展名不扫。 */
export function findCjkLiterals(fileName: string, text: string): CjkLiteral[] {
  if (fileName.endsWith('.svelte')) return scanSvelte(text, fileName)
  if (fileName.endsWith('.ts')) return scanTypeScript(text, fileName)
  return []
}

// 悬空 Promise 检查（10c，DEBTS D356）。
//
// 查什么：返回 Promise（或任何 thenable）、却没人接的调用。仓库里没有 eslint，`tsc` 与 `svelte-check` 都不报这一类；
// 这样的调用一旦拒绝，就是页面上的未处理拒绝（pageerror）。10b 修复轮 2d 只普查了带 `void` 前缀的「发出去不等」，
// 这里补上没有 `void` 的那一半，并让它成为检查链的一部分。
//
// 判据（照 typescript-eslint 的 no-floating-promises，再加本仓的一条）：
//   表达式语句里，类型是 Promise 或 thenable 的表达式，下列写法算「接住」，其余一律报：
//     - `await x`、`void x`；
//     - `x.catch(h)`（至少一个参数）、`x.then(a, b)`（两个参数）——`.then(f)` 单参**不算**：f 抛错时仍是未处理的拒绝；
//     - `x.catch(h).finally(g)`：`.finally` 看它的接收者，接收者接住了就算接住；
//     - 赋值、`return`、作为实参传出去（这些根本不是表达式语句）。
//   条件 `a ? p() : q()`、逻辑 `a && p()`、`a ?? p()`、逗号表达式：逐个分支查。
//   模板里的事件处理器（`onclick={…}`、`on:click={…}`）：处理器是函数，DOM 丢弃它的返回值，所以
//     - `async` 的处理器、箭头函数表达式体是未接住的 Promise 调用、`return` 一个未接住的 Promise、
//       `onclick={f}` 里 f 的返回类型是 Promise，都算没人接。
//
// 做法：
//   .ts / .mts   —— 用 TypeScript 编译器 API 建 Program（选项取自 tsconfig.app.json；.mts 取自 tsconfig.unit.json，
//                   因为 app 配置的 `types` 里没有 node），逐个表达式语句问类型检查器。
//   .svelte      —— 用 `svelte/compiler` 的 parse 取出实例脚本与模块脚本，生成一份「虚拟 .ts」交给同一个 Program：
//                   脚本内容原位保留（脚本之外的字符换成空格，换行保留），所以脚本里的 行:列 与原文件逐字符一致；
//                   模板里的事件处理器、{#each}/{#if}/{#await}/{#snippet}/{@const} 的作用域被镜像成一段嵌套的 TS，
//                   接在虚拟文件末尾，每一段表达式文字都带着它在原文件里的起点，报出来的位置据此映射回原文件。
//                   `import … from './X.svelte'` 解析到对方的虚拟文件，所以跨组件的类型也通。
//                   这一步不经过 svelte2tsx（它只被 svelte-check 打包在内部，不是可 import 的包）；
//                   票面写的「svelte2tsx」是实现办法，要的是「行号映射回原文件」，这里换了办法，达到同一件事。
//   豁免         —— 被报的那一行或上一行带 `// floating-ok: <理由>`（模板里也可用 `<!-- floating-ok: <理由> -->`）。理由必须非空。
//
// 用法：
//   node tools/check-floating-promises.mjs              扫 src/，有发现退出 1
//   node tools/check-floating-promises.mjs --fixtures   只跑 tools/fixtures/floating-promises/，逐条比对期望（`// expect: floating` / `// expect: ok`）
//   选项：--fixtures-dir <目录>（换夹具目录）  --root <目录>（换掉 src/，在 src 的副本上做拔线变异）  --verbose（打印耗时、类型未解析的调用）  --diag（打印 .svelte 虚拟文件的语义诊断，调镜像用）
//   --misused（另扫一类：把返回 Promise 的函数作为实参传给期望 void 返回的形参，如 `setTimeout(async () => …)`、`addEventListener('x', async …)`；
//              同样是没人接的 Promise，但不在票面范围内，默认不扫、不计入退出码以外的任何东西）
//
// 输出：每条一行 `file:line:col  调用文本  被调函数的声明位置`，最后一行总数；有发现退出 1，没有退出 0。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { parse } from 'svelte/compiler'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const FLAG = (name) => argv.includes(name)
const OPT = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const FIXTURES = FLAG('--fixtures')
const VERBOSE = FLAG('--verbose')
const DIAG = FLAG('--diag')
const MISUSED = FLAG('--misused') || FLAG('--fixtures')
// --root <目录>：换掉默认的 src/（拔线变异在 src 的副本上做，目录必须在仓库里，类型解析才找得到 node_modules）。
const CUSTOM_ROOT = OPT('--root')
const SCAN_DIR = FIXTURES
  ? path.resolve(ROOT, OPT('--fixtures-dir') ?? 'tools/fixtures/floating-promises')
  : path.resolve(ROOT, CUSTOM_ROOT ?? 'src')
const MARKER = /(?:\/\/|\/\*|<!--)\s*floating-ok:\s*\S/
const VSUFFIX = '.__v.ts'
const FIRE_AND_FORGET_FIRST = new Set(['setTimeout', 'setInterval', 'queueMicrotask', 'requestAnimationFrame', 'requestIdleCallback'])

const norm = (p) => p.split(path.sep).join('/')
const rel = (p) => {
  const n = norm(p)
  const i = n.lastIndexOf('/node_modules/')
  if (i >= 0) return n.slice(i + 1)
  const r = norm(path.relative(ROOT, p))
  return r
}
const t0 = Date.now()
const logv = (...a) => {
  if (VERBOSE) console.error('#', ...a)
}

// ───────────────────────────── 收集文件 ─────────────────────────────

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.tmp') continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

const allFiles = walk(SCAN_DIR).sort()
const isDts = (f) => f.endsWith('.d.ts') || f.endsWith('.d.mts')
const tsFiles = allFiles.filter((f) => f.endsWith('.ts') && !isDts(f))
const dtsFiles = allFiles.filter((f) => isDts(f))
const mtsFiles = allFiles.filter((f) => f.endsWith('.mts') && !f.endsWith('.test.mts') && !isDts(f))
const svelteFiles = allFiles.filter((f) => f.endsWith('.svelte'))

// ───────────────────────────── .svelte → 虚拟 .ts ─────────────────────────────

const RUNES = new Set(['state', 'derived', 'effect', 'props', 'bindable', 'inspect', 'host'])

function lineStarts(text) {
  const out = [0]
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 10) out.push(i + 1)
    else if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) i++
      out.push(i + 1)
    }
  }
  return out
}
function lineColOf(starts, pos) {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= pos) lo = mid
    else hi = mid - 1
  }
  return { line: lo + 1, col: pos - starts[lo] + 1 }
}

/** 一个 .svelte 的虚拟 TS：`text` 是虚拟源码，`pieces` 是模板镜像里「原样抄自原文件」的片段（虚拟起点、长度、原文件起点）。 */
function buildSvelteVirtual(file, source) {
  const ast = parse(source, { modern: true, filename: file })
  const keeps = []
  for (const s of [ast.module, ast.instance]) if (s) keeps.push([s.content.start, s.content.end])
  keeps.sort((a, b) => a[0] - b[0])
  const mask = (t) => t.replace(/[^\r\n]/g, ' ')
  let masked = ''
  let last = 0
  for (const [s, e] of keeps) {
    masked += mask(source.slice(last, s)) + source.slice(s, e)
    last = e
  }
  masked += mask(source.slice(last))

  /** @type {{text:string, src?:number}[]} */
  const parts = []
  const t = (text) => parts.push({ text })
  const s = (start, end) => parts.push({ text: source.slice(start, end), src: start })

  const attrOwnerType = (n) => {
    switch (n.type) {
      case 'RegularElement':
        return /^[a-z][a-z0-9]*$/.test(n.name) ? `__El<${JSON.stringify(n.name)}>` : 'any'
      case 'SvelteWindow':
        return '__SWA'
      case 'SvelteDocument':
        return '__SDA'
      case 'SvelteBody':
        return `__El<"body">`
      default:
        return 'any'
    }
  }
  const isElementLike = (n) =>
    n.type === 'RegularElement' || n.type === 'SvelteWindow' || n.type === 'SvelteDocument' || n.type === 'SvelteBody'

  const emitHandlers = (n) => {
    if (!Array.isArray(n.attributes)) return
    const owner = attrOwnerType(n)
    const elementLike = isElementLike(n)
    for (const a of n.attributes) {
      let expr = null
      let name = null
      if (
        a.type === 'Attribute' &&
        // 组件的 prop 不限 `on*`：`<Foo confirm={async () => …}>` 一样把函数交给对方、对方可能把返回值丢掉。
        // 值不是函数的 prop 过不了后面的「返回类型是 Promise」检查，不会报。
        (elementLike ? /^on[a-z]+$/.test(a.name) : true) &&
        a.value &&
        a.value !== true &&
        !Array.isArray(a.value) &&
        a.value.type === 'ExpressionTag'
      ) {
        expr = a.value.expression
        name = a.name
      } else if (a.type === 'OnDirective' && a.expression) {
        expr = a.expression
        name = `on${a.name}`
      }
      // `bind:x={y}` 在模板里会改 y。镜像里补一句自赋值，让类型检查器知道 y 在别处被写过——否则
      // `let el: HTMLElement | null = null` 只靠 `bind:this` 赋值时会被窄化成 null，后面的 `el?.f()` 成了 never 上的调用。
      if (a.type === 'BindDirective' && a.expression && (a.expression.type === 'Identifier' || a.expression.type === 'MemberExpression')) {
        s(a.expression.start, a.expression.end)
        t(' = ')
        s(a.expression.start, a.expression.end)
        t(' as any;\n')
        continue
      }
      if (!expr) continue
      const label = `${elementLike ? 'elem' : 'comp'}:${n.name ?? n.type}.${a.name}`
      // 组件的 prop：取子组件默认导出里声明的 prop 类型当上下文类型（取不到就是 any）。
      const ctx = elementLike
        ? `__Ev<${owner}, ${JSON.stringify(name)}>`
        : /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(n.name ?? '')
          ? `__Prop<typeof ${n.name}, ${JSON.stringify(a.name)}>`
          : 'any'
      t(`__h<${ctx}>(`)
      s(expr.start, expr.end)
      t(`, ${JSON.stringify(label)});\n`)
    }
  }

  const walkFragment = (frag) => {
    if (frag) for (const n of frag.nodes) walkNode(n)
  }
  const walkNode = (n) => {
    switch (n.type) {
      case 'IfBlock':
        t('if (')
        s(n.test.start, n.test.end)
        t(') {\n')
        walkFragment(n.consequent)
        t('}\n')
        if (n.alternate) {
          t('else {\n')
          walkFragment(n.alternate)
          t('}\n')
        }
        return
      case 'EachBlock':
        t('for (const ')
        if (n.context) s(n.context.start, n.context.end)
        else t('__unused')
        t(' of __iter(')
        s(n.expression.start, n.expression.end)
        t(')) {\n')
        if (n.index) t(`const ${n.index}: number = 0;\n`)
        walkFragment(n.body)
        t('}\n')
        if (n.fallback) {
          t('{\n')
          walkFragment(n.fallback)
          t('}\n')
        }
        return
      case 'AwaitBlock':
        t('{\n')
        walkFragment(n.pending)
        t('}\n')
        if (n.then) {
          t('{\n')
          if (n.value) {
            t('const ')
            s(n.value.start, n.value.end)
            t(' = await (')
            s(n.expression.start, n.expression.end)
            t(');\n')
          }
          walkFragment(n.then)
          t('}\n')
        }
        if (n.catch) {
          t('{\n')
          if (n.error) {
            t('const ')
            s(n.error.start, n.error.end)
            t(': any = undefined as any;\n')
          }
          walkFragment(n.catch)
          t('}\n')
        }
        return
      case 'KeyBlock':
        t('{\n')
        walkFragment(n.fragment)
        t('}\n')
        return
      case 'SnippetBlock': {
        const ps = n.parameters ?? []
        t(`const ${n.expression.name} = (`)
        if (ps.length > 0) s(ps[0].start, ps[ps.length - 1].end)
        t(') => {\n')
        walkFragment(n.body)
        t('};\n')
        return
      }
      case 'ConstTag':
        s(n.declaration.start, n.declaration.end)
        t(';\n')
        return
      default:
        if (n.fragment) {
          emitHandlers(n)
          t('{\n')
          walkFragment(n.fragment)
          t('}\n')
        }
    }
  }
  walkFragment(ast.fragment)

  // 组件的默认导出：prop 类型取自 `let {…}: <类型> = $props()` 的标注，实例导出（`export function f`）进第二个类型参数——
  // 父组件里 `bind:this` 拿到的实例、`<Child onX={…}>` 的上下文类型都靠它。
  let propsTypeText = 'any'
  const exportMembers = []
  for (const st of ast.instance?.content.body ?? []) {
    if (st.type === 'VariableDeclaration') {
      for (const d of st.declarations) {
        const ta = d.id?.typeAnnotation?.typeAnnotation
        if (ta && d.init?.type === 'CallExpression' && d.init.callee.type === 'Identifier' && d.init.callee.name === '$props') propsTypeText = source.slice(ta.start, ta.end)
      }
    } else if (st.type === 'ExportNamedDeclaration') {
      const d = st.declaration
      if (d?.type === 'FunctionDeclaration' && d.id) exportMembers.push([d.id.name, d.id.name])
      else if (d?.type === 'VariableDeclaration') for (const x of d.declarations) if (x.id.type === 'Identifier') exportMembers.push([x.id.name, x.id.name])
      if (!st.source) for (const sp of st.specifiers ?? []) exportMembers.push([sp.exported.name ?? sp.exported.value, sp.local.name])
    }
  }
  const exportsType = `{ ${exportMembers.map(([e, l]) => `${JSON.stringify(e)}: typeof ${l}`).join('; ')} }`

  // `$store` 自动订阅：脚本里出现 `$name`（不是符文）就声明成 any，免得类型检查器把整条表达式当成未定义。
  const dollar = new Set()
  const scanDollar = (txt) => {
    for (const m of txt.matchAll(/(?<![\w$])\$([A-Za-z_]\w*)/g)) if (!RUNES.has(m[1])) dollar.add('$' + m[1])
  }
  scanDollar(masked)
  for (const p of parts) scanDollar(p.text)

  const header =
    '\n// ---- 虚拟文件：模板镜像（check-floating-promises.mjs）----\n' +
    `import type { SvelteHTMLElements as __SHE, HTMLAttributes as __HA, SvelteWindowAttributes as __SWA, SvelteDocumentAttributes as __SDA } from 'svelte/elements';\n` +
    'type __El<K extends string> = K extends keyof __SHE ? __SHE[K] : __HA<any>;\n' +
    'type __Ev<T, K extends string> = K extends keyof T ? NonNullable<T[K]> : any;\n' +
    `type __Prop<C, K extends string> = C extends import('svelte').Component<infer P extends Record<string, any>, any, any> ? (K extends keyof P ? NonNullable<P[K]> : any) : any;\n` +
    'type __SV<S> = S extends { subscribe(run: (value: infer V) => any, ...rest: any[]): any } ? V : any;\n' +
    // 返回 void：镜像里的 `__h(…)` 语句本身不是「丢掉的 Promise」，免得它被表达式语句检查当成发现。
    'declare function __h<T>(handler: T, label: string): void;\n' +
    'declare function __iter<T>(x: Iterable<T> | ArrayLike<T> | null | undefined): Iterable<T>;\n' +
    [...dollar].map((d) => `declare var ${d}: __SV<typeof ${d.slice(1)}>;\n`).join('') +
    `export default null as unknown as import('svelte').Component<${propsTypeText}, ${exportsType}>;\n` +
    'async function __template() {\n'
  let text = masked + header
  const pieces = []
  for (const p of parts) {
    if (p.src !== undefined) pieces.push({ v: text.length, len: p.text.length, src: p.src })
    text += p.text
  }
  text += '}\n'
  return { text, pieces, maskedLength: masked.length }
}

// ───────────────────────────── 文件登记（虚拟名 ↔ 原文件） ─────────────────────────────

/** @type {Map<string, {display:string, kind:'ts'|'svelte', starts:number[], text:string, virt?:ReturnType<typeof buildSvelteVirtual>}>} */
const registry = new Map()
const virtualFiles = new Map() // 虚拟文件名 → 源码
const sourceLines = new Map() // display → 原文件按行拆开

for (const f of svelteFiles) {
  const source = fs.readFileSync(f, 'utf8')
  const virt = buildSvelteVirtual(f, source)
  const vname = norm(f) + VSUFFIX
  virtualFiles.set(vname, virt.text)
  registry.set(vname, { display: rel(f), kind: 'svelte', starts: lineStarts(source), text: source, virt })
}
for (const f of [...tsFiles, ...mtsFiles]) {
  const text = fs.readFileSync(f, 'utf8')
  registry.set(norm(f), { display: rel(f), kind: 'ts', starts: lineStarts(text), text })
}
logv('文件：ts', tsFiles.length, 'mts', mtsFiles.length, 'svelte', svelteFiles.length, '用时', Date.now() - t0, 'ms')

/** 虚拟文件里的位置 → 原文件位置；落在生成的胶水代码里时返回 undefined。 */
function mapPos(info, pos) {
  if (info.kind !== 'svelte') return pos
  const v = info.virt
  if (pos < v.maskedLength) return pos
  let lo = 0
  let hi = v.pieces.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const p = v.pieces[mid]
    if (pos < p.v) hi = mid - 1
    else if (pos >= p.v + p.len) lo = mid + 1
    else return p.src + (pos - p.v)
  }
  return undefined
}

// ───────────────────────────── Program ─────────────────────────────

function readConfig(name) {
  const cfgPath = path.join(ROOT, name)
  const parsed = ts.getParsedCommandLineOfConfigFile(
    cfgPath,
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n')) } },
  )
  return parsed
}

function createHost(options) {
  const host = ts.createCompilerHost(options, true)
  const origGet = host.getSourceFile.bind(host)
  const origExists = host.fileExists.bind(host)
  const origRead = host.readFile.bind(host)
  host.fileExists = (f) => virtualFiles.has(norm(f)) || origExists(f)
  host.readFile = (f) => virtualFiles.get(norm(f)) ?? origRead(f)
  host.getSourceFile = (f, lang, onErr, create) => {
    const v = virtualFiles.get(norm(f))
    if (v !== undefined) return ts.createSourceFile(f, v, lang, true, ts.ScriptKind.TS)
    return origGet(f, lang, onErr, create)
  }
  const cache = ts.createModuleResolutionCache(ROOT, (x) => x, options)
  host.resolveModuleNameLiterals = (literals, containingFile, redirected, opts, containingSourceFile) =>
    literals.map((lit) => {
      const name = lit.text
      if (name.endsWith('.svelte') && name.startsWith('.')) {
        const base = containingFile.endsWith(VSUFFIX) ? containingFile.slice(0, -VSUFFIX.length) : containingFile
        const abs = norm(path.resolve(path.dirname(base), name))
        const v = abs + VSUFFIX
        if (virtualFiles.has(v)) return { resolvedModule: { resolvedFileName: v, extension: ts.Extension.Ts, isExternalLibraryImport: false } }
      }
      const mode = containingSourceFile ? ts.getModeForUsageLocation(containingSourceFile, lit, opts) : undefined
      return ts.resolveModuleName(name, containingFile, opts, host, cache, redirected, mode)
    })
  return host
}

function makeProgram(options, roots) {
  return ts.createProgram({ rootNames: roots, options: { ...options, noEmit: true }, host: createHost(options) })
}

const appCfg = readConfig('tsconfig.app.json')
const unitCfg = readConfig('tsconfig.unit.json')
const appRoots = FIXTURES || CUSTOM_ROOT ? [...tsFiles, ...dtsFiles] : appCfg.fileNames.filter((f) => !f.endsWith('.test.mts'))
const programA = makeProgram(appCfg.options, [...appRoots.map(norm), ...[...virtualFiles.keys()]])
logv('Program A 建好', Date.now() - t0, 'ms')
const programB = mtsFiles.length > 0 ? makeProgram(unitCfg.options, mtsFiles.map(norm)) : undefined
if (programB) logv('Program B 建好', Date.now() - t0, 'ms')

// ───────────────────────────── 检查 ─────────────────────────────

const findings = []
const stats = { stmts: 0, awaited: 0, voidThenable: 0, voidOther: 0, floating: 0, handledChain: 0, propAcceptsPromise: 0 }
const unknownCalls = []
const misused = []
let unmappedInternal = 0

function unwrap(e) {
  for (;;) {
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression
    else return e
  }
}
const oneLine = (s, max = 110) => {
  const x = s.replace(/\s+/g, ' ').trim()
  return x.length > max ? x.slice(0, max - 1) + '…' : x
}

function analyze(program, filter) {
  const checker = program.getTypeChecker()

  const isThenable = (type, at) => {
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return false
    if (type.isUnionOrIntersection()) return type.types.some((x) => isThenable(x, at))
    const apparent = checker.getApparentType(type)
    const then = apparent.getProperty('then')
    if (!then) return false
    return checker.getTypeOfSymbolAtLocation(then, at).getCallSignatures().length > 0
  }

  /** 表达式语句里（或处理器返回值里）没人接的那个子表达式；接住了返回 undefined。 */
  const findUnhandled = (expr) => {
    const e = unwrap(expr)
    if (ts.isAwaitExpression(e) || ts.isVoidExpression(e)) return undefined
    if (ts.isConditionalExpression(e)) return findUnhandled(e.whenTrue) ?? findUnhandled(e.whenFalse)
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind
      if (k === ts.SyntaxKind.AmpersandAmpersandToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken || k === ts.SyntaxKind.CommaToken)
        return findUnhandled(e.left) ?? findUnhandled(e.right)
      return undefined
    }
    const eType = checker.getTypeAtLocation(e)
    if (!isThenable(eType, e)) {
      // `rows.map((r) => r.save())` 这类：整个数组被丢掉，里面每个 Promise 都没人接。
      if (checker.isArrayType(eType) && checker.getTypeArguments(eType).some((a) => isThenable(a, e))) return e
      return undefined
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
      const name = e.expression.name.text
      const args = e.arguments
      const isNullish = (a) => (a.kind === ts.SyntaxKind.NullKeyword) || (ts.isIdentifier(a) && a.text === 'undefined')
      if (name === 'catch' && args.length >= 1 && !isNullish(args[0])) return undefined
      if (name === 'then' && args.length >= 2 && !isNullish(args[1])) return undefined
      if (name === 'finally') return findUnhandled(e.expression.expression) === undefined ? undefined : e
    }
    return e
  }

  const declOf = (e) => {
    // 沿 .then/.catch/.finally 链往接收者走，找第一个声明在本仓里的被调函数；都在库里就取最先找到的那个。
    let cur = unwrap(e)
    let first
    for (let guard = 0; guard < 12; guard++) {
      if (ts.isAwaitExpression(cur) || ts.isVoidExpression(cur)) break
      if (ts.isCallExpression(cur)) {
        let decl
        try {
          decl = checker.getResolvedSignature(cur)?.declaration
        } catch {
          decl = undefined
        }
        if (decl && !ts.isJSDocSignature(decl)) {
          const loc = declLoc(decl)
          if (!loc.startsWith('node_modules/')) return loc
          first ??= loc
        }
        if (ts.isPropertyAccessExpression(cur.expression) && ['then', 'catch', 'finally'].includes(cur.expression.name.text)) {
          cur = unwrap(cur.expression.expression)
          continue
        }
      }
      break
    }
    return first ?? '(未解析)'
  }
  const symbolDecl = (e) => {
    let sym = checker.getSymbolAtLocation(e)
    if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym)
    const d = sym?.declarations?.[0]
    return d ? declLoc(d) : '(未解析)'
  }
  const declLoc = (decl) => {
    let d = decl
    if ((ts.isArrowFunction(d) || ts.isFunctionExpression(d)) && d.parent && (ts.isVariableDeclaration(d.parent) || ts.isPropertyAssignment(d.parent) || ts.isPropertyDeclaration(d.parent))) d = d.parent
    const sf = d.getSourceFile()
    const target = d.name ?? d
    return whereIn(sf, target.getStart(sf))
  }
  const whereIn = (sf, pos) => {
    const info = registry.get(norm(sf.fileName))
    if (!info) {
      const { line, character } = sf.getLineAndCharacterOfPosition(pos)
      return `${rel(sf.fileName)}:${line + 1}:${character + 1}`
    }
    const op = mapPos(info, pos)
    if (op === undefined) return `${info.display}:(模板镜像)`
    const { line, col } = lineColOf(info.starts, op)
    return `${info.display}:${line}:${col}`
  }

  const report = (sf, node, textOverride, calleeLoc, tag, sink = findings) => {
    const info = registry.get(norm(sf.fileName))
    const start = node.getStart(sf)
    const op = mapPos(info, start)
    if (op === undefined) {
      unmappedInternal++
      sink.push({ file: info.display, line: 0, col: 0, text: `（内部错误：位置落在镜像胶水里）${oneLine(node.getText(sf))}`, decl: calleeLoc, exempt: false })
      return
    }
    const { line, col } = lineColOf(info.starts, op)
    let text = textOverride
    if (text === undefined) {
      const oe = mapPos(info, node.getEnd() - 1)
      text = oe !== undefined && oe >= op ? info.text.slice(op, oe + 1) : node.getText(sf)
    }
    // 豁免：这一行或上一行带 floating-ok: 理由
    let lines = sourceLines.get(info.display)
    if (!lines) {
      lines = info.text.split(/\r\n|\r|\n/)
      sourceLines.set(info.display, lines)
    }
    const exempt = MARKER.test(lines[line - 1] ?? '') || MARKER.test(lines[line - 2] ?? '')
    sink.push({ file: info.display, line, col, text: (tag ? `${tag} ` : '') + oneLine(text), decl: calleeLoc, exempt })
  }

  const funcReturnsThenable = (type, at) => {
    const types = type.isUnion() ? type.types : [type]
    return types.some((t) => t.getCallSignatures().some((sig) => isThenable(sig.getReturnType(), at)))
  }

  const returnsOf = (fn, out = []) => {
    const visit = (n) => {
      if (n !== fn && ts.isFunctionLike(n)) return
      if (ts.isReturnStatement(n) && n.expression) out.push(n.expression)
      ts.forEachChild(n, visit)
    }
    if (fn.body && ts.isBlock(fn.body)) ts.forEachChild(fn.body, visit)
    return out
  }

  /** 一个「会被别人调用、返回值被丢掉」的函数值（事件处理器、传给 void 形参的回调）：它返回的 Promise 里没人接的那几处。 */
  const unhandledReturns = (arg) => {
    const out = []
    if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) {
      if (arg.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
        out.push({ node: arg, decl: '(async 函数本身)', tag: 'async' })
      } else if (ts.isArrowFunction(arg) && !ts.isBlock(arg.body)) {
        const bad = findUnhandled(arg.body)
        if (bad) out.push({ node: bad, decl: declOf(bad) })
      } else {
        for (const r of returnsOf(arg)) {
          const bad = findUnhandled(r)
          if (bad) out.push({ node: bad, decl: declOf(bad), tag: 'return' })
        }
      }
      return out
    }
    if (funcReturnsThenable(checker.getTypeAtLocation(arg), arg)) out.push({ node: arg, decl: symbolDecl(arg) })
    return out
  }

  const checkHandler = (sf, call) => {
    const label = ts.isStringLiteral(call.arguments[1]) ? call.arguments[1].text : '?'
    const [kind, rest] = label.split(':')
    const tag = `[${kind === 'comp' ? '组件 prop' : '事件处理器'} ${rest}]`
    const arg = unwrap(call.arguments[0])
    // 接收方（组件的 prop）声明了返回 Promise：Promise 交给接收方，接不接由它自己的调用点去查（它那里的 `onX()` 是表达式语句）。
    // DOM 事件处理器的返回类型是 any，不会走到这里。
    const tArg = call.typeArguments?.[0]
    if (tArg) {
      const T = checker.getTypeFromTypeNode(tArg)
      const members = T.isUnion() ? T.types : [T]
      if (members.some((m) => m.getCallSignatures().some((sig) => isThenable(sig.getReturnType(), call)))) {
        stats.propAcceptsPromise++
        return
      }
    }
    for (const u of unhandledReturns(arg)) report(sf, u.node, undefined, u.decl, u.tag ? `${tag} ${u.tag}` : tag)
  }

  // --misused：把返回 Promise 的函数当实参传给期望 void 返回的形参（`setTimeout(async () => …)`、`addEventListener('x', handler)`）。
  const checkMisused = (sf, call) => {
    // `.then(cb)`/`.catch(cb)`/`.finally(cb)`：回调返回的 Promise 会被链接起来，不是丢掉。
    if (ts.isPropertyAccessExpression(call.expression) && ['then', 'catch', 'finally'].includes(call.expression.name.text)) return
    const sig = checker.getResolvedSignature(call)
    if (!sig) return
    const args = call.arguments ?? []
    for (let i = 0; i < args.length; i++) {
      const arg = unwrap(args[i])
      const pt = i < sig.parameters.length ? checker.getTypeOfSymbolAtLocation(sig.parameters[i], call) : undefined
      if (!pt) continue
      const ptypes = pt.isUnion() ? pt.types : [pt]
      const isVoidish = (t) => (t.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0 || (t.isUnion() && t.types.some(isVoidish))
      const voidExpected = ptypes.some((p) => p.getCallSignatures().some((s) => isVoidish(s.getReturnType())))
      // lib.dom 的定时器与带类型的 addEventListener 重载把回调写成 `Function` / `=> any`，类型上看不出「返回值会被丢掉」，按名字补上。
      const calleeName = ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : ts.isIdentifier(call.expression) ? call.expression.text : ''
      const dropsReturn = i === 0 ? FIRE_AND_FORGET_FIRST.has(calleeName) : i === 1 && calleeName === 'addEventListener'
      if (!voidExpected && !dropsReturn) continue
      for (const u of unhandledReturns(arg)) report(sf, u.node, undefined, u.decl, `[传给 ${oneLine(call.expression.getText(sf), 40)} 的第 ${i + 1} 个实参${u.tag ? ' ' + u.tag : ''}]`, misused)
    }
  }

  const visit = (sf) => (node) => {
    if (ts.isExpressionStatement(node)) {
      const bad = findUnhandled(node.expression)
      if (VERBOSE) {
        // 自检用的统计：确认类型检查器真的把语句分出了 await / void / 接住 / 没接住几类，而不是整体退化成 any。
        const e0 = unwrap(node.expression)
        stats.stmts++
        if (ts.isAwaitExpression(e0)) stats.awaited++
        else if (ts.isVoidExpression(e0)) isThenable(checker.getTypeAtLocation(unwrap(e0.expression)), e0) ? stats.voidThenable++ : stats.voidOther++
        else if (bad) stats.floating++
        else if (isThenable(checker.getTypeAtLocation(e0), e0)) stats.handledChain++
      }
      if (bad) report(sf, bad, undefined, declOf(bad))
      else if (VERBOSE) {
        const e = unwrap(node.expression)
        if (ts.isCallExpression(e) && checker.getTypeAtLocation(e).flags & ts.TypeFlags.Any) {
          const info = registry.get(norm(sf.fileName))
          const op = mapPos(info, e.getStart(sf))
          if (op !== undefined) {
            const { line, col } = lineColOf(info.starts, op)
            unknownCalls.push(`${info.display}:${line}:${col}  ${oneLine(e.getText(sf), 80)}`)
          }
        }
      }
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === '__h' && registry.get(norm(sf.fileName))?.kind === 'svelte') {
      checkHandler(sf, node)
    }
    if (MISUSED && (ts.isCallExpression(node) || ts.isNewExpression(node)) && !(ts.isIdentifier(node.expression) && node.expression.text === '__h')) checkMisused(sf, node)
    ts.forEachChild(node, visit(sf))
  }

  for (const sf of program.getSourceFiles()) {
    const name = norm(sf.fileName)
    if (!filter(name)) continue
    ts.forEachChild(sf, visit(sf))
  }
  return checker
}

const scanned = (name) => registry.has(name)
analyze(programA, (n) => scanned(n) && (n.endsWith('.ts') || n.endsWith('.svelte' + VSUFFIX)) && !n.endsWith('.mts'))
if (programB) {
  const mtsSet = new Set(mtsFiles.map(norm))
  analyze(programB, (n) => mtsSet.has(n))
}
logv('检查完', Date.now() - t0, 'ms')

if (DIAG) {
  const sfs = programA.getSourceFiles().filter((sf) => sf.fileName.endsWith('.svelte' + VSUFFIX))
  let total = 0
  const byCode = new Map()
  for (const sf of sfs) {
    const info = registry.get(norm(sf.fileName))
    for (const d of programA.getSemanticDiagnostics(sf)) {
      // 镜像里 `__h<上下文类型>(值)` 的「值不符合上下文类型」是预期的（非函数的 prop 也走这里，只为拿上下文类型），不算诊断。
      if (d.code === 2345 && d.start !== undefined && sf.text.slice(sf.getLineStarts()[sf.getLineAndCharacterOfPosition(d.start).line], d.start).includes('__h<')) continue
      total++
      byCode.set(d.code, (byCode.get(d.code) ?? 0) + 1)
      const op = d.start === undefined ? undefined : mapPos(info, d.start)
      const where = op === undefined ? '(镜像)' : (({ line, col }) => `${line}:${col}`)(lineColOf(info.starts, op))
      console.error(`# diag ${info.display}:${where} TS${d.code} ${oneLine(ts.flattenDiagnosticMessageText(d.messageText, ' '), 140)}`)
    }
  }
  console.error(`# diag 合计 ${total}（虚拟 .svelte 文件 ${sfs.length} 个）；按码：`, JSON.stringify([...byCode.entries()]))
  // 同一份 Program 对 .ts 的语义诊断：应与 `tsc -p tsconfig.app.json` 一致（干净）；有错说明类型解析在某处断了，那一带的调用会被当成 any 漏掉。
  let tsDiag = 0
  for (const sf of programA.getSourceFiles()) if (registry.get(norm(sf.fileName))?.kind === 'ts') tsDiag += programA.getSemanticDiagnostics(sf).length
  console.error(`# diag .ts 语义诊断（Program A）：${tsDiag}`)
}

// ───────────────────────────── 输出 ─────────────────────────────

const byPos = (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.col - b.col)
const fmt = (f) => `${f.file}:${f.line}:${f.col}  ${f.text}  ${f.decl}`

if (VERBOSE) {
  console.error('#', `类型是 any 的调用语句（可能藏着 Promise，查不出来）：${unknownCalls.length}`)
  for (const l of unknownCalls.slice(0, 80)) console.error('#   ', l)
  console.error('#', '表达式语句统计', JSON.stringify(stats))
  console.error('#', `用时 ${Date.now() - t0} ms`)
}

if (MISUSED && !FIXTURES) {
  const live = misused.filter((m) => !m.exempt).sort(byPos)
  console.log(`--- misused（返回 Promise 的回调传给期望 void 的形参）：${live.length} 处（另有 ${misused.length - live.length} 处带豁免）`)
  for (const m of live) console.log(fmt(m))
  console.log('---')
}

if (FIXTURES) {
  // 夹具：每个 `expect: floating` / `expect: ok` 标记所在行逐条比对。
  const expectations = []
  for (const info of registry.values()) {
    if (info.kind === 'svelte' && !info.display.endsWith('.svelte')) continue
    const lines = info.text.split(/\r\n|\r|\n/)
    lines.forEach((l, i) => {
      const m = /expect:\s*(floating|misused|ok)\b/.exec(l)
      if (m) expectations.push({ file: info.display, line: i + 1, want: m[1], src: l.trim() })
    })
  }
  const reported = findings.filter((f) => !f.exempt)
  const reportedMisused = misused.filter((f) => !f.exempt)
  const tally = (list) => {
    const m = new Map()
    for (const f of list) m.set(`${f.file}:${f.line}`, (m.get(`${f.file}:${f.line}`) ?? 0) + 1)
    return m
  }
  const gotFloat = tally(reported)
  const gotMis = tally(reportedMisused)
  let bad = 0
  for (const x of expectations.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line))) {
    const key = `${x.file}:${x.line}`
    const nf = gotFloat.get(key) ?? 0
    const nm = gotMis.get(key) ?? 0
    const got = nf > 0 ? 'floating' : nm > 0 ? 'misused' : 'ok'
    const pass = got === x.want
    if (!pass) bad++
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${key}  期望 ${x.want}  实际 ${got}${nf + nm > 1 ? `（${nf + nm} 条）` : ''}  ${oneLine(x.src, 70)}`)
    gotFloat.delete(key)
    gotMis.delete(key)
  }
  for (const [k] of [...gotFloat, ...gotMis]) {
    bad++
    console.log(`FAIL  ${k}  未预期的报告（没有 expect 标记）`)
  }
  if (unmappedInternal > 0) {
    bad += unmappedInternal
    console.log(`FAIL  镜像映射失败 ${unmappedInternal} 处`)
  }
  console.log(`夹具：${expectations.length} 条期望，${bad} 条不符；脚本报出 ${reported.length} 处悬空、${reportedMisused.length} 处误用（豁免 ${findings.length - reported.length + misused.length - reportedMisused.length} 处）`)
  process.exitCode = bad > 0 ? 1 : 0
} else {
  const live = findings.filter((f) => !f.exempt).sort(byPos)
  for (const f of live) console.log(fmt(f))
  console.log(`总数 ${live.length}${findings.length > live.length ? `（另有 ${findings.length - live.length} 处带 floating-ok 豁免）` : ''}`)
  process.exitCode = live.length > 0 ? 1 : 0
}

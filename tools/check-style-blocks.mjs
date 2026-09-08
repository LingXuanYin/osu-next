// Guards against a specific, repeatedly-hit failure mode in this repo's .svelte <style> blocks.
//
// What kept happening: when adding a line of explanation above an existing block comment, the new
// prose landed *outside* the closing `*/`. The stray line then parses as CSS, the component fails
// to compile, and Vite injects a full-screen <vite-error-overlay> that swallows pointer events
// across the whole app — so every Playwright click and screenshot run anywhere in the project
// times out, with an error message that points nowhere near the real cause. This happened three
// times across two files in one afternoon and blocked several people each time.
//
// `npx svelte-check --threshold error` does NOT reliably catch it (it does not deep-parse CSS),
// and a 200 from the dev server only proves the server is alive, not that a given component
// compiled. Hence this: a cheap structural check that fails loudly and points at the file.
//
// 覆盖面：`.svelte` 的 <style> 块，**以及独立的 `.css` 文件**（整份文件当作一个 style 块）。
// `.css` 那一半是 2026-09-08 补的：设计令牌落在 src/app.css 时，一句散文里的 `--accent-*/`
// 提前终止了块注释，`npm run check` 全绿而 `vite build` 直接炸在 lightningcss 上。检查逻辑本来
// 就能抓住它（剥离注释后会留下一个游离的 `*/`），只是当时只扫 .svelte。
//
// Usage: node tools/check-style-blocks.mjs [file ...]   (defaults to all of src/**/*.{svelte,css})
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (p.endsWith('.svelte') || p.endsWith('.css') || p.endsWith('.html')) out.push(p)
  }
  return out
}

// 默认同时扫 `src` 与 `design`。**`design` 是 2026-09-09 补的**：此前默认只扫 `src`，
// 于是 `design/` 下 20 个带样式的文件从来没被这条门禁看过一眼——`design/_tokens.css` 里的
// 一处 `Menu/*.cs` 路径通配就是这么潜伏下来的，而它的同步副本 `src/app.css` 早已修掉，
// 两份「必须逐字同步」的令牌文件因此**实际上不同步、且没有任何东西会发现**。
const ROOTS = ['src', 'design']
const files = process.argv.length > 2 ? process.argv.slice(2) : ROOTS.flatMap(walk)
let bad = 0

for (const file of files) {
  const src = readFileSync(file, 'utf8')

  // `.css` 是整份文件；`.svelte` 只看 <style> 块内部。
  let style
  if (file.endsWith('.css')) {
    style = src
  } else {
    const start = src.indexOf('<style')
    if (start < 0) continue
    const open = src.indexOf('>', start) + 1
    const end = src.lastIndexOf('</style>')
    if (end <= open) continue
    style = src.slice(open, end)
  }

  const problems = []

  // ⚠️ 这条计数检查看起来「不如下面那条剥离检查精确」，**但绝不能删**（2026-09-09 实测证伪过一次）。
  // 两条是互补的，不是冗余的：注释里写一个 `Menu/*.cs` 这样的路径通配会多出一个 `/*`，
  // 它会**同时**(a) 让本条计数报错，(b) **使下面那条剥离检查失效**——因为那个多出来的 `/*`
  // 会和真 bug 造成的多余 `*/` 配对掉，剥离后什么都不残留。
  // ⇒ 一旦注释里出现 `/*`，本条就是**唯一**还能抓到「散文里的 `*/` 提前终止注释」的检查。
  // 实测：在含 `Menu/*.cs` 的注释里注入 `--accent-*/散文`，`vite build` 确实失败（exit 1），
  // 而剥离检查放行、只有本条能抓到。**正确的修法是别在样式注释里写 `/*`，不是放宽本检查。**
  const opens = (style.match(/\/\*/g) ?? []).length
  const closes = (style.match(/\*\//g) ?? []).length
  if (opens !== closes)
    problems.push(
      `unbalanced block comments: ${opens} "/*" vs ${closes} "*/"` +
        ` — 若是注释里写了路径通配（如 \`Menu/*.cs\`），请改写掉那个 "/*"：它会让另一条检查失效`
    )

  // With comments removed, no comment delimiter may survive — a leftover one means prose escaped
  // its comment (the exact bug described above).
  const stripped = style.replace(/\/\*[\s\S]*?\*\//g, '')
  const stray = stripped.match(/\/\*|\*\//g)
  if (stray) {
    const line = style.slice(0, style.indexOf(stray[0])).split('\n').length
    problems.push(`stray comment delimiter "${stray[0]}" (near line ${line}) — 散文很可能落在了注释外面，或注释被 "*/" 提前终止了`)
  }

  const braceOpen = (stripped.match(/{/g) ?? []).length
  const braceClose = (stripped.match(/}/g) ?? []).length
  if (braceOpen !== braceClose) problems.push(`unbalanced braces: ${braceOpen} "{" vs ${braceClose} "}"`)

  if (problems.length) {
    bad++
    console.log(`FAIL ${file}`)
    for (const p of problems) console.log(`       ${p}`)
  }
}

console.log(bad ? `
${bad} 个文件的样式结构有问题` : `ok  ${files.length} 个文件（.svelte / .html 的 <style> 与 .css）的样式结构正常`)
process.exit(bad ? 1 : 0)

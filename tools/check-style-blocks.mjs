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
// Usage: node tools/check-style-blocks.mjs [file.svelte ...]   (defaults to all of src/**/*.svelte)
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (p.endsWith('.svelte')) out.push(p)
  }
  return out
}

const files = process.argv.length > 2 ? process.argv.slice(2) : walk('src')
let bad = 0

for (const file of files) {
  const src = readFileSync(file, 'utf8')
  const start = src.indexOf('<style')
  if (start < 0) continue
  const open = src.indexOf('>', start) + 1
  const end = src.lastIndexOf('</style>')
  if (end <= open) continue
  const style = src.slice(open, end)

  const problems = []

  const opens = (style.match(/\/\*/g) ?? []).length
  const closes = (style.match(/\*\//g) ?? []).length
  if (opens !== closes) problems.push(`unbalanced block comments: ${opens} "/*" vs ${closes} "*/"`)

  // With comments removed, no comment delimiter may survive — a leftover one means prose escaped
  // its comment (the exact bug described above).
  const stripped = style.replace(/\/\*[\s\S]*?\*\//g, '')
  const stray = stripped.match(/\/\*|\*\//g)
  if (stray) {
    const line = style.slice(0, style.indexOf(stray[0])).split('\n').length
    problems.push(`stray comment delimiter "${stray[0]}" (near style-block line ${line}) — prose likely sits outside a comment`)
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

console.log(bad ? `\n${bad} 个文件的 <style> 结构有问题` : `ok  ${files.length} 个 .svelte 文件的 <style> 结构正常`)
process.exit(bad ? 1 : 0)

// 票据的状态必须能被程序读出来：`.scratch/rebuild/issues/*.md` 每张票恰好一行 `**Status:** <值>`，
// 值只能是 docs/agents/issue-tracker.md 列出的那几个。
//
// 为什么要它：2026-11-10 复盘时，204 张票里 132 张没有 Status 行，36 张在票表里早已 ✅ 关掉、
// 文件里却还写着 ready-for-agent。`/implement-spec` 按 Status 找工作前沿，照那个状态会把关掉的票再派出去。
//
// Usage: node tools/check-tracker.mjs
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const DIR = '.scratch/rebuild/issues'
const VALUES = ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix', 'done']
const LINE = /^\*\*Status:\*\*(.*)$/gm

let bad = 0
for (const name of readdirSync(DIR).filter((n) => n.endsWith('.md'))) {
  const lines = [...readFileSync(join(DIR, name), 'utf8').matchAll(LINE)].map((m) => m[1].trim())
  if (lines.length !== 1) {
    console.error(`${DIR}/${name}: 应有恰好一行 **Status:**，实际 ${lines.length} 行`)
    bad++
  } else if (!VALUES.includes(lines[0])) {
    console.error(`${DIR}/${name}: Status 值「${lines[0]}」不在 ${VALUES.join(' / ')} 之内`)
    bad++
  }
}
if (bad) {
  console.error(`check-tracker: ${bad} 张票的 Status 不合规（约定见 docs/agents/issue-tracker.md）`)
  process.exit(1)
}

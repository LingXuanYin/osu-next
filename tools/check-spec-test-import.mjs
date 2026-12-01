// tests/**/*.spec.ts 的 `test` 必须从 tests/helpers/seededTest.ts 导入，不能直接从 '@playwright/test' 导入（issue #44）：
// 只有它的 `page` 夹具会在用例开始前核对 storageState 里的 IndexedDB 种子读得到。`expect`、`Page` 等照旧从 '@playwright/test' 取。
// 用法：node tools/check-spec-test-import.mjs [file ...]（缺省扫 tests/**/*.spec.ts）。有违规退出 1。
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const walk = (dir) => readdirSync(dir).flatMap((e) => { const p = join(dir, e); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.spec.ts') && !p.includes('.tmp.') ? [p] : [] })
const files = process.argv.length > 2 ? process.argv.slice(2) : walk('tests')
const bad = files.filter((f) =>
  [...readFileSync(f, 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*'@playwright\/test'/g)].some((m) => m[1].split(',').some((n) => n.trim() === 'test')),
)
for (const f of bad) console.log(`FAIL ${f}: 从 '@playwright/test' 导入了 test；改为 import { test } from './helpers/seededTest'（issue #44）`)
console.log(bad.length ? `${bad.length} 个 spec 没走 seededTest` : `ok  ${files.length} 个 spec 的 test 都来自 seededTest`)
process.exit(bad.length ? 1 : 0)

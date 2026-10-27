#!/usr/bin/env node
// 为拔线变异建一份前端副本：
//
//   node tools/local/mut-copy.mjs <槽位>        →  .tmp/<槽位>-mut/
//
// 拷 index.html、src/、public/、design/、svelte.config.js、tsconfig*.json。在副本里改源码，再用
// `node tools/local/e2e.mjs <槽位> <端口> --from .tmp/<槽位>-mut tests/<spec>` 跑工作树里的测试。
// design/ 要拷：src/design/fontFaceSrc.test.mts 从仓库根读 design/_tokens.css，漏了它副本里全量单测会 ENOENT 假红
// （28e 第一阶段补修，2026-10-24 查出）。
// 目录已存在就拒绝（可能是别人的，或者是你上一次的变异），换个槽位名或自己按名删掉。

import { cpSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT, die, requireSlot } from './lib.mjs'

const slot = requireSlot(process.argv[2])
const dest = join(REPO_ROOT, '.tmp', `${slot}-mut`)
if (existsSync(dest)) die(`${dest} 已存在，换个槽位名，或确认是你自己的之后按名删掉`)

const entries = ['index.html', 'src', 'public', 'design', 'svelte.config.js', ...readdirSync(REPO_ROOT).filter((n) => /^tsconfig.*\.json$/.test(n))]
for (const name of entries) {
  const from = join(REPO_ROOT, name)
  if (existsSync(from)) cpSync(from, join(dest, name), { recursive: true })
}
console.log(`副本：.tmp/${slot}-mut（${entries.join('、')}）`)

// .mts 夹具：这一类文件走 Program B（tsconfig.unit.json，types 里有 node）。
// expect 标记的含义同 cases.ts。

import { readFile } from 'node:fs/promises'

async function work(): Promise<void> {}

export async function mtsCases(): Promise<void> {
  readFile('x') // expect: floating
  work() // expect: floating
  void work() // expect: ok
  await work() // expect: ok
  work().catch(() => {}) // expect: ok
}

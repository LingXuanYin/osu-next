// check-floating-promises.mjs 的夹具（.ts）。行尾注释里写着「expect」加冒号加 floating 或 ok 的行是一条期望：
// floating 表示脚本必须在这一行报，ok 表示必须不报。没有标记的行里出现报告，也算不符。
// 这份文件故意写了悬空 Promise，不是产品代码，不在任何 tsconfig 的 include 里。

export async function load(): Promise<number> {
  return 1
}
export function plain(): number {
  return 1
}
export function maybeLoad(): Promise<number> | undefined {
  return undefined
}
const handle = (_e: unknown): void => {}
const handleTwo = (_v: number): void => {}

export class Box {
  async run(): Promise<void> {}
  go(): void {
    this.run() // expect: floating
  }
}

export async function cases(flag: boolean): Promise<void> {
  // ── 应报 ──
  load() // expect: floating
  load().then((v) => handleTwo(v)) // expect: floating
  load().finally(() => {}) // expect: floating
  maybeLoad() // expect: floating
  flag ? load() : plain() // expect: floating
  flag && load() // expect: floating
  ;(async () => { await load() })() // expect: floating
  new Promise<void>((resolve) => resolve()) // expect: floating
  Promise.all([load(), load()]) // expect: floating
  load().then(handleTwo).then(handleTwo) // expect: floating
  ;(load() as Promise<number>) // expect: floating
  ;[1, 2].map((n) => load().then(() => n)) // expect: floating
  ;[1, 2].map((n) => plain() + n) // expect: ok

  // ── 不报 ──
  void load() // expect: ok
  await load() // expect: ok
  load().catch(handle) // expect: ok
  load().then(handleTwo, handle) // expect: ok
  load().then(handleTwo).catch(handle) // expect: ok
  load().catch(handle).finally(() => {}) // expect: ok
  const kept = load() // expect: ok
  void kept
  let slot: Promise<number> | undefined
  slot = load() // expect: ok
  void slot
  plain() // expect: ok
  flag ? plain() : plain() // expect: ok
  void (async () => { await load() })() // expect: ok
  maybeLoad()?.catch(handle) // expect: ok
  // floating-ok: 夹具：豁免注释在上一行
  load() // expect: ok
  load() // floating-ok: 夹具：豁免注释在同一行 // expect: ok
  /* floating-ok: 夹具：块注释形式 */
  load() // expect: ok
  // floating-ok:
  load() // expect: floating
}

export function returns(): Promise<number> {
  return load() // expect: ok
}
export const arrow = (): Promise<number> => load() // expect: ok

// ── 另一类：返回 Promise 的回调传给「返回值会被丢掉」的形参（--misused，夹具模式下总是开着）──
function takesVoid(cb: () => void): void {
  cb()
}
export function misusedCases(): void {
  setTimeout(async () => { await load() }, 1) // expect: misused
  takesVoid(() => load()) // expect: misused
  takesVoid(load) // expect: misused
  document.addEventListener('click', async () => { await load() }) // expect: misused
  takesVoid(() => { void load() }) // expect: ok
  setTimeout(() => { void load() }, 1) // expect: ok
  takesVoid(() => plain() as unknown as void) // expect: ok
  takesVoidOrCleanup(async () => { await load() }) // expect: misused
  takesVoidOrCleanup(() => () => {}) // expect: ok
  void load().then(() => load()) // expect: ok
}
function takesVoidOrCleanup(cb: () => void | (() => void)): void {
  cb()
}

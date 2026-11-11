// 移植自官方 `osu.Game/Utils/StatelessRNG.cs`（`$OW_REF_ROOT/osu` `pinned-b11b274d`，逐字对照）——
// 一个无状态、给定 (seed, series) 恒输出同一结果的快速哈希型「随机数生成器」，官方用它给
// `Banana.getBananaColour()`（`Banana.cs:38`，`StatelessRNG.NextInt(3, RandomSeed)`）这类
// 「看起来随机、但同一物件每次重渲染必须选到同一个结果」的视觉元素配色。
//
// 39c 修复轮 2：香蕉配色此前用 `comboColourIndex % 3` 近似（修复轮 1 遗留 DEBT，见
// `CatchPlayfieldRenderer.ts` 的 `bananaColour` 头注释），本票把真正的算法搬过来替换掉那条近似。
//
// **必须用 `bigint` 而不是 `number`**：官方是 64-bit `ulong` 运算（`unchecked` 乘法允许溢出环绕），
// JS 的 `number` 只有 53-bit 安全整数精度，直接用 `number` 乘会在 `mix()` 的两次 64-bit 乘法上
// 悄悄丢精度、结果整体错掉（不是「差一点」，是「完全不同的值」）。每次 64-bit 乘法/异或之后都要
// 显式 `& MASK64` 环绕截断到 64 位，模拟 C# `unchecked` 语义（`bigint` 本身不会溢出，不截断就会
// 一直长下去，右移量也会跟着算错）。
//
// **`RandomSeed`（`Banana.cs` 的调用参数）不在本文件范围内**——那是谱面转换阶段要给每个 Banana
// 分配的可复现种子（官方 `CatchHitObject.RandomSeed`，来自 `LegacyRandom` 按物件顺序生成），
// 目前 `src/modes/catch/convert.ts` 还没有移植这条（沿用 `comboColourIndex % 3` 选择索引，只是
// 索引→颜色这一步换成了真算法）——已在 `CatchPlayfieldRenderer.ts` 登记 DEBTS。

const MASK64 = (1n << 64n) - 1n

/** 官方 `mix(ulong x)`——三轮 xor-shift-33 + 两个魔法常数乘法（MurmurHash3 的 64-bit finalizer 变体，
 *  常数与官方逐字相同）。 */
function mix(input: bigint): bigint {
  let x = input & MASK64
  x ^= x >> 33n
  x = (x * 0xff51afd7ed558ccdn) & MASK64
  x ^= x >> 33n
  x = (x * 0xc4ceb9fe1a85ec53n) & MASK64
  x ^= x >> 33n
  return x
}

/** `(uint)value`——C# 里 `int` 转 `uint` 是按位重新解释（负数环绕成大正数），不是数值截断。
 *  `bigint` 的 `&` 对负数按二进制补码语义运算，`0xFFFFFFFFn` 掩码取低 32 位得到的正是这个结果。 */
function toUint32(value: number): bigint {
  return BigInt.asUintN(32, BigInt(Math.trunc(value)))
}

/** 官方 `NextULong(int seed, int series = 0)`。 */
export function nextULong(seed: number, series = 0): bigint {
  const combined = ((toUint32(series) << 32n) | toUint32(seed)) & MASK64
  // 「异或操作是为了不把 (0, 0) 映射到 0」——官方注释原文，逐字保留同一个魔法常数。
  return mix(combined ^ 0x12345678n)
}

/** 官方 `NextInt(int maxValue, int seed, int series = 0)`——`[0, maxValue)` 的整数。 */
export function nextInt(maxValue: number, seed: number, series = 0): number {
  if (!Number.isInteger(maxValue) || maxValue <= 0) {
    throw new RangeError(`nextInt: maxValue must be a positive integer, got ${maxValue}`)
  }
  return Number(nextULong(seed, series) % BigInt(maxValue))
}

/** 官方 `NextSingle(int seed, int series = 0)`——`[0, 1)` 的浮点数，float 有 24-bit 精度，
 *  官方用 `& ((1 << 24) - 1)` 取低 24 位再除以 `1 << 24`。 */
export function nextSingle(seed: number, series = 0): number {
  const bits = nextULong(seed, series) & ((1n << 24n) - 1n)
  return Number(bits) / (1 << 24)
}

/** 官方 `NextSingle(float min, float max, int seed, int series = 0)` 重载——`nextSingle` 的
 *  线性映射版本，本仓不支持方法重载，改用独立函数名。 */
export function nextSingleRange(min: number, max: number, seed: number, series = 0): number {
  return min + nextSingle(seed, series) * (max - min)
}

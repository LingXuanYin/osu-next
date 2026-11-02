// 逐字移植 `osu.Game/Utils/LegacyRandom.cs`（`git show pinned-b11b274d:<path>` 只读核对）——
// stable 时代的 xorshift PRNG。catch 用它复现 `CatchBeatmapProcessor.ApplyPositionOffsets`
// 消费的随机数流（tiny droplet 的 ±20px XOffset、香蕉雨的 X 位置与三次被丢弃的 type/rotation/
// colour 采样）；mania 的转盘行也用它选列（`src/modes/mania/columnObjects.ts` 的 `spinnerColumn`，
// 种子见 `maniaConversionSeed`，官方 `ManiaBeatmapConverter.cs:64`）。**不是**用来做别的用途的通用随机源——全站别处需要不可预测性时不应该复用这个类。
//
// C# 里 X/Y/Z/W 都是 `uint`（32 位无符号）。JS 没有原生 uint32 类型，本文件用 `>>> 0` 在每次
// 位运算后强制转回无符号语义——这是全文件唯一需要小心的地方，漏一个 `>>> 0` 就会在某次减法/位移
// 后悄悄变成负数，产出与官方不同的序列。

const Y0 = 842502087;
const Z0 = 3579807591;
const W0 = 273326509;
const INT_MASK = 0x7fffffff;
const INT_TO_REAL = 1.0 / (0x7fffffff + 1.0);

export class LegacyRandom {
  private bitBuffer = 0
  private bitIndex = 32
  private x: number;
  private y: number = Y0;
  private z: number = Z0;
  private w: number = W0;

  constructor(seed: number) {
    // `(uint)seed`：负数种子按二进制补码重新解释成无符号，本仓库只会传非负种子（RNG_SEED=1337），
    // 但仍然做一次 `>>> 0` 以镜像官方的强制转型语义。
    this.x = seed >>> 0;
  }

  /** `NextUInt()`：[0, 2^32) 上的无符号整数。 */
  nextUInt(): number {
    let t = (this.x ^ (this.x << 11)) >>> 0;
    this.x = this.y;
    this.y = this.z;
    this.z = this.w;
    // `W = W ^ (W >> 19) ^ t ^ (t >> 8)`——C# 的 `>>` 对 uint 是逻辑右移，直接用 `>>>`。
    this.w = (this.w ^ (this.w >>> 19) ^ t ^ (t >>> 8)) >>> 0;
    return this.w;
  }

  /** `Next()`：[0, int.MaxValue) 上的有符号整数（`int_mask & NextUInt()`）。 */
  next(): number {
    return (INT_MASK & this.nextUInt()) >>> 0;
  }

  /** `NextDouble()`：[0, 1) 上的浮点数。 */
  nextDouble(): number {
    return INT_TO_REAL * this.next();
  }

  /** `Next(upperBound)`：[0, upperBound) 上的整数（`(int)(NextDouble() * upperBound)`，向零截断）。 */
  nextUpTo(upperBound: number): number {
    return Math.trunc(this.nextDouble() * upperBound);
  }

  /** `Next(lowerBound, upperBound)`：[lowerBound, upperBound) 上的整数，同样向零截断。 */
  /**
   * 官方 `LegacyRandom.NextBool`：**32 次调用才消耗一个 `NextUInt()`**，把它当成 32 位的位缓冲逐位取。
   *
   * ⚠️ 它与 `nextDouble()`/`nextRange()` **共享同一条 `nextUInt()` 状态流但有自己的游标**
   * （`bitIndex` 初值 32 ⇒ 第一次调用必定先取一个新的 uint）。所以「调用了几次 nextBool」
   * 会通过那次 uint 的消耗影响后续所有随机数——catch 的 HR 位置扰动正是靠这条与官方对齐的。
   */
  nextBool(): boolean {
    if (this.bitIndex === 32) {
      this.bitBuffer = this.nextUInt()
      this.bitIndex = 1
      return (this.bitBuffer & 1) === 1
    }
    this.bitIndex++
    // `>>>=` 而不是 `>>=`：JS 的 `>>` 是带符号右移，官方那个是 C# `uint` 的无符号右移。
    this.bitBuffer >>>= 1
    return (this.bitBuffer & 1) === 1
  }

  nextRange(lowerBound: number, upperBound: number): number {
    return Math.trunc(lowerBound + this.nextDouble() * (upperBound - lowerBound));
  }
}

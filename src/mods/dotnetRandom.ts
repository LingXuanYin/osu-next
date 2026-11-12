// 逐行移植 .NET 8 的 `new Random(int seed)`（dotnet/runtime tag v8.0.0，只读核对）。
//   - 构造与公开方法的包装：src/libraries/System.Private.CoreLib/src/System/Random.cs
//     （构造 :37-41；Next() :56-62；Next(int) :70-80；Next(int,int) :87-99；NextDouble() :155-160）
//   - 带种子的实现 Net5CompatSeedImpl 与算法 CompatPrng（Knuth 减法随机数生成器，TAOCP 3.2.2 的变体，
//     MSEED = 161803398）：src/libraries/System.Private.CoreLib/src/System/Random.Net5CompatImpl.cs
//     （Net5CompatSeedImpl :17-36、:84；CompatPrng :241-374）
// 两份源码的副本与 blob sha 在 .scratch/rebuild/lane-reports-2026-10-01/22f-evidence/seg1/
// （dotnet-Random.cs.txt、dotnet-Net5CompatImpl.cs.txt）。osu 的 `new Random((int)Seed)` 走的是
// `GetType() == typeof(Random)` 分支，即 Net5CompatSeedImpl（Random.cs:41）。
//
// 移植规则：
//   - C# 的 int 运算是 unchecked（32 位回绕），JS 的 number 不回绕：每一步减法、加法后都 `| 0`。
//   - Sample() 的乘数是 `1.0 / int.MaxValue` 这个 double 常数，是乘法不是除法（两者约有一成的值差一个末位）。
//   - AssertInRange 只在 DEBUG 构建生效（Random.cs:303、:316），不影响结果，不移植。
//   - osu 只用 Next()、Next(int)、Next(int,int)、NextDouble()，所以 NextInt64、NextSingle、NextBytes 不移植。

/** `int.MaxValue`，也是 `CompatPrng.Sample()` 的分母。 */
const INT_MAX = 2147483647
/** `int.MinValue`。 */
const INT_MIN = -2147483648
/** Net5CompatImpl.cs:265 的魔数（黄金比例相关）。 */
const MSEED = 161803398
/** `1.0 / int.MaxValue`（编译期常量 double，Net5CompatImpl.cs:313）。 */
const SAMPLE_SCALE = 1.0 / INT_MAX

/** Net5CompatImpl.cs:258-308 的 `CompatPrng.Initialize(seed)`，返回 56 项的 `_seedArray`（只用下标 1..55）。 */
function initialSeedArray(seed: number): Int32Array {
  const seedArray = new Int32Array(56)

  // :264。Math.Abs(int.MinValue) 在 C# 里溢出，所以单独特判成 int.MaxValue。
  const subtraction = seed === INT_MIN ? INT_MAX : Math.abs(seed)
  let mj = (MSEED - subtraction) | 0 // :265
  seedArray[55] = mj // :266
  let mk = 1 // :267

  let ii = 0 // :269
  for (let i = 1; i < 55; i++) {
    // :270。`(ii += 21) >= 55` 那一行。
    ii += 21
    if (ii >= 55) ii -= 55
    seedArray[ii] = mk // :278
    mk = (mj - mk) | 0 // :279
    if (mk < 0) mk = (mk + INT_MAX) | 0 // :280-283
    mj = seedArray[ii] // :285
  }

  for (let k = 1; k < 5; k++) {
    // :288
    for (let i = 1; i < 56; i++) {
      // :290
      let n = i + 30 // :292
      if (n >= 55) n -= 55 // :293-296
      seedArray[i] = (seedArray[i] - seedArray[1 + n]) | 0 // :298
      if (seedArray[i] < 0) seedArray[i] = (seedArray[i] + INT_MAX) | 0 // :299-302
    }
  }

  return seedArray
}

export class DotNetRandom {
  private readonly seedArray: Int32Array
  /** `_inext`（Net5CompatImpl.cs:307）。 */
  private inext = 0
  /** `_inextp`（:308）。 */
  private inextp = 21

  constructor(seed: number) {
    this.seedArray = initialSeedArray(seed)
  }

  /** `Next()`：[0, int.MaxValue) 的非负整数。 */
  next(): number
  /** `Next(maxValue)`：[0, maxValue)，即 `(int)(Sample() * maxValue)`（Net5CompatImpl.cs:28）。 */
  next(maxValue: number): number
  /** `Next(minValue, maxValue)`：[minValue, maxValue)（Net5CompatImpl.cs:30-35）。 */
  next(minValue: number, maxValue: number): number
  next(minOrMax?: number, maxValue?: number): number {
    if (minOrMax === undefined) return this.internalSample()

    if (maxValue === undefined) {
      if (minOrMax < 0) throw new RangeError('maxValue must be >= 0 (Random.cs:72)')
      return Math.trunc(this.sample() * minOrMax)
    }

    if (minOrMax > maxValue) throw new RangeError('minValue must not be greater than maxValue (Random.cs:90-91)')
    // Net5CompatImpl.cs:32：`(long)maxValue - minValue`，JS 的 number 能精确表示。
    const range = maxValue - minOrMax
    if (range <= INT_MAX) return (Math.trunc(this.sample() * range) + minOrMax) | 0 // :33-34
    return (Math.trunc(this.largeRangeSample() * range) + minOrMax) | 0 // :35
  }

  /** `NextDouble()`：[0, 1)，即 `Sample()`（Net5CompatImpl.cs:84）。 */
  nextDouble(): number {
    return this.sample()
  }

  /** `Sample()`（Net5CompatImpl.cs:311-313）：`InternalSample() * (1.0 / int.MaxValue)`。 */
  private sample(): number {
    return this.internalSample() * SAMPLE_SCALE
  }

  /** `InternalSample()`（Net5CompatImpl.cs:323-356）。每次调用推进一步减法随机数生成器。 */
  private internalSample(): number {
    let locINext = this.inext
    locINext++
    if (locINext >= 56) locINext = 1 // :327-331

    let locINextp = this.inextp
    locINextp++
    if (locINextp >= 56) locINextp = 1 // :333-337

    const seedArray = this.seedArray
    let retVal = (seedArray[locINext] - seedArray[locINextp]) | 0 // :340
    if (retVal === INT_MAX) retVal-- // :342-345
    if (retVal < 0) retVal = (retVal + INT_MAX) | 0 // :346-349

    seedArray[locINext] = retVal // :351
    this.inext = locINext // :352
    this.inextp = locINextp // :353
    return retVal // :355
  }

  /** `GetSampleForLargeRange()`（Net5CompatImpl.cs:358-373）：一次范围超过 int.MaxValue 的调用消耗两个样本。 */
  private largeRangeSample(): number {
    let result = this.internalSample()
    // :365，第二个样本决定符号。
    if (this.internalSample() % 2 === 0) result = -result

    let d = result
    d += INT_MAX - 1 // :371
    // :372，`2u * int.MaxValue - 1`（值为 4294967293），这里是 double 除法。
    d /= 2 * INT_MAX - 1
    return d
  }
}

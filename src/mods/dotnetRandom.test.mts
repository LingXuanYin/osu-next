// `src/mods/dotnetRandom.ts` 的单测。seam 只有 `DotNetRandom` 的公开方法：`next()`、`next(maxValue)`、
// `next(minValue, maxValue)`、`nextDouble()`，以及构造函数。
//
// 期望值来源：dotnet/runtime tag v8.0.0 的微软单测
// `src/libraries/System.Runtime.Extensions/tests/System/Random.cs` 的 `ExpectedValues`（:299-336，
// 取 `derived=false` 的 `new Random(seed)` 分支）：种子 0–19 各前 10 个 `Next()`，共 200 个值。
// 数据由 `.scratch/rebuild/lane-reports-2026-10-01/22f-evidence/seg1/dotnet-Random-tests-v8.0.0.cs.txt`
// 的 :306–325 原样填入（blob sha 16c3a9a2353b7e4e9a3d975e55233bc9c25be8fe，与 GitHub contents API 核对一致）。
// 这些是 .NET 团队维护的期望输出，不是本仓库算出来的，所以逐个相等是对算法本身的直接证据。
//
// `next(maxValue)`、`next(minValue, maxValue)`、`nextDouble()` 没有独立的官方期望向量（微软单测里只有
// `Next()` 的向量，见 notes-04），它们的断言按源码定义由同一条核心序列推出（Random.cs:70-80、:87-99、
// :155-160；Net5CompatImpl.cs:24-35、:84、:358-373）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DotNetRandom } from './dotnetRandom.ts'

/** `int.MaxValue`：`CompatPrng.Sample()` 的分母。 */
const INT_MAX = 2147483647
/** C# `Sample()` 的乘数 `(1.0 / int.MaxValue)`：编译期常量 double，取的是乘法而不是除法。 */
const SAMPLE_SCALE = 1.0 / INT_MAX

/** 微软 `ExpectedValues`：第 i 行是种子 i 的前 10 个 `Next()`（副本 :306–325）。 */
const MS_EXPECTED_VALUES: readonly (readonly number[])[] = [
  [1559595546, 1755192844, 1649316166, 1198642031, 442452829, 1200195957, 1945678308, 949569752, 2099272109, 587775847],
  [534011718, 237820880, 1002897798, 1657007234, 1412011072, 929393559, 760389092, 2026928803, 217468053, 1379662799],
  [1655911537, 867932563, 356479430, 2115372437, 234085668, 658591161, 1722583523, 956804207, 483147644, 24066104],
  [630327709, 1498044246, 1857544709, 426253993, 1203643911, 387788763, 537294307, 2034163258, 748827235, 815953056],
  [1752227528, 2128155929, 1211126341, 884619196, 25718507, 116986365, 1499488738, 964038662, 1014506826, 1607840008],
  [726643700, 610783965, 564707973, 1342984399, 995276750, 1993667614, 314199522, 2041397713, 1280186417, 252243313],
  [1848543519, 1240895648, 2065773252, 1801349602, 1964834993, 1722865216, 1276393953, 971273117, 1545866008, 1044130265],
  [822959691, 1871007331, 1419354884, 112231158, 786909589, 1452062818, 91104737, 2048632168, 1811545599, 1836017217],
  [1944859510, 353635367, 772936516, 570596361, 1756467832, 1181260420, 1053299168, 978507572, 2077225190, 480420522],
  [919275682, 983747050, 126518148, 1028961564, 578542428, 910458022, 2015493599, 2055866623, 195421134, 1272307474],
  [2041175501, 1613858733, 1627583427, 1487326767, 1548100671, 639655624, 830204383, 985742027, 461100725, 2064194426],
  [1015591673, 96486769, 981165059, 1945691970, 370175267, 368853226, 1792398814, 2063101078, 726780316, 708597731],
  [2137491492, 726598452, 334746691, 256573526, 1339733510, 98050828, 607109598, 992976482, 992459907, 1500484683],
  [1111907664, 1356710135, 1835811970, 714938729, 161808106, 1974732077, 1569304029, 2070335533, 1258139498, 144887988],
  [86323836, 1986821818, 1189393602, 1173303932, 1131366349, 1703929679, 384014813, 1000210937, 1523819089, 936774940],
  [1208223655, 469449854, 542975234, 1631669135, 2100924592, 1433127281, 1346209244, 2077569988, 1789498680, 1728661892],
  [182639827, 1099561537, 2044040513, 2090034338, 922999188, 1162324883, 160920028, 1007445392, 2055178271, 373065197],
  [1304539646, 1729673220, 1397622145, 400915894, 1892557431, 891522485, 1123114459, 2084804443, 173374215, 1164952149],
  [278955818, 212301256, 751203777, 859281097, 714632027, 620720087, 2085308890, 1014679847, 439053806, 1956839101],
  [1400855637, 842412939, 104785409, 1317646300, 1684190270, 349917689, 900019674, 2092038898, 704733397, 601242406],
]

/** 同种子的前 `count` 个 `Next()`，作为核心序列的参照。 */
function coreSequence(seed: number, count: number): number[] {
  const r = new DotNetRandom(seed)
  return Array.from({ length: count }, () => r.next())
}

for (const [seed, expected] of MS_EXPECTED_VALUES.entries()) {
  test(`种子 ${seed}：Next() 的前 ${expected.length} 个值与微软 ExpectedValues 逐个相等`, () => {
    const r = new DotNetRandom(seed)
    for (let i = 0; i < expected.length; i++) {
      assert.equal(r.next(), expected[i], `seed ${seed} 第 ${i} 个值`)
    }
  })
}

test('核心序列的值域是 [0, int.MaxValue-1]（InternalSample 的 retVal 修正：Net5CompatImpl.cs:342-349）', () => {
  for (const seed of [0, 1, 42, -7, INT_MAX, -2147483648]) {
    for (const v of coreSequence(seed, 2000)) {
      assert.ok(Number.isInteger(v) && v >= 0 && v < INT_MAX, `seed ${seed} 出现 ${v}`)
    }
  }
})

test('负种子按 |seed| 初始化（Net5CompatImpl.cs:264 的 Math.Abs）：-5 与 5 的序列逐个相等', () => {
  assert.deepEqual(coreSequence(-5, 200), coreSequence(5, 200))
  assert.deepEqual(coreSequence(-1, 200), coreSequence(1, 200))
})

test('int.MinValue 特判为 int.MaxValue（Net5CompatImpl.cs:264，因为 Math.Abs(int.MinValue) 会溢出）', () => {
  assert.deepEqual(coreSequence(-2147483648, 200), coreSequence(INT_MAX, 200))
})

test('同种子两次输出逐字节相同，不同种子不同', () => {
  const intBytes = (seed: number) => Buffer.from(Int32Array.from(coreSequence(seed, 1000)).buffer)
  const doubleBytes = (seed: number) => {
    const r = new DotNetRandom(seed)
    return Buffer.from(Float64Array.from({ length: 1000 }, () => r.nextDouble()).buffer)
  }
  assert.equal(Buffer.compare(intBytes(123), intBytes(123)), 0)
  assert.equal(Buffer.compare(doubleBytes(123), doubleBytes(123)), 0)
  assert.notEqual(Buffer.compare(intBytes(123), intBytes(124)), 0)
  assert.notEqual(Buffer.compare(doubleBytes(123), doubleBytes(124)), 0)
})

test('next(maxValue) = (int)(Sample() * maxValue)，Sample() = 下一个核心样本 × (1.0/int.MaxValue)（Random.cs:70-80、Net5CompatImpl.cs:28）', () => {
  const raw = coreSequence(0, 2000)
  for (const m of [0, 1, 2, 6, 10, 1000, INT_MAX]) {
    const r = new DotNetRandom(0)
    for (const v of raw) {
      const got = r.next(m)
      assert.equal(got, Math.trunc(v * SAMPLE_SCALE * m), `maxValue=${m}`)
      assert.ok(got >= 0 && got < Math.max(m, 1), `maxValue=${m} 越界：${got}`)
    }
  }
})

test('next(2) 在种子 0 上的前 10 个结果（由微软 ExpectedValues 第 0 行推出：阈值 0.5）', () => {
  const r = new DotNetRandom(0)
  const got = Array.from({ length: 10 }, () => r.next(2))
  assert.deepEqual(got, [1, 1, 1, 1, 0, 1, 1, 0, 1, 0])
})

test('next(minValue, maxValue)（范围 ≤ int.MaxValue）= (int)(Sample() * range) + minValue（Net5CompatImpl.cs:30-34）', () => {
  const raw = coreSequence(0, 2000)
  for (const [a, b] of [[-10, 10], [5, 6], [7, 7], [-2147483647, 0], [0, INT_MAX]] as const) {
    const r = new DotNetRandom(0)
    const range = b - a
    for (const v of raw) {
      const got = r.next(a, b)
      assert.equal(got, (Math.trunc(v * SAMPLE_SCALE * range) + a) | 0, `[${a}, ${b})`)
      assert.ok(got >= a && got < Math.max(b, a + 1), `[${a}, ${b}) 越界：${got}`)
    }
  }
})

test('next(minValue, maxValue) 的范围超过 int.MaxValue 时走 GetSampleForLargeRange，恰好消耗两个样本（Net5CompatImpl.cs:35、:358-373）', () => {
  const raw = coreSequence(0, 4)
  const a = -2147483648
  const b = INT_MAX
  let result = raw[0]
  if (raw[1] % 2 === 0) result = -result
  const d = (result + 2147483646) / 4294967293
  const expected = (Math.trunc(d * (b - a)) + a) | 0

  const r = new DotNetRandom(0)
  assert.equal(r.next(a, b), expected)
  assert.equal(r.next(), raw[2], '两个样本之后，下一个 Next() 应当是第 3 个核心样本')
})

test('nextDouble() = 下一个核心样本 × (1.0/int.MaxValue)，且每次恰好消耗一个样本（Net5CompatImpl.cs:84）', () => {
  const raw = coreSequence(0, 2000)
  const r = new DotNetRandom(0)
  for (const v of raw) {
    const d = r.nextDouble()
    assert.equal(d, v * SAMPLE_SCALE)
    assert.ok(d >= 0 && d < 1)
  }
})

test('每个公开调用恰好消耗一个核心样本：next(max)、nextDouble()、next(a,b) 小范围各一个', () => {
  const raw = coreSequence(0, 4)
  const r = new DotNetRandom(0)
  r.next(10)
  r.nextDouble()
  r.next(0, 100)
  assert.equal(r.next(), raw[3])
})

test('非法参数抛 RangeError（Random.cs:72、:90-91 的参数检查）', () => {
  const r = new DotNetRandom(0)
  assert.throws(() => r.next(-1), RangeError)
  assert.throws(() => r.next(5, 4), RangeError)
})

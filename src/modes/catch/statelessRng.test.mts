// `statelessRng.ts` 头注释——移植自 `osu.Game/Utils/StatelessRNG.cs`。官方仓库没有为这个类
// 建测试文件（`$OW_REF_ROOT/osu` `git ls-files | grep -i StatelessRNG` 只有实现文件一个命中），
// 没有可以直接照抄的官方测试向量。这里的黄金向量改用**独立第二实现交叉验证**：
// `.tmp/39cc-fix2-statelessrng-ref.py`（Python，任意精度整数、与本文件的 TS/bigint 实现完全独立
// 编码一遍同一份算法）跑出的结果——两套互不共享代码的实现在同一批 (seed, series) 上给出逐位相同的
// 结果，是比"自洽"更强的证据（能抓住"两边都读对了算法，但某一边的 bigint 掩码/移位写错"这类
// 实现级 bug；抓不住"两边都理解错了算法本身"这类理解级 bug——后者只能靠对照官方源码逐行核对，
// 已在 `statelessRng.ts` 头注释与本文件测试点对点引用 `StatelessRNG.cs` 的对应方法名核对过一遍）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextULong, nextInt, nextSingle } from './statelessRng.ts'

// 与 `.tmp/39cc-fix2-statelessrng-ref.py` 跑出的输出逐字抄——该脚本独立用 Python 的任意精度整数
// 重新实现了 mix()/NextULong()/NextInt()/NextSingle()，与本文件的 bigint 实现是两套互不共享一行
// 代码的实现。
const GOLDEN_VECTORS: ReadonlyArray<{
  seed: number
  series: number
  nextULong: string
  nextInt3: number
  nextInt4: number
  nextSingle: number
}> = [
  { seed: 0, series: 0, nextULong: '15650136630990756192', nextInt3: 0, nextInt4: 0, nextSingle: 0.5326137543 },
  { seed: 1, series: 0, nextULong: '4886142087036452604', nextInt3: 0, nextInt4: 0, nextSingle: 0.8935391903 },
  { seed: -1, series: 0, nextULong: '9535799652848963838', nextInt3: 0, nextInt4: 2, nextSingle: 0.3557280302 },
  { seed: 1337, series: 0, nextULong: '11398836113471254679', nextInt3: 2, nextInt4: 3, nextSingle: 0.3483976722 },
  { seed: 1337, series: 1, nextULong: '17662131034633741548', nextInt3: 0, nextInt4: 0, nextSingle: 0.7466571331 },
  { seed: 42, series: 5, nextULong: '784087353112781903', nextInt3: 2, nextInt4: 3, nextSingle: 0.1636399627 },
  { seed: 2147483647, series: 0, nextULong: '1966923806629345408', nextInt3: 1, nextInt4: 0, nextSingle: 0.4012527466 },
  { seed: -2147483648, series: 0, nextULong: '2233169898750256941', nextInt3: 0, nextInt4: 1, nextSingle: 0.1041134 },
  { seed: 0, series: 1, nextULong: '7436764358489984677', nextInt3: 1, nextInt4: 1, nextSingle: 0.0812781453 },
  { seed: 100, series: 2, nextULong: '13220147335622776857', nextInt3: 0, nextInt4: 1, nextSingle: 0.1224380136 },
]

test('nextULong/nextInt/nextSingle 与独立 Python 交叉实现的黄金向量逐位相同', () => {
  for (const v of GOLDEN_VECTORS) {
    assert.strictEqual(nextULong(v.seed, v.series).toString(), v.nextULong, `nextULong(${v.seed},${v.series})`)
    assert.strictEqual(nextInt(3, v.seed, v.series), v.nextInt3, `nextInt(3,${v.seed},${v.series})`)
    assert.strictEqual(nextInt(4, v.seed, v.series), v.nextInt4, `nextInt(4,${v.seed},${v.series})`)
    const single = nextSingle(v.seed, v.series)
    assert.ok(Math.abs(single - v.nextSingle) < 1e-9, `nextSingle(${v.seed},${v.series})=${single} 应约等于 ${v.nextSingle}`)
  }
})

test('nextInt 恒落在 [0, maxValue) 且对同一 (seed, series) 确定性重复', () => {
  for (let seed = 0; seed < 50; seed++) {
    const a = nextInt(3, seed)
    const b = nextInt(3, seed)
    assert.strictEqual(a, b, `seed=${seed} 两次调用应该相同（无状态）`)
    assert.ok(a >= 0 && a < 3, `seed=${seed}: nextInt(3)=${a} 应落在 [0,3)`)
  }
})

test('nextInt(maxValue<=0) 抛错，不静默返回垃圾值', () => {
  assert.throws(() => nextInt(0, 1))
  assert.throws(() => nextInt(-1, 1))
})

test('series 不同则结果通常不同（不是把 series 参数吞掉不用）', () => {
  let differed = false
  for (let seed = 0; seed < 20; seed++) {
    if (nextULong(seed, 0) !== nextULong(seed, 1)) {
      differed = true
      break
    }
  }
  assert.ok(differed, 'series=0 与 series=1 应该在至少一个 seed 上产出不同结果')
})

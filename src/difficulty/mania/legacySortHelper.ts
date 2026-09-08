// 逐字对照官方 `osu.Game.Rulesets.Mania/MathUtils/LegacySortHelper.cs`（.NET 4.0 `ArraySortHelper`
// 的移植，depth-limited quicksort + heapsort 兜底），**不是**稳定排序。
//
// **为什么必须是这份不稳定排序，不能用 JS 原生 `Array.prototype.sort`**（ES2019 起原生排序保证稳定）：
// `ManiaDifficultyCalculator.CreateDifficultyHitObjects` 用它对同 StartTime（四舍五入到整数）的物件
// 重新排序，`ManiaDifficultyHitObject` 构造函数的注释原文写"intentionally depends on processing
// order to match live"——`diffcalc-test` 夹具里大量同时间多列的 chord，`PreviousHitObjects` 快照的
// 填充顺序直接受这个排序算法的具体比较/交换轨迹影响，换成稳定排序会在同时间物件较多处产生不同的
// 处理顺序，进而算出不同的星级。这个类因此必须是这个特定算法的逐字移植，不能用"效果等价"的排序代替。
//
// 只有本目录（mania 难度计算）用它——taiko/catch 的官方源码里都没有 `LegacySortHelper` 的引用。

const QUICK_SORT_DEPTH_THRESHOLD = 32

export type Comparator<T> = (a: T, b: T) => number

/** 对应 `LegacySortHelper<T>.Sort`：原地排序。 */
export function legacySort<T>(keys: T[], comparer: Comparator<T>): void {
  if (keys.length === 0) return
  depthLimitedQuickSort(keys, 0, keys.length - 1, comparer, QUICK_SORT_DEPTH_THRESHOLD)
}

function swap<T>(a: T[], i: number, j: number): void {
  if (i !== j) {
    const tmp = a[i]
    a[i] = a[j]
    a[j] = tmp
  }
}

function swapIfGreater<T>(keys: T[], comparer: Comparator<T>, a: number, b: number): void {
  if (a !== b && comparer(keys[a], keys[b]) > 0) swap(keys, a, b)
}

function depthLimitedQuickSort<T>(keys: T[], leftIn: number, rightIn: number, comparer: Comparator<T>, depthLimitIn: number): void {
  let left = leftIn
  let right = rightIn
  let depthLimit = depthLimitIn

  do {
    if (depthLimit === 0) {
      heapsort(keys, left, right, comparer)
      return
    }

    let i = left
    let j = right

    const middle = i + ((j - i) >> 1)
    swapIfGreater(keys, comparer, i, middle)
    swapIfGreater(keys, comparer, i, j)
    swapIfGreater(keys, comparer, middle, j)

    const x = keys[middle]

    do {
      while (comparer(keys[i], x) < 0) i++
      while (comparer(x, keys[j]) < 0) j--
      if (i > j) break
      if (i < j) swap(keys, i, j)
      i++
      j--
    } while (i <= j)

    depthLimit--

    if (j - left <= right - i) {
      if (left < j) depthLimitedQuickSort(keys, left, j, comparer, depthLimit)
      left = i
    } else {
      if (i < right) depthLimitedQuickSort(keys, i, right, comparer, depthLimit)
      right = j
    }
  } while (left < right)
}

function heapsort<T>(keys: T[], lo: number, hi: number, comparer: Comparator<T>): void {
  const n = hi - lo + 1

  for (let i = Math.floor(n / 2); i >= 1; i--) downHeap(keys, i, n, lo, comparer)
  for (let i = n; i > 1; i--) {
    swap(keys, lo, lo + i - 1)
    downHeap(keys, 1, i - 1, lo, comparer)
  }
}

function downHeap<T>(keys: T[], iIn: number, n: number, lo: number, comparer: Comparator<T>): void {
  let i = iIn
  const d = keys[lo + i - 1]

  while (i <= Math.floor(n / 2)) {
    let child = 2 * i
    if (child < n && comparer(keys[lo + child - 1], keys[lo + child]) < 0) child++
    if (!(comparer(d, keys[lo + child - 1]) < 0)) break
    keys[lo + i - 1] = keys[lo + child - 1]
    i = child
  }

  keys[lo + i - 1] = d
}

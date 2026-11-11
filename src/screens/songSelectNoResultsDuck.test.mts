/**
 * D344：没有结果占位的压低时机（`songSelectNoResultsDuck.ts`）。
 *
 * 调用方的做法（`SongSelect.svelte`）：每次看到输入之后，用 `isNoResultsPlaceholderShown` 算出这一次占位显示着没有，
 * 再用 `isNoResultsPlaceholderAppearing` 与上一次比，从隐藏变成显示才压；然后把这一次记下来（初值为 false）。
 * `edgesOver` 照这个做法把一串输入喂进去，逐次返回是否该压。期望值都写成字面量。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isNoResultsPlaceholderAppearing, isNoResultsPlaceholderShown, stepNoResultsPlaceholder } from './songSelectNoResultsDuck.ts'

interface Input {
  loading: boolean
  /** 库里谱面集的数量（`sets.length`）。 */
  sets: number
  /** 可见项的数量（`visible.length`）。 */
  visible: number
}

function at(loading: boolean, sets: number, visible: number): Input {
  return { loading, sets, visible }
}

function edgesOver(inputs: readonly Input[]): boolean[] {
  let wasShown = false
  return inputs.map(({ loading, sets, visible }) => {
    const isShown = isNoResultsPlaceholderShown(loading, sets, visible)
    const edge = isNoResultsPlaceholderAppearing(wasShown, isShown)
    wasShown = isShown
    return edge
  })
}

test('占位显示中的判定：加载中一律不显示；库是空的或可见项为 0 才显示', () => {
  assert.equal(isNoResultsPlaceholderShown(true, 0, 0), false)
  assert.equal(isNoResultsPlaceholderShown(true, 3, 0), false)
  assert.equal(isNoResultsPlaceholderShown(false, 0, 0), true)
  assert.equal(isNoResultsPlaceholderShown(false, 3, 0), true)
  assert.equal(isNoResultsPlaceholderShown(false, 3, 2), false)
})

test('进场时库是空的：加载中不压，加载完那一刻压一次（占位初始隐藏，空库也是这个占位）', () => {
  assert.deepEqual(edgesOver([at(true, 0, 0), at(false, 0, 0), at(false, 0, 0)]), [false, true, false])
})

test('进场筛选即无结果：加载完、第一次筛选没有结果，压一次', () => {
  assert.deepEqual(edgesOver([at(true, 3, 0), at(false, 3, 0)]), [false, true])
})

test('加载中：即使库是空的或可见项为 0 也不压', () => {
  assert.deepEqual(edgesOver([at(true, 0, 0), at(true, 3, 0), at(true, 3, 0)]), [false, false, false])
})

test('有 → 无：从有结果变成没结果的那一刻压一次', () => {
  assert.deepEqual(edgesOver([at(false, 3, 2), at(false, 3, 0)]), [false, true])
})

test('无 → 有：不压（进场即无结果那一次压过了，之后变成有结果不压）', () => {
  assert.equal(isNoResultsPlaceholderAppearing(true, false), false)
  assert.deepEqual(edgesOver([at(false, 3, 0), at(false, 3, 2)]), [true, false])
})

test('一直无：只压一次（占位已经显示着，官方也不再压）', () => {
  assert.deepEqual(edgesOver([at(false, 3, 2), at(false, 3, 0), at(false, 3, 0), at(false, 3, 0)]), [false, true, false, false])
})

test('无 → 有 → 无：压两次（进场即无结果压一次，变成有结果之后再变无结果压一次）', () => {
  assert.deepEqual(edgesOver([at(false, 3, 0), at(false, 3, 2), at(false, 3, 0)]), [true, false, true])
})

// 43y（D347 连带）：回到选歌页时占位是否已经显示着，决定还压不压。官方回来时实例没重建，占位保持离开前的显示 / 隐藏，只在隐藏变显示时压
// （`SongSelect.cs:912-926`）；本站重新挂载后，第一次读完库之前（`loading`）占位状态要原样带着，不能被「加载中 = 不显示」盖成假。
// `stepsOver` 照 `SongSelect.svelte` 的做法：初值是离开前的占位状态（进场 = 假），每次输入调 `stepNoResultsPlaceholder`，把返回的 `shown` 记下来。

function stepsOver(initiallyShown: boolean, inputs: readonly Input[]): { appearing: boolean[]; shown: boolean[] } {
  let wasShown = initiallyShown
  const appearing: boolean[] = []
  const shown: boolean[] = []
  for (const { loading, sets, visible } of inputs) {
    const step = stepNoResultsPlaceholder(wasShown, loading, sets, visible)
    appearing.push(step.appearing)
    shown.push(step.shown)
    wasShown = step.shown
  }
  return { appearing, shown }
}

test('回来时占位已经显示着（离开前没有结果）：加载中占位状态不变，读完仍无结果也不压', () => {
  const run = stepsOver(true, [at(true, 3, 0), at(true, 3, 0), at(false, 3, 0), at(false, 3, 0)])
  assert.deepEqual(run.appearing, [false, false, false, false])
  assert.deepEqual(run.shown, [true, true, true, true])
})

test('回来时占位已经显示着：读完发现有结果了，占位收起；之后再变没有结果，压一次', () => {
  const run = stepsOver(true, [at(true, 3, 0), at(false, 3, 2), at(false, 3, 0)])
  assert.deepEqual(run.appearing, [false, false, true])
  assert.deepEqual(run.shown, [true, false, true])
})

test('回来时占位是隐藏的（离开前有结果）：加载中不压，读完没有结果了（比如玩过之后被筛掉）压一次', () => {
  const run = stepsOver(false, [at(true, 3, 0), at(false, 3, 0), at(false, 3, 0)])
  assert.deepEqual(run.appearing, [false, true, false])
  assert.deepEqual(run.shown, [false, true, true])
})

test('从主菜单进来（初值隐藏）与原有语义一致：空库、加载完那一刻压一次', () => {
  const run = stepsOver(false, [at(true, 0, 0), at(false, 0, 0), at(false, 0, 0)])
  assert.deepEqual(run.appearing, [false, true, false])
})

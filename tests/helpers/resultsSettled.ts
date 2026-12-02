// 结算页的数字会滚动（#17 PR-1）：总分、准确率、最大连击、判定计数在入场时间线里从 0 滚到终值（`src/screens/results/resultsRolling.ts`）。
// 要读终值的用例先等这一步：根节点的 `data-elapsed` 是结算页时钟（`Results.svelte` 的 `$clock`），时间线与最后一项滚动都走完之后写成 `Infinity`。
// 不播时间线的结算页（成绩详情页、autoplay 回放）数字本来就是终值，但这个属性照样会走到 `Infinity`，所以对它们同样可用。
import { expect, type Page } from '@playwright/test'

/** 等结算页的时间线与数字滚动全部走完（`data-elapsed="Infinity"`）。读 `results-score` 等数字之前调。 */
export async function waitForResultsSettled(page: Page, timeout = 15_000): Promise<void> {
  await expect(page.getByTestId('results')).toHaveAttribute('data-elapsed', 'Infinity', { timeout })
}

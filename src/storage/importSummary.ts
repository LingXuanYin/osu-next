// 导入结束形态的判定（38h 段 A，裁定 R3、R5、R6；A2 改为看令牌）。纯函数：输入 importOszFiles 的结果与读文件失败数，
// 输出进度卡的结束状态与要显示的计数。文案由 SongSelect 按状态写（段 B 由 impeccable 定稿）。
//
// 规则照官方 RealmArchiveModelImporter.cs:158-191 的 `finally`（按 imported 的个数分支，取消看令牌）：
//   - 有成功 ⇒ 'done'，完成态（官方 :172-191，不论有没有取消）。有文件因取消没处理时，文案写「已导入 k 个（共 N 个）」
//     （`someUnprocessed`）；否则写原来的完成文案。
//   - 零成功且令牌已取消 ⇒ 'cancelled'：取消态外观，文案保留最后的进度文字（官方 :162-165，不改文案）；
//   - 零成功且令牌未取消 ⇒ 'failed'：取消态外观，文案「导入失败」（官方 :166-170）。
// 「成功」= 导入、替换、重复：官方 imported 列表里，重复返回已有模型，非 null 即计入（:135-136）。
// 「失败」= 失败的 outcome（解析失败与库读写失败都算），加读文件失败的个数（10b 裁定 2 把读失败算进失败个数；
// 它不进 importOszFiles，没有 outcome）。因取消没处理的文件既不算成功也不算失败。

import type { ImportOutcome, ImportResult } from './import.ts'

export interface ImportSummaryInput {
  /** `importOszFiles` 的结果：outcomes、cancelled（令牌状态）、unprocessed（因取消没处理的个数）。 */
  readonly result: ImportResult
  /** 选中的全部文件数，读失败的也算在内（进度的分母；官方 `tasks.Length`）。 */
  readonly total: number
  /** 读文件失败的个数：它不进 importOszFiles，没有 outcome。 */
  readonly readFailed: number
}

export type ImportEndState = 'done' | 'cancelled' | 'failed'

export interface ImportSummary {
  readonly state: ImportEndState
  /** 成功的个数：导入、替换、重复。 */
  readonly successCount: number
  /** 失败的个数：失败的 outcome 加读文件失败，不含因取消没处理的文件。 */
  readonly failedCount: number
  readonly total: number
  /** 确实有文件因取消没有处理（与状态无关）。完成态时它决定文案：真则写「已导入 k 个（共 N 个）」，假则写原来的完成文案。 */
  readonly someUnprocessed: boolean
}

export function summarizeImport({ result, total, readFailed }: ImportSummaryInput): ImportSummary {
  let successCount = 0
  let failedOutcomeCount = 0
  for (const outcome of result.outcomes) {
    if (outcome.kind === 'failed') failedOutcomeCount++
    else successCount++
  }
  const state: ImportEndState = successCount > 0 ? 'done' : result.cancelled ? 'cancelled' : 'failed'
  return {
    state,
    successCount,
    failedCount: failedOutcomeCount + readFailed,
    total,
    someUnprocessed: result.unprocessed > 0,
  }
}

/** 完成通知点开后要选中的谱面集：按处理顺序第一个成功的 outcome（官方 `RealmArchiveModelImporter.cs:181-189` 的
 *  `PresentImport(imported)` → `OsuGame.cs:1072` `PresentBeatmap(items.First().Value)`；重复返回库里已有的模型，也在 `imported` 里，`:135-136`）。
 *  没有成功的返回 `null`：官方 `imported.Count > 0` 才挂点击动作（`:181`）。 */
export function firstImportedSetId(outcomes: readonly ImportOutcome[]): string | null {
  for (const outcome of outcomes) {
    if (outcome.kind === 'imported' || outcome.kind === 'replaced') return outcome.id
    if (outcome.kind === 'duplicate') return outcome.existingId
  }
  return null
}

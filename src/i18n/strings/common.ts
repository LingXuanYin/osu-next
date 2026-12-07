// 33 段 A：跨区域共用的几条文案（官方 `osu.Game/Localisation/CommonStrings.cs`）。别的区域需要同一条时 import 这里，不要各自再定义一遍；
// 要新增共用条目请开在自己区域的 `strings/<area>.ts` 里（本文件由段 A 维护，段 B–E 不改，避免合并冲突）。
// 目录约定与取词规则见 `../core.ts` 头注释。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/common.ts'
import ko from '../locales/ko/common.ts'
import zh from '../locales/zh/common.ts'

export const CommonStrings = {
  /** `CommonStrings.General`（`CommonStrings.cs:190`）。设置页「通用」分区与各分区下的「通用」小节同一条。 */
  general: msg('common.general', 'General'),
  /** `CommonStrings.Back`。 */
  back: msg('common.back', 'Back'),
  /** `CommonStrings.Close`（#192：手机浮层顶栏的关闭钮，`src/shell/mobile/OverlayHeader.svelte`）。 */
  close: msg('common.close', 'Close'),
}

registerTranslations({ zh, ja, ko })

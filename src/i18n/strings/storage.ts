// 33 段 D：存储与导入（`src/storage/`）里会到达界面的文案——导入进度卡与完成通知（`importFlow.ts`）、重导入跳过的说明、存储失败的四句用户文案（`storageFailure.ts`）。
// 英文原文：官方有同名界面元素的照官方 `RealmArchiveModelImporter.cs` 的通知字面量（出处写在条目上），没有的自写；`zh` 逐字等于迁移前界面上的中文。

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/storage.ts'
import ko from '../locales/ko/storage.ts'
import zh from '../locales/zh/storage.ts'

export const StorageStrings = {
  // ---- 导入进度卡（官方 `RealmArchiveModelImporter.cs:626` 的 `import is paused due to gameplay...`、`:158-191` 的完成 / 失败通知）----
  beatmapImportPaused: msg('storage.import.beatmap_paused', 'Beatmap import is paused due to gameplay…'),
  skinImportPaused: msg('storage.import.skin_paused', 'Skin import is paused due to gameplay…'),
  nothingFound: msg('storage.import.nothing_found', 'No importable beatmaps found'),
  // 118 E-16：进行中与完成的文案照官方形状（`RealmArchiveModelImporter.cs:116` 准备中、`:139` 进度、`:174-183` 完成与「Click to view.」）。
  beatmapInitialising: msg('storage.import.beatmap_initialising', 'Beatmap import is initialising...'),
  beatmapProgress: msg('storage.import.beatmap_progress', 'Imported {completed} of {total} beatmaps'),
  skinInitialising: msg('storage.import.skin_initialising', 'Skin import is initialising...'),
  skinProgress: msg('storage.import.skin_progress', 'Imported {completed} of {total} skins'),
  importFailed: msg('storage.import.failed', 'Import failed'),
  /** 只有一个谱面集：写它的显示名「艺术家 - 标题 (谱师)」（官方 `GetDisplayString`，`BeatmapMetadataInfoExtensions.cs:57-65`）。 */
  beatmapImportedOne: msg('storage.import.beatmap_imported_one', 'Imported {name}!'),
  beatmapImportedMany: msg('storage.import.beatmap_imported_many', 'Imported {count} beatmaps!'),
  importCompleteWithFailures: msg('storage.import.complete_with_failures', 'Import complete, {count} failed'),
  /** 完成卡可点（跳到导入的谱面集）时接在文案后面（官方 `CompletionText += " Click to view."`，`:181-183`）。 */
  beatmapClickToView: msg('storage.import.click_to_view', ' Click to view.'),
  importedPartial: msg('storage.import.imported_partial', 'Imported {count} of {total}'),
  /** 英文有单复数，所以拆两条；别的语言两条同文。 */
  badFilesOne: msg('storage.import.bad_files_one', '{count} file failed to import (unreadable, not a valid .osz, or no parsable difficulty)'),
  badFilesOther: msg('storage.import.bad_files_other', '{count} files failed to import (unreadable, not a valid .osz, or no parsable difficulty)'),

  // ---- 皮肤导入（官方 `RealmArchiveModelImporter.cs:172-181` 的完成文案形状，`Click to view.` 对应「点击使用」）----
  skinReadFailed: msg(
    'storage.skin.read_failed',
    'Failed to load skin ({name}): the file cannot be read (it was moved or changed after being selected)',
  ),
  skinLoadFailed: msg('storage.skin.load_failed', 'Failed to load skin ({name}): {reason}'),
  skinImportedOne: msg('storage.skin.imported_one', 'Imported skin "{name}"'),
  skinImportedMany: msg('storage.skin.imported_many', 'Imported {count} skins'),
  skinClickToUse: msg('storage.skin.click_to_use', ', click to use'),
  skinClickToUseNamed: msg('storage.skin.click_to_use_named', ', click to use "{name}"'),

  // ---- 重导入跳过的说明（35 号票）----
  reimportDuplicate: msg(
    'storage.reimport.duplicate',
    '{filename}: identical to a beatmap set already in the library, skipped; your scores are not affected.',
  ),

  // ---- 存储失败的四句用户文案（10b，裁定 4）----
  failureQuota: msg(
    'storage.failure.quota',
    'Not enough storage space, the data was not saved - select an unused beatmap set in song select, open "Options" at the bottom, choose "Delete whole beatmap set", then try again.',
  ),
  failureReadWrite: msg(
    'storage.failure.read_write',
    'An error occurred while reading or writing local data, the data may not have been saved or read - refresh the page and try again.',
  ),
  failureUnavailable: msg(
    'storage.failure.unavailable',
    'The browser does not let this site use local storage, so beatmaps, scores and settings cannot be kept - allow this site to store data in the browser settings, then refresh the page.',
  ),
  failureUnknown: msg(
    'storage.failure.unknown',
    'Local storage hit an error that could not be classified, the data may not have been saved - refresh the page and try again.',
  ),
}

registerTranslations({ zh, ja, ko })

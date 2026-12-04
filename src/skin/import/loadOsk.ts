// `.osk` 皮肤包的纯客户端解压 + 解析——与 `src/beatmap/osz.ts` 同构（都是 fflate 本地解压），
// 不同数据形态（皮肤包没有"难度"这个概念，只有一份 `skin.ini` + 一堆素材文件）。**总函数**：
// 任何失败（压缩包本身损坏、内部字节不是合法 zip、skin.ini 解析异常）都落进 `{ ok: false }`，
// 绝不抛出——验收条件"导入损坏的 .osk 不破坏现有外观"要求调用方能安全地无脑调用本函数。

import { unzipSync } from 'fflate'
import { parseSkinIni } from '../ini/legacySkinDecoder.ts'
import { parseManiaSkinIni } from '../ini/legacyManiaSkinDecoder.ts'
import { indexSkinArchiveFiles, LegacySkinLayer, resolveUserSkinComboColours } from './LegacySkinLayer.ts'

export interface LoadOskSuccess {
  ok: true
  skin: LegacySkinLayer
  name: string
  creator: string
  /** 压缩包里的全部条目（路径 → 字节，含目录条目）。39l：皮肤库按它算判重的键与文件摘要，不必再解压一遍。 */
  files: ReadonlyMap<string, Uint8Array>
}

export interface LoadOskFailure {
  ok: false
  error: string
}

export type LoadOskResult = LoadOskSuccess | LoadOskFailure

/**
 * 包里没有 `skin.ini` 条目时解码用的文本。官方 `Skin.cs:108-116`：找不到 `skin.ini` 时
 * `LegacyVersion = LATEST_VERSION`、`IsLatestVersion = true`，版本取最新（2.7），不是 1.0。
 * 这里借 `Version: latest` 的既有解析路径（`legacySkinDecoder.ts` 的 `handleGeneralLine`）得到同一结果，
 * 不另定版本号常量。文件在、只是没写 `Version` 时官方是 1.0（`LegacySkinDecoder.cs:69-70`），那一条走空文本。
 */
const MISSING_SKIN_INI_VERSION_TEXT = '[General]\nVersion: latest\n'

/** 返回包里 `skin.ini` 的文本；包里没有这个条目时返回 `null`，与"文件在、内容为空"区分开。
 *  只认根目录（剥掉包装文件夹之后）的那份：官方 `Skin.cs:100` 从皮肤的文件 store 里按名字 `skin.ini` 取，store 的键与素材同一套
 *  （`indexSkinArchiveFiles`），`__MACOSX/skin.ini`、`Extra/skin.ini` 都不是它。`files` 本身（存库、判重用）保持原始条目名。 */
function findSkinIniText(files: ReadonlyMap<string, Uint8Array>): string | null {
  const bytes = indexSkinArchiveFiles(files).get('skin.ini')
  if (bytes === undefined) return null
  try {
    return new TextDecoder('utf-8').decode(bytes)
  } catch {
    // 非 fatal 模式的 `TextDecoder` 对非法 UTF-8 只会替换成 U+FFFD、不抛，这里只是兜底。
    // 文件确实在，所以按"在、内容为空"处理（版本 1.0），不能当成"没有 skin.ini"（版本最新）。
    return ''
  }
}

/**
 * 解压并解析一份 `.osk`（本质是 zip）皮肤包。**永不抛出**——`unzipSync` 遇到损坏字节会抛错，
 * 这里整体包一层 try/catch，返回 `{ ok: false, error }` 而不是让调用方也必须记得包一层。
 * `skin.ini` 缺失时仍然成功（版本按官方取最新，见 `MISSING_SKIN_INI_VERSION_TEXT`），
 * 只有 zip 本身解不开才算失败。
 */
export function loadOsk(data: ArrayBuffer | Uint8Array): LoadOskResult {
  try {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    const unzipped = unzipSync(bytes)
    const files = new Map<string, Uint8Array>(Object.entries(unzipped))

    const iniText = findSkinIniText(files)
    const ini = parseSkinIni(iniText ?? MISSING_SKIN_INI_VERSION_TEXT, { onWarning: () => {} })
    const maniaConfigs = parseManiaSkinIni(iniText ?? '', { onWarning: () => {} })
    const comboColours = resolveUserSkinComboColours(ini)

    const skin = new LegacySkinLayer({ files, ini, comboColours, maniaConfigs })
    return { ok: true, skin, name: ini.general.name, creator: ini.general.creator, files }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

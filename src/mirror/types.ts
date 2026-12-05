// #31：第三方镜像站的共用类型。本目录只做纯逻辑（可在 node 里测），不碰 DOM，网络由调用方注入的 `fetch` 提供。
//
// 这是本项目自己加的功能（官方对应物是 `BeatmapListingOverlay`，数据源是 osu! 官方 API）。#133 起登录了 osu! 账号时搜索可以走官方
// `beatmapsets/search`（经本站中转，`officialSearch.ts`）；下载仍只走第三方镜像站。偏离登记见 `PRODUCT.md`。

import type { RulesetId } from '../beatmap/types.ts'

/** 三个镜像：Mino（catboy.best）、osu.direct、SayoBot。SayoBot 只做兜底（搜索没有难度与星级，下载很慢），不能被用户锁定。 */
export type MirrorId = 'mino' | 'osudirect' | 'sayobot'

/** #133：搜索源。`official` = osu! 官方 `beatmapsets/search`（经中转、要登录），只做搜索，不做下载。 */
export type SearchSourceId = MirrorId | 'official'

/** 设置里的选择：自动（随机分摊）或锁定其中一个。下载源只用它。 */
export type MirrorSetting = 'auto' | 'mino' | 'osudirect'

/** #133 浏览源（搜索）的设置：镜像的那几种，外加锁定官方。官方只在中转启用时可选（`policy.ts` 的 `effectiveBrowseSetting`）。 */
export type BrowseSetting = MirrorSetting | 'official'

/** #133 官方搜索的翻页游标：响应里 `cursor` 对象的键值（值一律转成字符串），原样发回（`officialSearch.ts`）。 */
export type OfficialCursor = Readonly<Record<string, string>>

/** 官方 `SearchCategory` 去掉要登录的 Favourites 与 Mine（`SearchCategory.cs:10-44`）。 */
export type ListingCategory = 'any' | 'leaderboard' | 'ranked' | 'qualified' | 'loved' | 'pending' | 'wip' | 'graveyard'

export type ListingStatus = 'graveyard' | 'wip' | 'pending' | 'ranked' | 'approved' | 'qualified' | 'loved'

export interface ListingQuery {
  readonly text: string
  readonly ruleset: RulesetId | 'any'
  readonly category: ListingCategory
  /** 已经拿到的条数（两家都按条数翻页）。 */
  readonly offset: number
  readonly limit: number
  /** #133 官方源的翻页游标：`null` / 缺省 = 第一页。官方不按条数翻页，偏移对它没有意义。 */
  readonly officialCursor?: OfficialCursor | null
}

export interface ListingDifficulty {
  readonly mode: RulesetId
  readonly version: string
  readonly stars: number
}

/** 一张卡片需要的字段（与镜像无关）。 */
export interface ListingCard {
  readonly setId: number
  readonly title: string
  readonly titleUnicode: string
  readonly artist: string
  readonly artistUnicode: string
  readonly creator: string
  readonly status: ListingStatus
  /** 镜像没给（SayoBot 的列表）时为 `null`。 */
  readonly hasVideo: boolean | null
  /** 镜像没给（SayoBot 的列表）时为 `null`。 */
  readonly difficulties: readonly ListingDifficulty[] | null
  readonly coverUrl: string
  readonly previewUrl: string
}

/** `signedOut`、`throttled` 只来自官方源（#133）：没登录 / 会话被清，本站自己的每分钟限额用完。 */
export type MirrorErrorKind = 'network' | 'timeout' | 'http' | 'parse' | 'signedOut' | 'throttled'

/** 一次镜像请求失败。浏览器里两家的错误响应都没有 CORS 头，所以多数失败只会是 `network`（`TypeError: Failed to fetch`），分不出原因。
 *  #133：`mirror` 也可能是 `official`（官方搜索源，只在搜索里出现）。 */
export class MirrorError extends Error {
  readonly mirror: SearchSourceId
  readonly kind: MirrorErrorKind
  readonly status: number | null
  constructor(mirror: SearchSourceId, kind: MirrorErrorKind, message: string, status: number | null = null) {
    super(message)
    this.name = 'MirrorError'
    this.mirror = mirror
    this.kind = kind
    this.status = status
  }
}

/** 所有候选镜像都失败了。`failures` 按尝试顺序。 */
export class AllMirrorsFailedError extends Error {
  readonly failures: readonly MirrorError[]
  constructor(failures: readonly MirrorError[]) {
    super(`all mirrors failed: ${failures.map((f) => `${f.mirror} (${f.kind})`).join(', ')}`)
    this.name = 'AllMirrorsFailedError'
    this.failures = failures
  }
}

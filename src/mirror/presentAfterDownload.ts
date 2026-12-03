// 73a：谱面列表里「下载导入完成 / 点库里已有的卡片」之后跳到选歌页并选中那一集（#73 第 3 条）。纯决策，依赖全部注入（`appPresent.ts` 接真实的库与信箱）。
//
// 官方对应：导入完成通知可点，点了走 `OsuGame.PresentBeatmap`（`RealmArchiveModelImporter.cs:181-189`、`OsuGame.cs:704-772`），由 `PerformFromScreen` 把屏幕退到选歌页或主菜单再选中，
// 并先关掉所有浮层（`PerformFromMenuRunner.cs:70-129`）。谱面卡片的「去谱面」按钮同样是 `PresentBeatmap`（`GoToBeatmapButton.cs`）。
// 本仓走同一个信箱（`shell/presentBeatmap.ts`：`App.svelte` 切屏、关浮层，`SongSelect.svelte` 选中）。
//
// 自动跳转（下完自己跳）的三个条件：
//   · 队列空——连下几个时等这一批全部结束（最后一个成功、失败或取消都算）才跳，跳到这一批里最后导入成功的那个，不在中途把用户拽走；一个都没成功就不跳；
//   · 下完那一刻谱面列表还开着——用户已经关掉列表、在主菜单或结算页上看别的东西，就不把人拽走，只留「导入完成，点击查看」通知；
//   · 不在游玩屏上——信箱的路由在游玩屏上会退出这一局（`App.svelte` 的 `routePresentRequest`），自动跳转绝不能打断游玩，此时什么也不写（信箱留存请求，之后会被误消费）。
// 卡片点击是用户的明确动作，不受游玩限制（与点通知同一条路径）。
//
// 两条路径对浮层的态度不同（所有者 2026-12-03 的要求）：
//   · 自动跳转：谱面列表**保持开着**，用户可以接着翻、接着下；屏幕在背后切到选歌页并选中新谱面，点唱机换成它的音乐（`keepOverlays: true`）。官方对应的完成通知没有这条自动路径，
//     只有「点通知才 `PresentBeatmap`」（`RealmArchiveModelImporter.cs:181-189`），那一条路径会先关掉所有浮层；自动路径不关是本站按所有者要求做的偏离。
//   · 点库里已有的卡片：照官方 `PresentBeatmap`，先收起浮层再跳（`keepOverlays: false`，与点通知同一条路径）。

/** 自动跳转的两道门：谱面列表开着，且屏幕是主菜单、选歌页或结算页（游玩含载入、暂停，与开场都不行）。 */
export function autoPresentAllowedFor(screenName: string, listingOpen: boolean): boolean {
  return listingOpen && (screenName === 'menu' || screenName === 'select' || screenName === 'results')
}

export interface PresentDeps {
  /** 此刻允许自动跳转吗（现读）。 */
  canAutoPresent(): boolean
  /** 在线集合号 → 谱面库里那一份的 id；库里没有返回 `null`。 */
  findLibrarySetId(onlineSetId: number): Promise<string | null>
  /** 自动跳转之前：这一集的试听（谱面列表卡片的 `b.ppy.sh` 预览）还在响就停掉。点唱机在试听期间只记下「当前曲目已换」、不出声（`jukebox.ts` 的 `holdForPreview`），
   *  浮层不再因跳转而收起，没有别的东西会替它放回；已经下完的这一集再放远程预览没有意义，让点唱机接着放它自己的音乐。别的卡片的试听不动（用户还在听）。 */
  settleBeforePresent(onlineSetId: number): void
  /** 写信箱请求。`keepOverlays`：背后换屏选中，但不收起开着的浮层（自动跳转为真，点卡片为假）。 */
  present(librarySetId: string, options: { keepOverlays: boolean }): void
}

export interface Presenter {
  /** `downloads.subscribeBatchImported` 的监听器：参数是这一批里最后导入成功的集合号。 */
  onBatchImported(onlineSetId: number): Promise<void>
  /** 点库里已有的卡片。找到并发出请求返回 `true`。 */
  presentLocal(onlineSetId: number): Promise<boolean>
}

export function createPresenter(deps: PresentDeps): Presenter {
  return {
    async onBatchImported(onlineSetId) {
      if (!deps.canAutoPresent()) return
      const id = await deps.findLibrarySetId(onlineSetId)
      // 查库的这一小段时间里用户可能已经开局：再看一次。
      if (id === null || !deps.canAutoPresent()) return
      deps.settleBeforePresent(onlineSetId)
      deps.present(id, { keepOverlays: true })
    },
    async presentLocal(onlineSetId) {
      const id = await deps.findLibrarySetId(onlineSetId)
      if (id === null) return false
      deps.present(id, { keepOverlays: false })
      return true
    },
  }
}

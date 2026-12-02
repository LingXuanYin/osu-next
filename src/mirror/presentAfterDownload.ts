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

/** 自动跳转的两道门：谱面列表开着，且屏幕是主菜单、选歌页或结算页（游玩含载入、暂停，与开场都不行）。 */
export function autoPresentAllowedFor(screenName: string, listingOpen: boolean): boolean {
  return listingOpen && (screenName === 'menu' || screenName === 'select' || screenName === 'results')
}

export interface PresentDeps {
  /** 此刻允许自动跳转吗（现读）。 */
  canAutoPresent(): boolean
  /** 在线集合号 → 谱面库里那一份的 id；库里没有返回 `null`。 */
  findLibrarySetId(onlineSetId: number): Promise<string | null>
  /** 写信箱请求。 */
  present(librarySetId: string): void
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
      deps.present(id)
    },
    async presentLocal(onlineSetId) {
      const id = await deps.findLibrarySetId(onlineSetId)
      if (id === null) return false
      deps.present(id)
      return true
    },
  }
}

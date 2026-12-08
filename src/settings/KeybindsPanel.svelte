<script lang="ts">
  // 32 号票：改键面板——游玩动作（多槽位、按 `(ruleset, variant)` 独立存储）与全局快捷键
  // （按分类分组、全部可重绑）共用同一套交互：点击槽位 → 捕获下一次物理输入 → 校验 → 冲突则弹
  // 确认弹窗，否则直接写入差量存储。没有 `design/screen-settings.html` 静态稿可依据（本项目当前
  // 15 份区域草稿里没有覆盖设置页），布局是参照 `design/component-panel.html`/`component-button.html`
  // 的既有视觉语言直接手搭的，不是照抄某份具体设计稿——按 CLAUDE.md「偏离需标已知偏离」的要求，
  // 这里整体标一次「已知偏离：无官方对应设计稿」，而不是逐处标注。
  //
  // Chord 捕获算法见 `keybindEditorLogic.ts` 的 `ChordCapture`：键盘/鼠标共用同一套"按下→释放"
  // 状态机，滚轮在同一事件循环内连续调用一次 press+release 模拟"瞬间点击"。

  import {
    rulesetDefaults,
    maniaSingleStageDefaults,
    globalDefaults,
    resolveRulesetBindings,
    resolveGlobalBindings,
    rulesetOverrideKey,
    globalOverrideKey,
    GLOBAL_CATEGORIES,
    type RulesetName,
    type RulesetScope,
    type RulesetActionId,
    type GlobalCategory,
    type Slot,
    type KeyChord,
    type RulesetKeyBindingOverrides,
    type GlobalShortcutOverrides,
  } from './keybinds.ts'
  import { ChordCapture, capturePointerEffect, evaluateBinding, formatSlot, withSlotCleared, withSlotReplaced } from './keybindEditorLogic.ts'
  import { physicalKeyFromKeyboardEvent, physicalKeyFromMouseButton, physicalKeyFromWheelEvent } from './inputEvents.ts'
  import { getSetting, setSetting, subscribeSetting } from './store.ts'
  import { SETTINGS_SCHEMA } from './schema.ts'
  // 32c（D254 前半）：改键行显示动作的中文描述，不显示内部 id；描述与出处见 `actionDescriptions.ts`。
  import { actionDescription } from './actionDescriptions.ts'
  import { t } from '../i18n/index.ts'
  import type { Message } from '../i18n/core.ts'
  import { KeybindsPanelStrings as K } from '../i18n/strings/keybindsPanel.ts'
  // 32d 2b（D304）：本面板现在住在改键子面板里（`SettingsScreen.svelte`）。子面板顶部的搜索框把查询词传进来，按动作名与键位文字过滤行
  // （官方 `KeyBindingRow.cs:76` 的 FilterTerms，规则见 `keybindSubPanel.ts`）。过滤只作用于当前标签页与规则集下的行。
  import { keyBindingRowMatches, keyBindingRowTerms } from './keybindSubPanel.ts'
  // 32f：每行的「恢复默认」是设置条目同一个按钮组件（官方 `KeyBindingRow` 的 `SettingsRevertToDefaultButton`，`KeyBindingRow.cs:122-128`），整行等于缺省时隐藏；
  // 分类末尾的「全部恢复」照官方 `KeyBindingsSubsection.cs:62-85`。判定与恢复怎么落在 `revertToDefault.ts`。
  import RevertToDefaultButton from './RevertToDefaultButton.svelte'
  import KeyBindingConflictPopover, { type ConflictPopoverInfo } from './KeyBindingConflictPopover.svelte'
  import Dropdown from '../shell/Dropdown.svelte'
  import { categoryResetEnabled, planRowRestore, slotsAtDefault } from './revertToDefault.ts'
  // 44 段 E：官方 `KeyBindingRow`（`pinned-b11b274d`）——按键槽 `KeyButton` 只悬停（`KeyBindingRow.KeyButton.cs:86`）；抓键时每次按下（非重复）从四个按键样本里随机播一个（`KeyBindingRow.cs:246-248,360-367`，
  // 鼠标键与滚轮不响）；冲突提示 `KeyBindingConflictPopover` 弹出播错误样本（`:44`），收起播缺省的收起样本。设置抽屉根上的委托 action 见 `data-ui-sounds="own"` 就跳过按键槽；
  // 其余按钮（标签页、取消 / 清除、全部恢复、冲突提示的两颗按钮）都是普通按钮，走委托的 button 集。
  import { hoverSounds } from '../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { randomKeyPressSample } from '../audio/ui/textInputSounds.ts'

  interface Props {
    /** 子面板搜索框里的词；空串全部显示。 */
    query?: string
  }
  let { query = '' }: Props = $props()

  type Tab = 'ruleset' | 'global'

  let tab = $state<Tab>('ruleset')
  let ruleset = $state<RulesetName>('osu')
  let maniaVariant = $state(4)
  let globalCategory = $state<GlobalCategory>('general')
  // 46i：三个下拉的选项表（顺序与文案沿用原生 <select> 的 <option>）。
  const RULESET_OPTIONS: readonly { value: RulesetName; label: string }[] = [
    { value: 'osu', label: 'osu!' },
    { value: 'taiko', label: 'taiko' },
    { value: 'catch', label: 'catch' },
    { value: 'mania', label: 'mania' },
  ]
  const MANIA_VARIANT_OPTIONS: readonly { value: number; label: string }[] = Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: `${i + 1}K` }))
  // 50d：分类下拉的标签是官方小节名（`InputSettingsStrings.cs:30-50`），不是原始分类 id；随界面语言走，所以是 `$derived`。
  const GLOBAL_CATEGORY_LABELS: Readonly<Record<GlobalCategory, Message>> = {
    general: K.categoryGeneral,
    overlays: K.categoryOverlays,
    inGame: K.categoryInGame,
    replay: K.categoryReplay,
    songSelect: K.categorySongSelect,
    audioControl: K.categoryAudio,
  }
  const globalCategoryOptions: readonly { value: GlobalCategory; label: string }[] = $derived(
    GLOBAL_CATEGORIES.map((category) => ({ value: category, label: t(GLOBAL_CATEGORY_LABELS[category]) })),
  )

  // 覆盖表与冲突弹窗必须是 `$state.raw`（32e 追加票，`.scratch/rebuild/issues/32e-keybind-override-clone-error.md`）：
  // 它们只整体替换、从不原地修改；`$state` 会把其中的数组与槽位对象深代理，代理被 `{ ...overrides, [key]: slots }`
  // 原样带进下一次写入，`setSetting()` 落盘时 IndexedDB 结构化克隆抛 DataCloneError，改键只在内存里生效。
  // 同类先例：`App.svelte` 的 `playLoaderBeatmap`、`SongSelect.svelte` 的 `selection`。
  let rulesetOverrides = $state.raw<RulesetKeyBindingOverrides>(getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))
  let globalOverrides = $state.raw<GlobalShortcutOverrides>(getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))

  $effect(() => {
    const u1 = subscribeSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, (v) => (rulesetOverrides = v))
    const u2 = subscribeSetting(SETTINGS_SCHEMA.globalShortcutOverrides, (v) => (globalOverrides = v))
    return () => {
      u1()
      u2()
    }
  })

  let scope = $derived<RulesetScope>({ ruleset, variant: ruleset === 'mania' ? maniaVariant : 1 })
  let rulesetActionIds = $derived(ruleset === 'mania' ? maniaSingleStageDefaults(maniaVariant).map((d) => d.action) : rulesetDefaults(scope).map((d) => d.action))
  let rulesetBindings = $derived(resolveRulesetBindings(scope, rulesetOverrides))
  let globalActionIds = $derived(globalDefaults(globalCategory).map((d) => d.action))
  let globalBindings = $derived(resolveGlobalBindings(globalCategory, globalOverrides))

  let actionIds = $derived(tab === 'ruleset' ? rulesetActionIds : globalActionIds)
  let bindings = $derived(tab === 'ruleset' ? rulesetBindings : globalBindings)
  /** 当前分类每个动作的缺省槽位（恢复默认与「等于缺省」的判定用）。 */
  function currentDefaults(): ReadonlyArray<{ readonly action: string; readonly slots: readonly Slot[] }> {
    if (tab === 'global') return globalDefaults(globalCategory)
    return ruleset === 'mania' ? maniaSingleStageDefaults(maniaVariant) : rulesetDefaults(scope)
  }
  let defaultSlots = $derived(new Map(currentDefaults().map((d) => [d.action, d.slots] as const)))
  const rowAtDefault = (actionId: string): boolean => slotsAtDefault(bindings.get(actionId) ?? [], defaultSlots.get(actionId) ?? [])
  let categoryResettable = $derived(
    categoryResetEnabled(actionIds.map((id) => ({ resolved: bindings.get(id) ?? [], defaults: defaultSlots.get(id) ?? [] }))),
  )
  let visibleActionIds = $derived(
    actionIds.filter((id) => keyBindingRowMatches(query, keyBindingRowTerms(actionDescription(id), bindings.get(id) ?? []))),
  )

  let errorMessage = $state<string | null>(null)
  let capturing = $state<{ actionId: string; slotIndex: number } | null>(null)
  // 同上：`newSlot` 会被「应用新绑定」原样塞进槽位数组再写进覆盖表，深代理会以 `#<Object> could not be cloned` 抛在 `setSetting()`。
  let conflictDialog = $state.raw<{ actionId: string; slotIndex: number; newSlot: Slot; conflict: { action: string; slotIndex: number } } | null>(null)
  // 253 E-N3：冲突提示是锚在出冲突那一行旁的弹层（`KeyBindingConflictPopover.svelte`）。弹出那一刻取快照（动作、键位、新绑定那一槽原来的键位、锚点行）：
  // 收起动画期间 `conflictDialog` 已经是 null，弹层仍按快照画完；快照不进 `$state` 的深代理（里面有 DOM 元素与槽位对象）。
  let conflictSnapshot = $state.raw<{ info: ConflictPopoverInfo; anchorEl: HTMLElement | null } | null>(null)

  /** 弹出冲突提示：记下快照再置 `conflictDialog`。「新绑定落的那一槽原来的键位」取弹出时 `bindings` 里的值（恢复默认的路径上，冲突槽位原样没动）。 */
  function openConflict(next: { actionId: string; slotIndex: number; newSlot: Slot; conflict: { action: string; slotIndex: number } }): void {
    conflictSnapshot = {
      info: { actionId: next.actionId, existingAction: next.conflict.action, key: next.newSlot, previousSlot: bindings.get(next.actionId)?.[next.slotIndex] ?? null },
      anchorEl: panelEl?.querySelector<HTMLElement>(`[data-testid="keybinds-action-row"][data-action="${next.actionId}"]`) ?? null,
    }
    conflictDialog = next
  }

  const capture = new ChordCapture()

  // `actionIds`（模板遍历用）把游玩动作与全局快捷键两种不同的 id 类型合并成了 `string[]`——
  // 这里按 `tab` 转型回 `rulesetOverrideKey` 需要的 `RulesetActionId`，转型本身在运行期永远安全
  // （`tab === 'ruleset'` 时 `actionId` 必然来自 `rulesetActionIds`，反之亦然）。

  function writeOverride(actionId: string, nextSlots: Slot[]): void {
    if (tab === 'ruleset') {
      const key = rulesetOverrideKey(scope, actionId as RulesetActionId)
      setSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, { ...rulesetOverrides, [key]: nextSlots })
    } else {
      const key = globalOverrideKey(globalCategory, actionId)
      setSetting(SETTINGS_SCHEMA.globalShortcutOverrides, { ...globalOverrides, [key]: nextSlots })
    }
  }

  function clearOverride(actionId: string): void {
    if (tab === 'ruleset') {
      const key = rulesetOverrideKey(scope, actionId as RulesetActionId)
      const next = { ...rulesetOverrides }
      delete next[key]
      setSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, next)
    } else {
      const key = globalOverrideKey(globalCategory, actionId)
      const next = { ...globalOverrides }
      delete next[key]
      setSetting(SETTINGS_SCHEMA.globalShortcutOverrides, next)
    }
  }

  /** 单行「恢复默认」（官方 `KeyBindingRow.RestoreDefaults`，`KeyBindingRow.cs:264-277`）：逐个槽位按缺省写回，与手动改键走同一条冲突检查；
   *  缺省被别的动作占着的槽位不动，弹冲突对话框（`planRowRestore`）。恢复后整行等于缺省就直接删掉这一行的差量。 */
  function restoreRow(actionId: string): void {
    errorMessage = null
    const defaults = defaultSlots.get(actionId) ?? []
    const plan = planRowRestore(bindings, actionId, defaults)
    if (slotsAtDefault(plan.slots, defaults)) clearOverride(actionId)
    else writeOverride(actionId, plan.slots)
    if (plan.conflict) openConflict({ actionId, ...plan.conflict })
  }

  /** 分类「全部恢复」（官方 `KeyBindingsSubsection.cs:62-76`）：整类直接按缺省写回，不逐行恢复——逐行会在中途触发冲突（`:67` 的注释）。 */
  function resetCategory(): void {
    errorMessage = null
    if (tab === 'ruleset') {
      const next = { ...rulesetOverrides }
      for (const id of actionIds) delete next[rulesetOverrideKey(scope, id as RulesetActionId)]
      setSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, next)
    } else {
      const next = { ...globalOverrides }
      for (const id of actionIds) delete next[globalOverrideKey(globalCategory, id)]
      setSetting(SETTINGS_SCHEMA.globalShortcutOverrides, next)
    }
  }

  function startCapture(actionId: string, slotIndex: number): void {
    errorMessage = null
    capture.reset()
    capturing = { actionId, slotIndex }
  }

  function cancelCapture(): void {
    capture.reset()
    capturing = null
  }

  // 32c 第二阶段（D302）：「清除」按钮（官方 `KeyBindingRow.cs:224-231` 的 `clear()`，`:496-503`）。把这一格写成空，并结束录入。
  function clearCapturedSlot(): void {
    if (!capturing) return
    const { actionId, slotIndex } = capturing
    cancelCapture()
    writeOverride(actionId, withSlotCleared(bindings, actionId, slotIndex).get(actionId)!)
  }

  function applyChord(actionId: string, slotIndex: number, newChord: KeyChord): void {
    const scopeKind = tab === 'ruleset' ? 'ruleset' : 'global'
    const outcome = evaluateBinding(scopeKind, bindings, actionId, slotIndex, newChord)
    if (outcome.kind === 'invalid') {
      errorMessage = t(outcome.reason === 'wheel-banned' ? K.errorWheelBanned : K.errorMouseButtons)
      return
    }
    if (outcome.kind === 'unchanged') return
    if (outcome.kind === 'conflict') {
      openConflict({ actionId, slotIndex, newSlot: newChord, conflict: outcome.conflict })
      return
    }
    const next = withSlotReplaced(bindings, actionId, slotIndex, newChord)
    writeOverride(actionId, next.get(actionId)!)
  }

  function onCaptureFinished(newChord: KeyChord): void {
    if (!capturing) return
    const { actionId, slotIndex } = capturing
    capturing = null
    applyChord(actionId, slotIndex, newChord)
  }

  // 32c 第二阶段（D302）：录入期间按下的任何键都录成绑定，Escape、Tab 也一样（官方 `KeyBindingRow.cs:360-372`，焦点行先于全局容器收到键，
  // `InputManager.cs:616-625`）。取消只能靠「取消」按钮与失焦，见 `onPointerDownCapture`。
  function onKeyDown(e: KeyboardEvent): void {
    if (!capturing) return
    e.preventDefault()
    if (e.repeat) return
    uiSounds.play({ sample: randomKeyPressSample(() => uiSounds.random()), tag: 'keybind-capture-key' })
    const key = physicalKeyFromKeyboardEvent(e)
    if (key) capture.press(key)
  }

  function onKeyUp(e: KeyboardEvent): void {
    if (!capturing) return
    const key = physicalKeyFromKeyboardEvent(e)
    if (!key) return
    const finished = capture.release()
    if (finished) onCaptureFinished(finished)
  }

  // 32c 第二阶段（D302）：指针落在哪决定录入会怎样。落在正在录入的那一格上，鼠标键录成绑定（官方 `KeyBindingRow.OnMouseDown`，
  // `KeyBindingRow.cs:301-323`，只认 `bindTarget.IsHovered`）；落在「取消 / 清除」上，交给按钮的点击；落在别处就是失焦，结束录入、不录
  // （官方 `OnFocusLost`，`KeyBindingRow.cs:542-545`）。判定本身在 `keybindEditorLogic.ts` 的 `capturePointerEffect`。
  function onPointerDownCapture(e: PointerEvent): void {
    if (!capturing) return
    const target = e.target instanceof Element ? e.target : null
    const where = target?.closest('.slot.capturing') ? 'slot' : target?.closest('[data-keybind-capture-control]') ? 'control' : 'elsewhere'
    const effect = capturePointerEffect(where)
    if (effect === 'pass') return
    if (effect === 'blur') {
      cancelCapture()
      return
    }
    e.preventDefault()
    const key = physicalKeyFromMouseButton(e.button)
    if (key) capture.press(key)
  }

  function onPointerUpCapture(e: PointerEvent): void {
    if (!capturing) return
    const key = physicalKeyFromMouseButton(e.button)
    if (!key) return
    const finished = capture.release()
    if (finished) onCaptureFinished(finished)
  }

  function onWheelCapture(e: WheelEvent): void {
    if (!capturing) return
    e.preventDefault()
    const key = physicalKeyFromWheelEvent(e)
    if (!key) return
    capture.press(key)
    const finished = capture.release()
    if (finished) onCaptureFinished(finished)
  }

  $effect(() => {
    if (!capturing) return
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('pointerdown', onPointerDownCapture, true)
    window.addEventListener('pointerup', onPointerUpCapture, true)
    window.addEventListener('wheel', onWheelCapture, { capture: true, passive: false })
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('pointerdown', onPointerDownCapture, true)
      window.removeEventListener('pointerup', onPointerUpCapture, true)
      window.removeEventListener('wheel', onWheelCapture, true)
    }
  })

  function resolveConflictKeep(): void {
    conflictDialog = null
  }

  function resolveConflictApply(): void {
    if (!conflictDialog) return
    const { actionId, slotIndex, newSlot, conflict } = conflictDialog
    conflictDialog = null
    let next = withSlotCleared(bindings, conflict.action, conflict.slotIndex)
    next = withSlotReplaced(next, actionId, slotIndex, newSlot)
    writeOverride(conflict.action, next.get(conflict.action)!)
    writeOverride(actionId, next.get(actionId)!)
  }

  // 46a：冲突提示的焦点管理（WCAG 2.4.3 Focus Order / 4.1.2），253 起随提示一起搬进 `KeyBindingConflictPopover.svelte`：初始焦点落在弹层本身、Enter / Space 应用新绑定（264 起照官方，
  // 取代 46a 的「初始焦点在保留」）、Tab 只在两颗按钮之间转、Esc = 保留原绑定、关闭后焦点还给打开它之前持有焦点的那个槽位按钮。该槽位按钮已不在文档里（切了标签页）时退到面板里第一个槽位按钮：`fallbackFocus`。
  let panelEl: HTMLElement | undefined = $state()
  // 弹层必须留在改键子面板的内容区里（官方 `PopoverContainer` 是设置面板的内容区，`SettingsPanel.cs:113`；不含侧栏）。
  const popoverContainer = (): HTMLElement | null => panelEl?.closest<HTMLElement>('.settings-subpanel-body') ?? panelEl ?? null
  const fallbackFocus = (): HTMLElement | null => panelEl?.querySelector<HTMLElement>('[data-testid="keybinds-slot"]') ?? null
</script>

<div class="keybinds-panel" data-testid="keybinds-panel" bind:this={panelEl}>
  <div class="tabs">
    <button type="button" class:active={tab === 'ruleset'} onclick={() => (tab = 'ruleset')} data-testid="keybinds-tab-ruleset">{t(K.tabRuleset)}</button>
    <button type="button" class:active={tab === 'global'} onclick={() => (tab = 'global')} data-testid="keybinds-tab-global">{t(K.tabGlobal)}</button>
  </div>

  {#if tab === 'ruleset'}
    <div class="scope-select">
      <!-- 46a：三个下拉的触发器补可读名称（WCAG 4.1.2 / 3.3.2）。读屏此前只念选项文字「osu!」「5K」，分不出它们是规则集、键数还是分类；不加可见文字、不改版式。 -->
      <span class="select-field">
        <Dropdown variant="form" unit="var(--s1)" label={t(K.rulesetLabel)} testid="keybinds-ruleset-select" value={ruleset} options={RULESET_OPTIONS} onchange={(next) => (ruleset = next)} />
      </span>
      {#if ruleset === 'mania'}
        <span class="select-field">
          <Dropdown variant="form" unit="var(--s1)" label={t(K.maniaVariantLabel)} testid="keybinds-mania-variant-select" value={maniaVariant} options={MANIA_VARIANT_OPTIONS} onchange={(next) => (maniaVariant = next)} />
        </span>
      {/if}
    </div>
  {:else}
    <div class="scope-select">
      <span class="select-field">
        <Dropdown variant="form" unit="var(--s1)" label={t(K.globalCategoryLabel)} testid="keybinds-global-category-select" value={globalCategory} options={globalCategoryOptions} onchange={(next) => (globalCategory = next)} />
      </span>
    </div>
  {/if}

  {#if errorMessage}
    <div class="error" data-testid="keybinds-error">{errorMessage}</div>
  {/if}

  {#if visibleActionIds.length === 0}
    <p class="empty" data-testid="settings-keybinds-subpanel-empty">{t(K.empty)}</p>
  {/if}

  <ul class="action-list">
    {#each visibleActionIds as actionId (actionId)}
      <li class="action-row" data-testid="keybinds-action-row" data-action={actionId} data-block-alt-scroll-volume>
        <span class="action-name">{actionDescription(actionId)}</span>
        <div class="slots">
          {#each bindings.get(actionId) ?? [] as slot, slotIndex (slotIndex)}
            <button
              type="button"
              class="slot"
              class:capturing={capturing?.actionId === actionId && capturing?.slotIndex === slotIndex}
              data-ui-sounds="own"
              use:hoverSounds={{ set: 'default', tag: 'keybind-slot' }}
              onclick={() => startCapture(actionId, slotIndex)}
              data-testid="keybinds-slot"
              data-action={actionId}
              data-slot-index={slotIndex}
            >
              {capturing?.actionId === actionId && capturing?.slotIndex === slotIndex ? t(K.capturing) : formatSlot(slot)}
            </button>
          {/each}
        </div>
        {#if capturing?.actionId === actionId}
          <!-- 32c 第二阶段（D302）：录入行上的「取消 / 清除」，只在这一行录入时出现（官方 `KeyBindingRow.cs:216-231`，`cancelAndClearButtons` 随焦点淡入）。 -->
          <div class="capture-controls">
            <button type="button" class="capture-control" onclick={() => cancelCapture()} data-keybind-capture-control data-testid="keybinds-capture-cancel">{t(K.cancel)}</button>
            <button type="button" class="capture-control" onclick={() => clearCapturedSlot()} data-keybind-capture-control data-testid="keybinds-capture-clear">{t(K.clear)}</button>
          </div>
        {/if}
        <RevertToDefaultButton variant="settings" atDefault={rowAtDefault(actionId)} onRevert={() => restoreRow(actionId)} testid="keybinds-reset-action" />
      </li>
    {/each}
    {#if visibleActionIds.length > 0}
      <!-- 官方 `ResetButton : DangerousSettingsButtonV2`（`KeyBindingsSubsection.cs:127-142`）：整行宽、高 40、上边距 5；所有行都等于缺省时不可点。
           只在分类里有行可见时出现（官方 FilterTerms 为空，随整个小节显隐）。 -->
      <li class="reset-category-row">
        <button type="button" class="reset-category" disabled={!categoryResettable} onclick={resetCategory} data-testid="keybinds-reset-category">{t(K.resetCategory)}</button>
      </li>
    {/if}
  </ul>

  <!-- 253 E-N3：冲突提示是锚在出冲突那一行旁的弹层，不再是压暗全屏的居中模态框（官方 `KeyBindingConflictPopover`，细节与出处见组件头注释）。 -->
  <KeyBindingConflictPopover
    open={conflictDialog !== null}
    info={conflictSnapshot?.info ?? null}
    anchorEl={conflictSnapshot?.anchorEl ?? null}
    containerEl={popoverContainer()}
    onKeep={resolveConflictKeep}
    onApply={resolveConflictApply}
    {fallbackFocus}
  />
</div>

<style>
  /* 32d 2b：住进子面板之后，面板填满子面板的内容区（标签页与下拉固定在上面），行列表自己滚动。
   * 49y：面板在设置抽屉里，长度一律 `calc(var(--s1) * 单位数)`（单位数 = 1024×768 下原来的像素数，rem 按 16 折算；1 px 描边不缩），
   * 字号、圆角令牌由抽屉根节点按 s1 重新声明（`SettingsScreen.svelte` 的 `.settings-screen`）。 */
  .keybinds-panel {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    gap: calc(var(--s1) * 12);
    color: var(--text-primary);
    font-family: var(--font-family-base, sans-serif);
  }

  .tabs {
    display: flex;
    gap: calc(var(--s1) * 8);
  }

  /* 原生按钮的 UA 字号是固定的 13.333 px（`font: -webkit-small-control`），不跟着抽屉缩放；照它当单位数。下面对话框里的两个按钮同。
   * 行高（49y）：UA 给原生按钮的是 `line-height: normal`，Chromium 按字体度量取整到整像素，不随字号线性缩放（1280×720 下键位槽比等比值高 1.3 px）；
   * 本面板没写 `font: inherit` 的按钮（标签页、键位槽、取消 / 清除、冲突对话框的两个按钮）一律用全站行高 1.5（`--line-height-normal`，与继承字体的控件一致）。 */
  .tabs button {
    padding: calc(var(--s1) * 6.4) calc(var(--s1) * 14.4);
    font-size: calc(var(--s1) * 13.333);
    line-height: var(--line-height-normal);
    border-radius: var(--radius-md, 0.5rem);
    border: 1px solid var(--surface-4);
    background: var(--surface-2);
    color: inherit;
    cursor: pointer;
  }

  /* 46a：选中的标签页。原值 `background: var(--accent)`（#9a5ae2）压 `--text-primary`（#f3f2f7）只有 3.82:1，低于正文线 4.5:1
   * （WCAG 1.4.3；46 号票 B 段渲染态扫描读到 3.8:1）。新值 `--accent-strong`（#6d1dc9）底：手算 7.06:1。
   * 描边仍取 `--accent`，所以选中态的「紫」身份不变，只是底更深；这是填充，不是文字，所以不用 `--accent-text`。 */
  .tabs button.active {
    background: var(--accent-strong);
    border-color: var(--accent);
  }

  .scope-select {
    display: flex;
    gap: calc(var(--s1) * 8);
  }

  /* 46a：`--danger-surface` / `--danger-text` 现在有定义了（`app.css`）；删掉原来唯一生效的回退字面量 `#4a1d1d` / `#ffb3b3`。 */
  .error {
    padding: calc(var(--s1) * 8) calc(var(--s1) * 12);
    border-radius: var(--radius-sm, 0.25rem);
    background: var(--danger-surface);
    color: var(--danger-text);
  }

  /* 32f：行右缘外挂着「恢复默认」按钮（22 单位的裁剪窗，`RevertToDefaultButton.svelte`），列表是滚动容器，会把越界的部分裁掉。
   * 右内边距 24 单位把窗留在列表里面，同样大的负外边距把行宽还原成原来的宽度。 */
  .action-list {
    list-style: none;
    margin: 0 calc(var(--s1) * -24) 0 0;
    padding: 0 calc(var(--s1) * 24) 0 0;
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 5.6);
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }

  .empty {
    margin: 0;
    color: var(--text-muted);
  }

  /* 32c 第二阶段 2b（视觉循环第 1 轮）：录入态多出「取消 / 清除」，整行放不下，原来会把「左键」「恢复默认」挤成竖排。
   * 修法：行可以换行；「恢复默认」与槽位留在第一行，录入控件单占第二行、右对齐。非录入态只有一行，版式与之前一样。 */
  .action-row {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: calc(var(--s1) * 12);
    padding: calc(var(--s1) * 5.6) calc(var(--s1) * 8);
    border-radius: var(--radius-sm, 0.25rem);
    background: var(--surface-1);
  }

  /* 46d 2b：改键面板的动作名与按键名用基础字族，不用等宽（官方 `KeyBindingRow.cs:214`，`OsuFont.Style.Caption1` 默认字族）。 */
  .action-name {
    flex: 1;
    white-space: nowrap;
    font-family: var(--font-family-base, sans-serif);
    font-size: calc(var(--s1) * 13.6);
    opacity: 0.85;
  }

  .slots {
    display: flex;
    gap: calc(var(--s1) * 5.6);
  }

  .slot {
    min-width: calc(var(--s1) * 104);
    padding: calc(var(--s1) * 4.8) calc(var(--s1) * 8);
    border-radius: var(--radius-sm, 0.25rem);
    border: 1px solid var(--surface-4);
    background: var(--surface-3);
    color: inherit;
    cursor: pointer;
    font-family: var(--font-family-base, sans-serif);
    font-size: calc(var(--s1) * 12.8);
    line-height: var(--line-height-normal);
    white-space: nowrap;
  }

  /* 46a：捕获态的文字。原值 `color: var(--accent)`（#9a5ae2）压 `--surface-3`（#26252c）只有 3.57:1（0.8rem，需 4.5:1；WCAG 1.4.3）。
   * 新值 `--accent-text`（#c497f7，手算 6.59:1）。描边保留 `--accent`：那是非文字，3:1 已够（对 surface-3 为 3.57:1）。
   * 玩家要读清楚「现在在等哪个键」，正是这个状态。 */
  .slot.capturing {
    border-color: var(--accent);
    color: var(--accent-text);
  }

  /* 分类「全部恢复」：危险样式（官方 `DangerousSettingsButtonV2`），形状同设置页的「删除」皮肤按钮；高 40、整行宽、上边距 5（`KeyBindingsSubsection.cs:132-138`）。
   * 禁用态（所有行都等于缺省）降到 0.3，与设置页其它禁用控件一致。 */
  .reset-category-row {
    margin-top: calc(var(--s1) * 5);
  }

  .reset-category {
    width: 100%;
    height: calc(var(--s1) * 40);
    border: 1px solid var(--danger);
    border-radius: var(--radius-sm, 0.25rem);
    background: transparent;
    color: var(--danger);
    font: inherit;
    font-size: calc(var(--s1) * 14);
    cursor: pointer;
  }

  .reset-category:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
  }

  .reset-category:disabled {
    opacity: 0.3;
    cursor: default;
  }

  /* 32c 第二阶段（D302）：录入行上的「取消 / 清除」。样式沿用槽位按钮的描边与底色（`.slot`），不新增令牌。
   * 单占第二行、右对齐。 */
  .capture-controls {
    order: 2;
    flex-basis: 100%;
    display: flex;
    justify-content: flex-end;
    gap: calc(var(--s1) * 5.6);
  }

  .capture-control {
    padding: calc(var(--s1) * 4.8) calc(var(--s1) * 9.6);
    border-radius: var(--radius-sm, 0.25rem);
    border: 1px solid var(--surface-4);
    background: var(--surface-3);
    color: inherit;
    cursor: pointer;
    font-family: var(--font-family-base, sans-serif);
    font-size: calc(var(--s1) * 12);
    line-height: var(--line-height-normal);
    white-space: nowrap;
  }

</style>

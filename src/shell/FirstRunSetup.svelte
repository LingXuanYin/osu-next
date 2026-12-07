<script lang="ts">
  // 41：首次运行向导（官方 `FirstRunSetupOverlay`，`osu.Game/Overlays/FirstRunSetupOverlay.cs`，基类 `WizardOverlay.cs`、`ShearedOverlayContainer.cs`，
  // 头部 `Graphics/UserInterface/ShearedOverlayHeader.cs`，步骤基类 `WizardScreen.cs`，第一步 `FirstRunSetup/ScreenWelcome.cs`，第二步的原型 `ScreenBeatmaps.cs`；
  // 参照树 `pinned-b11b274d`）。流程规则（何时弹、中途关掉、走完才翻设置）在 `firstRunSetup.ts`（有单测）；本组件只画界面，状态由 `App.svelte` 经 props 交进来。
  //
  // 已知的两处与官方不同（票首理由）：官方五步（欢迎、界面缩放、谱面、从 stable 导入、行为）压成两步——语言、导入引导；
  // 第二步不是下载捆绑谱面（`ScreenBeatmaps` 的两个下载按钮），而是本地导入（`.osz` 文件、文件夹）。
  //
  // 度量（外层单位 `--s1`：向导开着时工具栏收起，屏幕层单位等于外层单位，见 `screenUnits.ts`）：
  //   · 头部：主区高 70、圆角 14，整块向上伸出 14（`ShearedOverlayHeader.cs:25-31`、`:43-53`）；左右各让 70（`:48-50`）；标题 20、说明 12（`:96-109`）；
  //     文字左右内边距 100（`:92`）；关闭钮缩放 0.6、右距 21（`:111-119`）。
  //   · 主区：上让头部高（70 + 2×14 = 98）、下让页脚高 + 14（`ShearedOverlayContainer.cs:112-115`，页脚 50，`ScreenFooter.cs:25`）、再留 20（`WizardOverlay.cs:79`）；
  //     中间列宽 = clamp(640, W / 3, 800)（`:86-92`）；圆角 14、底 Background6（`:99-108`）；上下内边距 20（`:113`）。
  //   · 步骤：左右内边距 30、标题字号 24、标题与内容间 20、内容间距 20、正文字号 16（`WizardScreen.cs:23-60`）。
  //   · 页脚：高 50、底 Background5；返回钮宽 240、距边 12（`ScreenFooter.cs:25`、`:76-88`、`:104-111`）；「下一步」是 `ShearedButton`：高 50、圆角 7、
  //     斜切 0.2、字号 17、左边让出 12 + 240 + 60、右边距 12、上移 12（`ScreenFooter.cs:73`、`:87-94`；`WizardOverlay.cs:240-250`；`ShearedButton.cs`）。
  // 动效（照官方时长与缓动，都是 OutQuint）：浮层淡入 400 / 淡出 500，头部同时滑入滑出，中间的面板缩放 0.99 → 1（淡出时回到 0.99），页脚 500 上下滑
  // （`ShearedOverlayContainer.cs:152-186`、`WizardOverlay.cs:166-186`、`ScreenFooter.cs:211-225`）；步骤切换：淡入 100 + 水平滑入 500（偏移 100），
  // 前进时旧的一步向左滑出，后退时当前一步向右滑出（`WizardScreen.cs:62-100`）。
  import { tick } from 'svelte'
  import { fade, type TransitionConfig } from 'svelte/transition'
  import { quintOut } from 'svelte/easing'
  import Icon from './Icon.svelte'
  import ScreenBackButton from './ScreenBackButton.svelte'
  import { t, preferOriginalMetadata, currentLanguage } from '../i18n/index.ts'
  import { LANGUAGES, htmlLangOf, languageNativeName, type Language } from '../i18n/languages.ts'
  import { switchLanguage } from '../i18n/languageSwitch.ts'
  import { FirstRunStrings } from '../i18n/strings/firstRun.ts'
  import { GeneralSettingsStrings } from '../i18n/strings/generalSettings.ts'
  import { SongSelectStrings } from '../i18n/strings/songSelect.ts'
  import { setSetting } from '../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../settings/schema.ts'
  import { appImportFlow } from '../storage/appImportFlow.ts'
  import { library } from '../storage/library.ts'
  import { ignoreReportedStorageFailure } from '../storage/kvStore.ts'
  import { FIRST_RUN_STEPS, isLastFirstRunStep, type FirstRunState } from './firstRunSetup.ts'
  // 44 段 E：官方 `FirstRunSetupOverlay : WizardOverlay : ShearedOverlayContainer : OsuFocusedOverlayContainer`，没有覆写弹出 / 收起样本，所以开合各响一次缺省样本、声像 0
  // （`WizardOverlay.cs:26`，`OsuFocusedOverlayContainer.cs:46-51,138-151`，只在可见状态真的变了才播）。控件的声音由根元素上的委托 action 处理（`settingSounds.ts`）：
  // 复选框（`SettingsCheckbox`）整行悬停加开 / 关音；头部关闭钮（`IconButton`）、导入按钮（`OsuButton`）是 button 集；语言按钮（`OsuClickableContainer`，`ScreenWelcome.cs:105`）
  // 与「下一步」（`ShearedButton`）是缺省集（`data-ui-sounds="default"`）；返回钮自带声音（`ScreenBackButton.svelte`），外层标 `own` 让委托跳过。
  import { settingControlSounds } from '../settings/settingSounds.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  // #192：手机与触屏。手机版式（`phoneLayout`）下向导铺满视口宽、底是不透明的（主菜单的提示卡不再从页脚上方透出来）；
  // 触屏上（含平板）关闭钮、语言钮、导入钮、勾选行、页脚按钮的点按目标都不小于 44 px。桌面版式不动。
  import { phoneLayout, touchTargets } from './phoneLayout.ts'

  interface Props {
    wizard: FirstRunState
    /** 底部「下一步 / 完成」（也是 Enter）。 */
    onNext: () => void
    /** 返回钮（也是 Esc）：第一步关闭，其余退一步。 */
    onBack: () => void
    /** 头部 ×、点浮层之外：关闭（没走完会发「点击继续」通知）。 */
    onHide: () => void
    /** #76 第二步的「浏览谱面列表」：收起向导并打开谱面列表。 */
    onBrowseListing: () => void
  }
  let { wizard, onNext, onBack, onHide, onBrowseListing }: Props = $props()

  const stepIndex = $derived(wizard.stepIndex ?? 0)
  const step = $derived(FIRST_RUN_STEPS[stepIndex])
  const isLast = $derived(isLastFirstRunStep(stepIndex))

  // ---- 第一步：语言 ----
  const selectedLanguage = $derived(currentLanguage())

  /** 官方 `LanguageButton.Action = () => language.Value = l`（`ScreenWelcome.cs:70-74`）：点了就是当场换，界面语言随设置即时更新。 */
  function chooseLanguage(language: Language): void {
    // #76：韩文的字面要先载好再生效（`languageSwitch.ts`）。
    void switchLanguage(language)
  }

  /** 官方 `SettingsCheckbox`，绑 `FrameworkSetting.ShowUnicode`（`ScreenWelcome.cs:46-50`）；本仓的同一个设置是 `showUnicode`，设置页里也有。 */
  function toggleShowUnicode(e: Event): void {
    setSetting(SETTINGS_SCHEMA.showUnicode, (e.currentTarget as HTMLInputElement).checked)
  }

  // ---- 第二步：导入 ----
  let filesInput: HTMLInputElement | undefined = $state()
  let folderInput: HTMLInputElement | undefined = $state()
  /** 当前谱面库里的谱面集数（官方 `ScreenBeatmaps.beatmapsChanged`，`sender.Count`）。`null` = 还没读到。 */
  let beatmapCount = $state<number | null>(null)
  let countEl: HTMLElement | undefined = $state()
  /** 点过一次导入之后出现「后台导入、可以继续设置」的说明（官方 `downloadInBackgroundText`，`ScreenBeatmaps.cs:152-156`，淡入 200 ms，`:171-173`）。 */
  let importStarted = $state(false)

  async function refreshCount(animate: boolean): Promise<void> {
    const before = beatmapCount
    const ids = await library.meta.keys()
    beatmapCount = ids.length
    // 官方：数量变到 0 淡成红色（500 ms OutQuint）；有增减时先闪黄再回到正文色，同时 1.1 倍缩回 1（1500 ms OutQuint，`ScreenBeatmaps.cs:128-139`）。
    if (animate && before !== null && before !== ids.length && ids.length > 0) {
      await tick()
      countEl?.animate(
        [
          { color: '#ffcc22', transform: 'scale(1.1)' },
          { color: 'var(--ov-content2)', transform: 'scale(1)' },
        ],
        { duration: 1500, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      )
    }
  }

  $effect(() => {
    if (!wizard.open) return
    refreshCount(false).catch(ignoreReportedStorageFailure)
    return appImportFlow.subscribe(() => refreshCount(true).catch(ignoreReportedStorageFailure))
  })

  /** 字节怎么读、进度与通知、坏文件的汇总都在共用的导入流程里（`importFlow.ts`）；这里只管把选好的文件交给它、事后清空输入框（文件列表是活的，先复制）。 */
  async function importPicked(e: Event, mode: 'files' | 'directory'): Promise<void> {
    const input = e.currentTarget as HTMLInputElement
    const files = Array.from(input.files ?? [])
    if (files.length === 0) return
    importStarted = true
    try {
      await (mode === 'directory' ? appImportFlow.importDirectory(files) : appImportFlow.importPickedFiles(files))
    } finally {
      input.value = ''
    }
  }

  // ---- 键盘（官方 `WizardOverlay.OnPressed`，`:138-157`）：Enter = 点「下一步」，Esc = 点返回钮 ----
  // 带 `data-enter-native` 的按钮（返回、关闭、导入）Enter 照常点它自己；其余位置（含语言按钮、复选框）Enter 一律走「下一步」——官方的语言按钮不拿键盘焦点。
  function onKeydown(e: KeyboardEvent): void {
    if (!wizard.open || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onBack()
    } else if (e.key === 'Enter') {
      if (e.target instanceof Element && e.target.closest('[data-enter-native]')) return
      e.preventDefault()
      e.stopPropagation()
      onNext()
    }
  }

  let rootEl: HTMLElement | undefined = $state()
  $effect(() => {
    if (!wizard.open) return
    window.addEventListener('keydown', onKeydown, true)
    return () => window.removeEventListener('keydown', onKeydown, true)
  })
  // 打开时把焦点放进向导（背后的屏幕已 `inert`，焦点留在那里会被收走）。
  $effect(() => {
    if (wizard.open && rootEl) rootEl.focus({ preventScroll: true })
  })

  // 开合各响一次：只在 `open` 真的变了的那一刻（挂载时已经关着不响）。
  let soundedOpen = false
  $effect(() => {
    const open = wizard.open
    if (open === soundedOpen) return
    soundedOpen = open
    uiSounds.play({ sample: open ? 'overlayPopIn' : 'overlayPopOut', tag: open ? 'first-run-pop-in' : 'first-run-pop-out' })
  })

  // ---- 进出场 ----
  const POP_IN_MS = 400
  const POP_OUT_MS = 500
  const STEP_MS = 500
  const STEP_OFFSET = 100
  const STEP_FADE_MS = 100

  const fadeIn = (_node: Element): TransitionConfig => ({ duration: POP_IN_MS, easing: quintOut, css: (v) => `opacity: ${v};` })
  const fadeOut = (_node: Element): TransitionConfig => ({ duration: POP_OUT_MS, easing: quintOut, css: (v) => `opacity: ${v};` })
  // 头部从 −84（`DrawHeight` = 98 − 14）滑到 0；离开时反向（`ShearedOverlayContainer.cs:164`、`:182`）。
  const headerIn = (_node: Element): TransitionConfig => ({ duration: POP_IN_MS, easing: quintOut, css: (v) => `transform: translateY(calc(var(--s1) * ${-84 * (1 - v)}));` })
  const headerOut = (_node: Element): TransitionConfig => ({ duration: POP_OUT_MS, easing: quintOut, css: (v) => `transform: translateY(calc(var(--s1) * ${-84 * (1 - v)}));` })
  // 中间区域缩放 0.99 ↔ 1（`WizardOverlay.cs:169-171`、`:177-180`）。
  const mainIn = (_node: Element): TransitionConfig => ({ duration: POP_IN_MS, easing: quintOut, css: (v) => `transform: scale(${0.99 + 0.01 * v});` })
  const mainOut = (_node: Element): TransitionConfig => ({ duration: POP_OUT_MS, easing: quintOut, css: (v) => `transform: scale(${0.99 + 0.01 * v});` })
  // 页脚：整条 500 ms 上下滑（`ScreenFooter.cs:211-225`）。
  const footerIn = (_node: Element): TransitionConfig => ({ duration: POP_OUT_MS, easing: quintOut, css: (v) => `transform: translateY(calc(var(--s1) * ${50 * (1 - v)}));` })
  const footerOut = (_node: Element): TransitionConfig => ({ duration: POP_OUT_MS, easing: quintOut, css: (v) => `transform: translateY(calc(var(--s1) * ${50 * (1 - v)}));` })

  // 步骤切换的方向：前进 +1（新的一步从右边滑入、旧的一步向左滑出），后退 −1。`$effect.pre` 在 DOM 更新之前跑，过渡函数读到的是这一次的方向。
  let direction = 1
  let lastIndex: number | null = null
  $effect.pre(() => {
    const index = wizard.stepIndex
    if (index === null) return
    if (lastIndex !== null && index !== lastIndex) direction = index > lastIndex ? 1 : -1
    lastIndex = index
  })
  // 进入：淡入 100 ms（线性），同时从 ±100 滑回 0（500 ms OutQuint）；离开：淡出 100 ms，同时滑向 ∓100（500 ms OutQuint）——`WizardScreen.cs:62-100`。
  // 淡入 / 淡出都只占整段的前 100 ms，之后离开的一步已经看不见，只是还留在 DOM 里走完位移。
  const stepIn = (_node: Element): TransitionConfig => {
    const from = direction * STEP_OFFSET
    return {
      duration: STEP_MS,
      css: (v) => `opacity: ${Math.min(1, (v * STEP_MS) / STEP_FADE_MS)}; transform: translateX(calc(var(--s1) * ${from * (1 - quintOut(v))}));`,
    }
  }
  const stepOut = (node: Element): TransitionConfig => {
    // 离开中的一步不再是内容：读屏与键盘都跳过它（它还在 DOM 里，也让 `first-run-step` 只剩当前这一步没有 `aria-hidden`）。
    node.setAttribute('aria-hidden', 'true')
    node.setAttribute('inert', '')
    const to = -direction * STEP_OFFSET
    return {
      duration: STEP_MS,
      css: (v) => {
        const elapsed = 1 - v
        return `opacity: ${Math.max(0, 1 - (elapsed * STEP_MS) / STEP_FADE_MS)}; transform: translateX(calc(var(--s1) * ${to * quintOut(elapsed)}));`
      },
    }
  }
</script>

{#if wizard.open}
  <div
    class="frs"
    data-theme="main-menu"
    data-testid="first-run-setup"
    data-step={step}
    data-phone-layout={$phoneLayout ?? undefined}
    data-touch={$touchTargets ? '' : undefined}
    role="dialog"
    aria-modal="true"
    aria-labelledby="frs-title"
    tabindex="-1"
    bind:this={rootEl}
    use:settingControlSounds
    in:fadeIn
    out:fadeOut
  >
    <!-- 官方 `ShearedOverlayContainer.OnClick`：点在没被头部、面板挡住的地方就关闭（`:134-142`）。键盘上的对应是 Esc（本文件的 `onKeydown`）。 -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="frs-backdrop" data-testid="first-run-backdrop" onclick={onHide}></div>

    <header class="frs-header" in:headerIn out:headerOut>
      <div class="frs-header-underlay"></div>
      <div class="frs-header-content">
        <div class="frs-header-text">
          <h1 class="frs-title" id="frs-title" data-testid="first-run-title">{t(FirstRunStrings.title)}</h1>
          <p class="frs-description">{t(FirstRunStrings.description)}</p>
        </div>
        <button type="button" class="frs-close" aria-label={t(FirstRunStrings.close)} data-enter-native data-testid="first-run-close" onclick={onHide}>
          <Icon name="times" />
        </button>
      </div>
    </header>

    <div class="frs-main" in:mainIn out:mainOut>
      <div class="frs-panel">
        <div class="frs-panel-inner">
          {#key stepIndex}
            <section class="frs-step" data-testid="first-run-step" in:stepIn|global out:stepOut>
              {#if step === 'welcome'}
                <h2 class="frs-step-title" data-testid="first-run-step-title">{t(FirstRunStrings.welcomeTitle)}</h2>
                <div class="frs-flow">
                  <div class="frs-text">
                    <p>{t(FirstRunStrings.welcomeIntro)}</p>
                    <p>{t(FirstRunStrings.welcomeBody)}</p>
                  </div>
                  <label class="frs-checkbox">
                    <span>{t(GeneralSettingsStrings.preferOriginalMetadataLanguage)}</span>
                    <input type="checkbox" checked={preferOriginalMetadata()} onchange={toggleShowUnicode} data-testid="first-run-show-unicode" />
                  </label>
                  <div class="frs-languages">
                    {#each LANGUAGES as code (code)}
                      <button
                        type="button"
                        class="frs-language"
                        data-ui-sounds="default"
                        lang={htmlLangOf(code)}
                        data-testid="first-run-language-{code}"
                        data-language={code}
                        data-selected={selectedLanguage === code}
                        aria-pressed={selectedLanguage === code}
                        onclick={() => chooseLanguage(code)}
                      >
                        <span class="frs-language-text">{languageNativeName(code)}</span>
                      </button>
                    {/each}
                  </div>
                </div>
              {:else}
                <h2 class="frs-step-title" data-testid="first-run-step-title">{t(FirstRunStrings.beatmapsTitle)}</h2>
                <div class="frs-flow">
                  <p class="frs-text">{t(FirstRunStrings.beatmapsDescription)}</p>
                  <div class="frs-count-row">
                    <p class="frs-count" bind:this={countEl} data-testid="first-run-beatmap-count" data-count={beatmapCount ?? ''}>
                      {#if beatmapCount !== null}{t(beatmapCount === 1 ? FirstRunStrings.loadedOne : FirstRunStrings.loadedMany, { count: beatmapCount })}{/if}
                    </p>
                  </div>
                  <p class="frs-text">{t(FirstRunStrings.importDescription)}</p>
                  <button type="button" class="frs-import frs-import-files" data-enter-native data-testid="first-run-import-files" onclick={() => filesInput?.click()}>
                    {t(FirstRunStrings.importFiles)}
                  </button>
                  <button type="button" class="frs-import frs-import-folder" data-enter-native data-testid="first-run-import-folder" onclick={() => folderInput?.click()}>
                    {t(FirstRunStrings.importFolder)}
                  </button>
                  <p class="frs-text">{t(FirstRunStrings.browseDescription)}</p>
                  <button type="button" class="frs-import frs-import-listing" data-enter-native data-testid="first-run-browse-listing" onclick={onBrowseListing}>
                    {t(FirstRunStrings.browseListing)}
                  </button>
                  {#if importStarted}
                    <p class="frs-background" data-testid="first-run-import-background" in:fade={{ duration: 200 }}>{t(FirstRunStrings.importingInBackground)}</p>
                  {/if}
                  <p class="frs-text">{t(FirstRunStrings.obtainMore, { options: t(SongSelectStrings.options) })}</p>
                  <input class="frs-hidden-input" type="file" accept=".osz" multiple tabindex="-1" aria-hidden="true" bind:this={filesInput} onchange={(e) => importPicked(e, 'files').catch(ignoreReportedStorageFailure)} />
                  <input class="frs-hidden-input" type="file" webkitdirectory tabindex="-1" aria-hidden="true" bind:this={folderInput} onchange={(e) => importPicked(e, 'directory').catch(ignoreReportedStorageFailure)} />
                </div>
              {/if}
            </section>
          {/key}
        </div>
      </div>
    </div>

    <footer class="frs-footer" in:footerIn out:footerOut>
      <div class="frs-back" data-enter-native data-ui-sounds="own">
        <ScreenBackButton testid="first-run-back" onclick={onBack} />
      </div>
      <button type="button" class="frs-next" data-ui-sounds="default" data-testid="first-run-next" onclick={onNext}>
        <span class="frs-next-shape"></span>
        <span class="frs-next-text">{isLast ? t(FirstRunStrings.finish) : t(FirstRunStrings.getStarted)}</span>
      </button>
    </footer>
  </div>
{/if}

<style>
  /* 层级：屏幕压暗层 45、设置抽屉 47、工具栏 50、通知托盘 60（`App.svelte`）。向导在抽屉之上、工具栏与托盘之下（官方它是屏幕层里的浮层，通知在它之上；工具栏此时是收起的）。 */
  .frs {
    --ss-u: var(--s1);
    --ss-edge: calc(var(--s1) * 12);
    --ss-footer-h: calc(var(--s1) * 50);
    position: fixed;
    inset: 0;
    z-index: 48;
    color: var(--ov-content1);
    font-size: calc(var(--s1) * 16);
    outline: none;
  }

  /* 官方 `Box { Colour = Background6.Opacity(0.75) }`（`ShearedOverlayContainer.cs:107-111`）。 */
  .frs-backdrop {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--ov-background6) 75%, transparent);
  }

  /* ---- 头部 ---- */
  .frs-header {
    position: absolute;
    top: calc(var(--s1) * -14);
    left: calc(var(--s1) * 70);
    right: calc(var(--s1) * 70);
    height: calc(var(--s1) * 98);
  }

  .frs-header-underlay,
  .frs-header-content {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    box-sizing: border-box;
    border: calc(var(--s1) * 2) solid transparent;
    border-radius: calc(var(--s1) * 14);
  }

  .frs-header-underlay {
    height: calc(var(--s1) * 98);
    background:
      linear-gradient(var(--ov-dark4), var(--ov-dark4)) padding-box,
      linear-gradient(to bottom, #000, var(--ov-dark4)) border-box;
  }

  .frs-header-content {
    height: calc(var(--s1) * 84);
    background:
      linear-gradient(var(--ov-dark3), var(--ov-dark3)) padding-box,
      linear-gradient(to bottom, var(--ov-dark3), var(--ov-dark1)) border-box;
    box-shadow: 0 calc(var(--s1) * 1) calc(var(--s1) * 3) rgb(0 0 0 / 10%);
  }

  .frs-header-text {
    position: absolute;
    top: calc(var(--s1) * 14);
    left: calc(var(--s1) * 100);
    right: calc(var(--s1) * 100);
    height: calc(var(--s1) * 70);
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .frs-title {
    margin: 0;
    font-size: calc(var(--s1) * 20);
    font-weight: 600;
    line-height: 1.2;
  }

  .frs-description {
    margin: 0;
    font-size: calc(var(--s1) * 12);
    line-height: 1.3;
  }

  /* 官方 `IconButton`（默认 30 见方）缩放 0.6，悬停时图标变 `Highlight1`（`ShearedOverlayHeader.cs:111-119`、`:152`）。 */
  .frs-close {
    position: absolute;
    top: calc(var(--s1) * 34);
    right: calc(var(--s1) * 15);
    width: calc(var(--s1) * 30);
    height: calc(var(--s1) * 30);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ov-content1);
    font-size: calc(var(--s1) * 18);
    cursor: pointer;
    transition: color 300ms var(--ease-out-quint);
  }

  .frs-close:hover {
    color: var(--ov-highlight1);
  }

  /* ---- 面板 ---- */
  .frs-main {
    position: absolute;
    top: calc(var(--s1) * 98);
    bottom: calc(var(--ss-footer-h) + var(--s1) * 14);
    left: 0;
    right: 0;
    padding-bottom: calc(var(--s1) * 20);
    box-sizing: border-box;
    display: grid;
    grid-template-columns: 1fr clamp(calc(var(--s1) * 640), 33.3333%, calc(var(--s1) * 800)) 1fr;
    pointer-events: none;
  }

  .frs-panel {
    grid-column: 2;
    position: relative;
    overflow: hidden;
    border-radius: calc(var(--s1) * 14);
    background: var(--ov-background6);
    pointer-events: auto;
  }

  .frs-panel-inner {
    position: absolute;
    inset: calc(var(--s1) * 20) 0;
    display: grid;
    grid-template-rows: minmax(0, 1fr);
  }

  .frs-step {
    grid-area: 1 / 1;
    box-sizing: border-box;
    padding: 0 calc(var(--s1) * 30);
    overflow-y: auto;
    /* 滚动条走全站细条（`src/app.css`「全站细滚动条」，#136）：不写 scrollbar-width / scrollbar-color，写了 Chromium 就不认全站的 ::-webkit-scrollbar。 */
  }

  .frs-step-title {
    margin: 0 0 calc(var(--s1) * 20);
    font-size: calc(var(--s1) * 24);
    font-weight: 500;
    color: var(--ov-light1);
  }

  .frs-flow {
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 20);
    padding-bottom: calc(var(--s1) * 4);
  }

  .frs-text,
  .frs-text p {
    margin: 0;
    font-size: calc(var(--s1) * 16);
    line-height: 1.4;
    color: var(--ov-content1);
  }

  .frs-text p + p {
    margin-top: calc(var(--s1) * 16);
  }

  /* `SettingsCheckbox` 的版式：文字在左、勾选框在右（`OsuCheckbox` 的 `nubOnRight`）。 */
  .frs-checkbox {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: calc(var(--s1) * 12);
    font-size: calc(var(--s1) * 16);
    cursor: pointer;
  }

  .frs-checkbox input {
    flex: none;
    width: calc(var(--s1) * 22);
    height: calc(var(--s1) * 22);
    margin: 0;
    accent-color: var(--ov-colour3);
    cursor: pointer;
  }

  /* ---- 语言按钮（`ScreenWelcome.cs:73-208`）：160 × 50、圆角 10、间距 5；选中项 1000 ms OutQuint 铺 Background2、字放大到 1.2，其余 500 ms ---- */
  .frs-languages {
    display: flex;
    flex-wrap: wrap;
    gap: calc(var(--s1) * 5);
  }

  .frs-language {
    width: calc(var(--s1) * 160);
    height: calc(var(--s1) * 50);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: calc(var(--s1) * 10);
    background: transparent;
    color: var(--ov-light1);
    font: inherit;
    font-size: calc(var(--s1) * 16);
    cursor: pointer;
    transition:
      background-color 500ms var(--ease-out-quint),
      color 500ms var(--ease-out-quint);
  }

  .frs-language:hover {
    background-color: var(--ov-background5);
  }

  .frs-language[data-selected='true'] {
    background-color: var(--ov-background2);
    color: var(--ov-content1);
    transition-duration: 1000ms;
  }

  .frs-language-text {
    display: block;
    transition: transform 500ms var(--ease-out-quint);
  }

  .frs-language[data-selected='true'] .frs-language-text {
    transform: scale(1.2);
    transition-duration: 1000ms;
  }

  /* ---- 第二步 ---- */
  .frs-count-row {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: calc(var(--s1) * 30);
  }

  .frs-count {
    margin: 0;
    text-align: center;
    font-size: calc(var(--s1) * 24);
    font-weight: 600;
    color: var(--ov-content2);
    transition: color 500ms var(--ease-out-quint);
  }

  /* 0 个：红色（`ScreenBeatmaps.cs:126-128`，`Red1` = `ff6666`）。 */
  .frs-count[data-count='0'] {
    color: #ff6666;
  }

  /* 官方 `RoundedButton`：400 × 50、圆角 5（`ScreenBeatmaps.cs:31`、`RoundedButton.cs:52`）；底色取自下载按钮的两个：`Pink3` `cc3378`（`ScreenBeatmaps.cs:70`）、`Blue3`（`:84`，本仓不抄官方蓝，用令牌 `--first-run-import-folder`）。 */
  .frs-import {
    align-self: center;
    box-sizing: border-box;
    width: calc(var(--s1) * 400);
    max-width: 100%;
    height: calc(var(--s1) * 50);
    padding: 0 calc(var(--s1) * 16);
    border: 0;
    border-radius: calc(var(--s1) * 5);
    color: #fff;
    font: inherit;
    font-size: calc(var(--s1) * 16);
    cursor: pointer;
    transition: filter 300ms var(--ease-out-quint);
  }

  .frs-import:hover {
    filter: brightness(1.15);
  }

  .frs-import-files {
    background: #cc3378;
  }

  .frs-import-folder {
    background: var(--first-run-import-folder);
  }

  /* #76：官方第二步没有这个按钮（只有一句「主菜单的 browse 按钮」，`ScreenBeatmaps.cs:115-121`）；底色同文件夹钮的令牌，两个本地导入钮之外的第三个入口。 */
  .frs-import-listing {
    background: var(--first-run-import-folder);
  }

  .frs-background {
    margin: 0;
    text-align: center;
    font-size: calc(var(--s1) * 16);
    color: var(--ov-light2);
  }

  .frs-hidden-input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  /* ---- 页脚 ---- */
  .frs-footer {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: var(--ss-footer-h);
    background: var(--ov-background5);
  }

  .frs-back {
    display: contents;
  }

  /* 官方 `ShearedButton`（`ShearedButton.cs`）：高 50、圆角 7、边 2、斜切 0.2（本仓同一个角度令牌 `--shear-angle`，见选歌页 `.ss-sheared-button`）、字号 17；
   * 底色 `Colour3`，边框纵向渐变到 `Colour2`（`WizardOverlay.cs:244-245`）；悬停提亮 0.2、按下缩到 0.9（2000 ms OutQuint）、点击闪一下（800 ms OutQuint）。
   * 形状画在 `.frs-next-shape` 上，宿主与文字不斜切。 */
  .frs-next {
    position: absolute;
    left: calc(var(--s1) * (12 + 240 + 60));
    right: calc(var(--s1) * 12);
    bottom: var(--ss-edge);
    height: var(--ss-footer-h);
    padding: 0;
    border: 0;
    background: none;
    color: var(--ov-content1);
    font: inherit;
    font-size: calc(var(--s1) * 17);
    cursor: pointer;
  }

  .frs-next-shape {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    border: calc(var(--s1) * 2) solid transparent;
    border-radius: calc(var(--s1) * 7);
    background:
      linear-gradient(var(--ov-colour3), var(--ov-colour3)) padding-box,
      linear-gradient(to bottom, var(--ov-colour3), var(--ov-colour2)) border-box;
    transform: skewX(calc(var(--shear-angle) * -1));
    transform-origin: left top;
    transition:
      filter 150ms var(--ease-out-quint),
      transform 1000ms var(--ease-out-quint);
    pointer-events: none;
  }

  .frs-next:hover .frs-next-shape {
    filter: brightness(1.2);
  }

  .frs-next:active .frs-next-shape {
    transform: skewX(calc(var(--shear-angle) * -1)) scale(0.9);
    transition-duration: 150ms, 2000ms;
  }

  .frs-next:focus-visible {
    outline: none;
  }

  .frs-next:focus-visible .frs-next-shape {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .frs-next-text {
    position: relative;
  }

  /* ---- #192：触屏的点按目标（手机与平板）---- */
  .frs[data-touch] {
    --ss-footer-h: max(calc(var(--s1) * 50), 52px);
  }

  /* 关闭钮 44 × 44，中心仍在头部主区的竖直中线上。 */
  .frs[data-touch] .frs-close {
    top: calc(var(--s1) * 14 + (var(--s1) * 70 - 44px) / 2);
    right: max(0px, calc(var(--s1) * 30 - 22px));
    width: 44px;
    height: 44px;
  }

  .frs[data-touch] .frs-language,
  .frs[data-touch] .frs-import {
    min-height: 44px;
  }

  .frs[data-touch] .frs-checkbox {
    min-height: 44px;
  }

  .frs[data-touch] .frs-checkbox input {
    width: 22px;
    height: 22px;
  }

  /* ---- #192：手机版式（竖屏、横屏）---- */
  /* 不透明的底：官方是 75% 的 Background6（桌面照旧），手机上主菜单的提示卡、归属块会从页脚上方透出来压在按钮后面。 */
  .frs[data-phone-layout] .frs-backdrop {
    background: var(--ov-background6);
  }

  .frs[data-phone-layout] .frs-header {
    left: calc(var(--safe-left) + 8px);
    right: calc(var(--safe-right) + 8px);
  }

  .frs[data-phone-layout] .frs-header-text {
    left: 16px;
    right: 56px;
  }

  /* 刘海：头部与面板整体往下让开顶部安全区。 */
  .frs[data-phone-layout] .frs-header {
    top: calc(var(--safe-top) - var(--s1) * 14);
  }

  .frs[data-phone-layout] .frs-main {
    top: calc(var(--safe-top) + var(--s1) * 98);
  }

  .frs[data-phone-layout] .frs-footer {
    padding-bottom: var(--safe-bottom);
  }

  /* 竖屏：面板铺满宽度（左右各留 8 px 与安全区），不再按桌面的 640 单位最窄宽把右半截推出视口。 */
  .frs[data-phone-layout='portrait'] .frs-main {
    grid-template-columns: calc(var(--safe-left) + 8px) minmax(0, 1fr) calc(var(--safe-right) + 8px);
  }

  .frs[data-phone-layout='portrait'] .frs-step {
    padding: 0 16px;
  }

  .frs[data-phone-layout='portrait'] .frs-language {
    width: calc(50% - var(--s1) * 2.5);
  }

  .frs[data-phone-layout='portrait'] .frs-text,
  .frs[data-phone-layout='portrait'] .frs-text p {
    overflow-wrap: anywhere;
  }
</style>

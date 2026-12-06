<script lang="ts">
  // 主菜单提示（官方 `MenuTipDisplay.cs`）：**挂载时**随机取一条，停留时不换。换条只发生在两处：
  // 从别的屏回到主菜单（`MainMenu.cs:395` `OnResuming` → `ShowNextTip`；本仓每次回主菜单都是新挂载的实例，`App.svelte` 的 `{#key menuInstance}`），
  // 和「主菜单提示」开关由关变开（`MenuTipDisplay.cs:79` `BindValueChanged(_ => ShowNextTip(), true)`；这里 `{#if enabled}` 重新挂载卡片，同样取一条新的）。
  // 池与取法见 `./tips.ts`。
  //
  // `OsuSetting.MenuTips` 门控，官方默认 true（`OsuConfigManager.cs:107`）——本组件直接订阅
  // 真实的设置存储（`getSetting`/`subscribeSetting`），不是自己再发明一份状态，这样设置页任何时候
  // 改这个开关（哪怕主菜单当前正挂载在设置浮层背后，见 `App.svelte` 的 `settingsOpen` 是叠加浮层
  // 而不是替换 `screen`）都能立即生效，不需要重新挂载本组件。
  import { onMount } from 'svelte'
  import { getSetting, subscribeSetting } from '../../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
  import { MENU_TIP_POOL, menuTipText, pickTipIndex, tipEnvelopeKeyframes } from './tips.ts'
  import { t } from '../../i18n/index.ts'
  import { animateNow } from '../../design/animateNow.ts'
  import { MenuStrings } from '../../i18n/strings/menu.ts'
  import Icon from '../../shell/Icon.svelte'

  /** 修复轮 3（leader 裁定 2026-09-23 item 9）：`SettingsScreen` 是叠加浮层、不替换 `screen`（`App.svelte`
   *  `settingsOpen`），本组件在改键发生的整段时间里其实从未卸载过，所以这条提示订阅 `globalShortcutOverrides`
   *  （与 `enabled` 订阅 `menuTips` 同一惯例），改键保存后立即反映到当前这一条文案里的按键，不需要重新挂载。
   *  按键文字由 `menuTipText` 现算（与 `App.svelte` `handleGlobalKeydown` 解析快捷键用的是同一套 `resolveGlobalBindings` + `formatSlot`）。 */
  let shortcutOverrides = $state(getSetting(SETTINGS_SCHEMA.globalShortcutOverrides))

  let enabled = $state(getSetting(SETTINGS_SCHEMA.menuTips))
  /** 当前这一条在池里的下标：挂载时随机取，开关由关变开时再取一次，其余时候不动。 */
  let tipIndex = $state(pickTipIndex(MENU_TIP_POOL.length))
  const tipText = $derived(menuTipText(MENU_TIP_POOL[tipIndex], shortcutOverrides))

  onMount(() => {
    const unsubscribe = subscribeSetting(SETTINGS_SCHEMA.menuTips, (value) => {
      if (value && !enabled) tipIndex = pickTipIndex(MENU_TIP_POOL.length)
      enabled = value
    })
    const unsubscribeOverrides = subscribeSetting(SETTINGS_SCHEMA.globalShortcutOverrides, (value) => {
      shortcutOverrides = value
    })
    return () => {
      unsubscribe()
      unsubscribeOverrides()
    }
  })

  /** 提示卡本体（`.mm-tip-card`）：每条提示的进出场写在它上面。 */
  let cardEl: HTMLDivElement | null = $state(null)
  let envelope: Animation | null = null

  /**
   * 117（A-19）：每换一条提示（挂载、打开开关）从头放一次官方的进出场（`tips.ts` 的 `tipFrameAt`，`MenuTipDisplay.cs:110-118`）：
   * 600 ms 不可见并缩到 0.9，800 ms 淡入并弹性放大，停 1000 + 80 × 字数 ms，再 2000 ms 淡出。用一条 Web Animation 放（关键帧由
   * `tipEnvelopeKeyframes` 按官方曲线采样），走合成线程、不需要逐帧脚本；文字变了（换条、改键、换语言）时先取消上一条（官方 `FadeOut()` 瞬时清掉）。
   * 写在卡片本体上，不写在外层：外层还承接离开主菜单时整组底部元素的缩小与淡出（D319，`--mm-bottom-*`），两者相乘。
   */
  $effect(() => {
    const el = cardEl
    const tip = tipText
    if (!el) return
    envelope?.cancel()
    const { keyframes, durationMs } = tipEnvelopeKeyframes(tip.length)
    // 216：创建即起步（`animateNow`，补成向前也填充）：官方 `FadeOut().ScaleTo(0.9)` 是瞬时的，换字那一帧起卡片就是不可见、缩在 0.9；
    // 直接 `animate()` 要晚约 3 帧起步，且起点之前没有填充时这几帧露出基础样式（不透明度 1、缩放 1）。
    envelope = animateNow(el, keyframes, { duration: durationMs, fill: 'forwards' })
    return () => {
      envelope?.cancel()
      envelope = null
    }
  })
</script>

{#if enabled}
  <!-- 46a：去掉 `aria-live="polite"`。提示是**装饰性**的闲置内容，不是玩家需要知道的状态变化；
       挂着 live region 会让读屏每次进主菜单都打断一次、念一条与当前任务无关的提示（WCAG 4.1.3 只要求「状态消息」被播报，这不是）。
       内容仍在文档里，读屏用户按浏览键读得到。 -->
  <div class="mm-tip">
    <div class="mm-tip-card" data-testid="menu-tip" bind:this={cardEl} style:corner-shape="superellipse(1.3219)">
      <div class="mm-tip-title"><Icon name="lightbulb" /> <b>{t(MenuStrings.tipTitle)}{t(MenuStrings.tipSeparator)}</b></div>
      <div class="mm-tip-body">{tipText}</div>
    </div>
  </div>
{/if}

<style>
  /* 310（照官方 `MenuTipDisplay.cs:63-70`）：外宽 620u = 文字区 600 + 外边距 10 × 2；宿主 `MainMenu.cs:200-203` 是 `TopCentre`，所以提示条是固定文字宽、不是全宽。
   * 原值 520u 是设计稿的排版取值（43 号票复核时作为偏离保留），310 按官方改成 620u。
   * `max-width: calc(100% - 64u)` 是视口兜底上限（小视口下不许溢出），官方没有对应声明，保留（票面「已知偏离」）。 */
  /* 117（A-01）：长度都是官方屏幕单位（`--u`，`menuUnit.ts`）：提示条在主菜单屏里，随屏幕等比缩放。数值是此前的 px（s = 1 时不变）。 */
  .mm-tip {
    position: absolute;
    bottom: calc(var(--u) * 24);
    left: 50%;
    /* 05e（D319）：离开主菜单时底部元素组 1000 ms OutQuint 缩到 0.9、500 ms OutQuint 淡出（`MainMenu.cs:372-374`，`bottomElementsFlow`）；
     * 提示条是它的对应物。变量由 `MainMenu.svelte` 在退场期间逐帧写在 `.menu-stage` 上，平时缺省 1，不改版面。 */
    transform: translateX(-50%) scale(var(--mm-bottom-scale, 1));
    opacity: var(--mm-bottom-alpha, 1);
    width: calc(var(--u) * 620);
    max-width: calc(100% - var(--u) * 64);
  }
  /* #159：手机视口里提示卡进了 `MainMenu.svelte` 的底部弹性盒（`.mm-bottom`），不再自己绝对定位：竖屏占满宽，横屏在底部条右侧、吃掉归属块剩下的宽。
   * 退场的整组缩小以下沿中点为支点（盒子贴底）。 */
  :global(.menu-stage[data-phone-layout]) .mm-tip {
    position: relative;
    bottom: auto;
    left: auto;
    width: auto;
    max-width: none;
    transform: scale(var(--mm-bottom-scale, 1));
    transform-origin: 50% 100%;
  }
  :global(.menu-stage[data-phone-layout='landscape']) .mm-tip {
    flex: 1 1 0;
    min-width: 0;
    max-width: calc(var(--u) * 420);
  }
  /* 横屏、非官方域名：底部条整条给归属块与第三方部署提示（并排，见 `MenuUnofficialNotice.svelte`），提示卡挪到底部条之上的右侧
   * （按钮区在搁板之下、Initial 态 logo 之右的那块空地）。 */
  :global(.menu-stage[data-phone-layout='landscape'] .mm-bottom:has(.mm-third-party)) .mm-tip {
    position: absolute;
    right: 0;
    bottom: calc(100% + var(--u) * 8);
    /* 260 单位：Initial 态工具栏收起、舞台放大时，卡的左沿仍在 logo 右边之外。 */
    width: calc(var(--u) * 260);
    max-width: none;
  }
  /* 卡片本体：每条提示的进出场（不透明度与缩放）由脚本的 Web Animation 写；缩放支点是上沿中点（官方 `MenuTipDisplay` 的 Origin = TopCentre，`MainMenu.cs:200-204`）。
   * 版式照官方（`MenuTipDisplay.cs:47-70`、`:90-108`）：圆角、字号、行距、外宽照官方；无外阴影（官方没有，本仓原来的阴影去掉）。
   * 描边 1px `--border-strong`：官方没有（`:47-62` 只有 Box），这是有意偏离。默认背景是暗渐变，卡与背景几乎同亮（卡内对卡外约 1.01），无描边则看不出卡的边界；读数见报告 §5.1。
   * 底：官方 #171A1C、alpha 0.75（`:57-58`）。本仓没有色相 204° 的中性 token，自建一个就等于抄色值（SPEC §0 不抄 hex），所以取同明度、同饱和度的中性阶 `--surface-2`（hsl 245 10% 10%），色相差 41°，有意保留；alpha 0.75 用 `color-mix` 写。
   * 行距：官方每行的高是 SpriteText 行高 h 加 `Spacing.Y` 2（`:68`；framework `TextFlowContainer.cs` 把 Spacing 计进 rowHeight）。h 取 1.2 × 16 = 19.2u 近似
   *   （官方 Torus 字体的度量不在仓库里），行距 21.2u。段距：`AddParagraph` 加一个段落换行，段距 = 0.5 × 行距（`ParagraphSpacing` 缺省 0.5）。
   * 圆角 10u（`:52`）。超椭圆（CornerExponent 2.5 ⇒ `superellipse(log2 2.5)`；css-borders-4 里 superellipse(K) 的指数是 2^K）由卡片上的 `style:corner-shape` 指令写，
   *   不写进 `<style>`：svelte-check 的 CSS 词表还不认这个属性，`--fail-on-warnings` 会失败。不支持的浏览器忽略它，剩下的是 border-radius 的普通圆角。 */
  .mm-tip-card {
    transform-origin: 50% 0;
    text-align: center;
    /* 117（A-19）：多行时各行等长，不让末尾两三个字单独掉到第二行。官方固定 600 宽、不做 CJK 断行处理；
     * `balance` 只在提示折行时起作用，单行时与原来相同。（官方没有，票面「已知偏离」，保留。） */
    text-wrap: balance;
    padding: calc(var(--u) * 10);
    border-radius: calc(var(--u) * 10);
    border: 1px solid var(--border-strong);
    background: color-mix(in srgb, var(--surface-2) 75%, transparent);
    color: var(--text-secondary);
    font-size: calc(var(--u) * 16);
    line-height: calc(var(--u) * 21.2);
  }
  /* 标题行：灯泡与标题同色。官方是 Pink0，本仓取强调色 token（SPEC §0：强调色自选，不抄官方色值）。 */
  .mm-tip-title {
    color: var(--accent-subtle);
  }
  .mm-tip-title b {
    font-weight: var(--font-weight-semibold);
    color: inherit;
  }
  /* 正文：另起一段（官方 `AddParagraph`），与标题行隔半个行距。 */
  .mm-tip-body {
    margin-top: calc(var(--u) * 10.6);
  }
</style>

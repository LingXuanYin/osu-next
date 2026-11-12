<script lang="ts">
  // 全局页脚的返回钮（官方 `osu.Game/Screens/Footer/ScreenFooter.cs` 里的 `ScreenBackButton`，左下角）。
  //
  // 它是官方**一个**元素：选歌页与过渡屏（`PlayerLoader`，实况入口的 `ShowFooter => !QuickRestart`，`SoloSongSelect.cs:181-189`）显示的
  // 是同一个页脚，从选歌页进过渡屏时它纹丝不动。16b S2 修复轮在 `PlayerLoader.svelte` 里照 `.ss-footer-back` 另写了一份样式；
  // S4 把两份并成这一个组件，位置与尺寸只在这里有一份——两个屏幕的包围盒因此不可能再漂开。
  //
  // 度量：`--ss-u`（1 个官方单位的像素数）、`--ss-edge`（屏幕边距）、`--ss-footer-h`（页脚高）由**宿主**写在祖先元素上
  // （选歌页写在根节点 `<main>`，过渡屏写在 `.loader-footer`；两处都由 `songSelectLayout.ts` 的同一个函数、同一组窗口尺寸算出，
  // 白名单见 `designTokenUsage.test.mts`）。组件自己不定义它们。
  //
  // 样式照 `ScreenBackButton.cs`：宽 240 单位、高 = 页脚高、左内边距 = 屏幕边距、圆角 7 单位、字号 17 单位；
  // `::before` 是官方 `ReceivePositionalInputAt`（`ScreenBackButton.cs:24-33`）的命中区外扩——向左、向下各延伸一个屏幕边距，
  // 这样点屏幕最左下角的那一个像素也算点中它。
  import Icon from './Icon.svelte'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { t } from '../i18n/index.ts'
  import { CommonStrings } from '../i18n/strings/common.ts'

  interface Props {
    /** `data-testid`：端到端按它认两个屏幕上的这一个按钮（选歌页 `footer-back`，过渡屏 `loader-back`）。 */
    testid: string
    onclick: () => void
    /** 文字，缺省是当前语言的「返回」（`CommonStrings.back`）。左侧的箭头是 chevron-left 图标（46f：原先的「‹」字符由系统字体画，改为矢量图标）。 */
    label?: string
  }

  let { testid, onclick, label }: Props = $props()
</script>

<!-- 44（H 表返回键行）：官方 `ScreenBackButton : ShearedButton`（`ScreenBackButton.cs:18`），`ShearedButton` 自己建的是 `HoverClickSounds`（`ShearedButton.cs:129`），样本集 default。 -->
<button type="button" class="screen-back-button" data-testid={testid} {onclick} use:hoverClickSounds={{ tag: `screen-back:${testid}` }}><span class="screen-back-button-icon"><Icon name="chevron-left" /></span>{label ?? t(CommonStrings.back)}</button>

<style>
  .screen-back-button {
    position: absolute;
    bottom: var(--ss-edge);
    left: var(--ss-edge);
    width: calc(var(--ss-u) * 240);
    height: var(--ss-footer-h);
    padding-left: var(--ss-edge);
    border: 0;
    border-radius: calc(var(--ss-u) * 7);
    background: var(--accent-strong);
    color: var(--text-primary);
    font-size: calc(var(--ss-u) * 17);
    cursor: pointer;
    /* 过渡屏的根元素 `pointer-events: none`（整层穿透，只有卡片、logo、返回钮自己要指针）；选歌页里这一行等于缺省值。 */
    pointer-events: auto;
  }

  /* 46f（视觉循环第二轮）：箭头与「返回」之间的间距从 0.4em 收到 0.3em：0.4 时间距与箭头同宽，读成两样东西。 */
  .screen-back-button-icon {
    display: inline-block;
    margin-right: 0.3em;
  }

  .screen-back-button::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    left: calc(var(--ss-edge) * -1);
    bottom: calc(var(--ss-edge) * -1);
  }
</style>

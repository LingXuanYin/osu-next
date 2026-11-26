<script lang="ts">
  // 34c：窗口级拖放（票面「第一阶段审查」裁定 1、7、10）。整个窗口接受把文件拖进来导入谱面与皮肤，不只是选歌页；拖着文件进入窗口时
  // 出现一层覆盖层，离开或放下时收起（段 A 审查裁定 1）。官方没有这层视觉（框架只转发 DROPFILE，`OsuGame.cs:370`），是浏览器形态补的。
  //
  // 事件挂在 `window` 上，计数用 `fileDrag.ts` 的 `nextDragDepth`（进出子元素时 dragenter / dragleave 成对出现，只看最后一个会闪）。
  //   · 只认文件（`dataTransfer.types` 含 `Files`）：文字、链接的拖动完全不碰，输入框里照常能接文字。
  //   · 带文件的 `dragover` 与 `drop` 一律 `preventDefault`：不拦的话 drop 不会触发，浏览器还会把拖进来的文件当成页面去打开 / 下载。
  //   · 取到的文件按 `importDroppedFiles` 分类：.osz / .olz 进谱面，.osk 进皮肤库（段 C，裁定 4）；其余（含文件夹）静默忽略。
  //   · 落在页面里的文件输入（设置页的皮肤导入框）上也一样走这里：window 上的 `preventDefault` 让浏览器不再把文件交给那个输入，
  //     统一走同一条流程（多个 .osk 全部进库；输入框原生的 `change` 只取第一个文件）。拖动途中读不到文件名，所以覆盖层的文案要同时说得出两类。
  //   · 游玩中拖入照官方排队：导入流程自己等本地游玩状态回到「不在游玩」再开始（`appImportFlow.ts` 的闸门）。
  // 覆盖层本身 `pointer-events: none`、`aria-hidden`：它只是视觉反馈，不接收拖放，也不进无障碍树。
  import { fade } from 'svelte/transition'
  import { quintOut } from 'svelte/easing'
  import { appImportFlow } from '../storage/appImportFlow.ts'
  import { ignoreReportedStorageFailure } from '../storage/kvStore.ts'
  import { dragCarriesFiles, filesFromDrop, nextDragDepth } from './fileDrag.ts'
  import { t } from '../i18n/index.ts'
  import { ShellStrings } from '../i18n/strings/shell.ts'

  let depth = $state(0)

  function onDragEnterOrLeave(event: DragEvent): void {
    // `dragleave` 不一定还带得出 types（读不到时按「正在拖着文件」算）：计数 > 0 说明正在拖的就是文件，这一次离开照减。
    const hasFiles = dragCarriesFiles(event.dataTransfer?.types) || (event.type === 'dragleave' && depth > 0)
    if (hasFiles && event.type === 'dragenter') event.preventDefault()
    depth = nextDragDepth(depth, { type: event.type as 'dragenter' | 'dragleave', hasFiles })
  }

  function onDragOver(event: DragEvent): void {
    if (!dragCarriesFiles(event.dataTransfer?.types)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }

  function onDrop(event: DragEvent): void {
    const hasFiles = dragCarriesFiles(event.dataTransfer?.types)
    depth = nextDragDepth(depth, { type: 'drop', hasFiles })
    if (!hasFiles) return
    event.preventDefault()
    // dataTransfer 只在事件的同步回调里有效，先取成数组再交给导入流程。
    const files = filesFromDrop(event.dataTransfer)
    appImportFlow.importDroppedFiles(files).catch(ignoreReportedStorageFailure)
  }

  function onDragEnd(): void {
    depth = nextDragDepth(depth, { type: 'dragend', hasFiles: false })
  }

  $effect(() => {
    window.addEventListener('dragenter', onDragEnterOrLeave)
    window.addEventListener('dragleave', onDragEnterOrLeave)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    window.addEventListener('dragend', onDragEnd)
    return () => {
      window.removeEventListener('dragenter', onDragEnterOrLeave)
      window.removeEventListener('dragleave', onDragEnterOrLeave)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', onDragEnd)
    }
  })
</script>

{#if depth > 0}
  <div class="drop-overlay" aria-hidden="true" data-testid="file-drop-overlay" transition:fade={{ duration: 160, easing: quintOut }}>
    <div class="drop-frame"></div>
    <div class="drop-card">
      <svg class="drop-icon" viewBox="0 0 24 24" focusable="false"><path d="M12 3.5v11M7.5 10.5 12 15l4.5-4.5M4.5 15.5v3.5h15v-3.5" /></svg>
      <p class="drop-title">{t(ShellStrings.fileDropTitle)}</p>
      <p class="drop-hint">.osz · .olz · .osk</p>
    </div>
  </div>
{/if}

<style>
  /* z-index 68：在 OSD（65）之上、FPS 表（70）之下，工具栏、通知托盘、音量浮层都被它压在下面；菜单光标（最大值）仍在最上。 */
  .drop-overlay {
    position: fixed;
    inset: 0;
    z-index: 68;
    display: grid;
    place-items: center;
    pointer-events: none;
    background: var(--drop-overlay-scrim);
  }

  /* 整窗的虚线框：告诉玩家「放在窗口的哪里都行」，不是只有中间那张卡。贴着窗口边（8px），不压到工具栏的字与页脚的按钮。 */
  .drop-frame {
    position: absolute;
    inset: var(--space-xs);
    border: 2px dashed var(--accent-text);
    border-radius: 18px;
    opacity: 0.7;
  }

  .drop-card {
    position: relative;
    display: grid;
    justify-items: center;
    gap: var(--space-xs);
    padding: var(--space-xl) var(--space-3xl);
    border-radius: 14px;
    background: var(--surface-2);
    box-shadow: 0 0 0 1px var(--border-default), 0 18px 48px hsl(245 10% 3% / 0.6);
  }

  .drop-icon {
    width: 3rem;
    height: 3rem;
    margin-bottom: var(--space-2xs);
    fill: none;
    stroke: var(--accent-text);
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .drop-title {
    margin: 0;
    font-size: 1.5rem;
    font-weight: 600;
    line-height: 1.2;
    color: var(--text-primary);
  }

  .drop-hint {
    margin: 0;
    font-size: 0.9375rem;
    color: var(--text-muted);
  }
</style>

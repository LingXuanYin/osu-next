# 232：界面音效首次播放时才合成，合成成本付在交互任务里

**Status:** ready-for-agent

**类别**：bug（性能） · **区域**：界面音效
**来源**：230（c-settcold，2026-11-18）旁支，见 `close-2026-11-14/c-settcold.md`。

## 现象

`src/audio/ui/uiSamples.ts` 的 `uiSampleSamples()`（约 `:181-188`）第一次用到某个样本时才合成，`settingsPopIn` 一次约 8 ms，付在点击 / 悬停所在的任务里。230 只预合成了设置抽屉的展开、收起两个；主菜单、选歌页、工具栏等其余界面音效第一次播放时同样付这笔。

## Agent Brief

**Category:** bug
**Summary:** 启动后在空闲期（`requestIdleCallback` 一类，分片、每片不超过一个样本）把 `UI_SAMPLE_IDS`（或该文件导出的全部样本 id）预合成进缓存；230 那两个的单独预合成并进同一处。不改任何样本的合成参数与播放时序。
**Acceptance criteria:**
- [ ] 单测：预合成跑完后，每个样本 id 的 `uiSampleSamples()` 命中缓存（不再调用合成）；预合成分片执行，单片只合成一个样本。
- [ ] 44 系（界面音效）与 230、05f 远端全绿；`npm run check` 退出 0。

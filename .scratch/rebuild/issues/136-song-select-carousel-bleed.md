# 136：选歌页轮播出血——面板延伸到筛选栏下与页脚后（B-07 后半）

**Status:** done

**类别**：bug（观感 parity） · **区域**：选歌页
**来源**：120（c-ux-select，2026-11-16）实现方报告，见 `close-2026-11-14/c-ux-select.md`。 120 做了 B-07 的前一半（去描边、圆角、裁剪框，加右侧渐变），出血部分停下等 leader 裁定。

## 官方

- `SongSelect.cs:276-277`：轮播的出血量
  - `BleedTop = FilterControl.HEIGHT_FROM_SCREEN_TOP + 5`
  - `BleedBottom = ScreenFooter.HEIGHT + 5`
  - 面板会滑到筛选栏下方和页脚后面。
- `osu.Game/Screens/Select/FilterControl.cs:108-201`：筛选块铺在 `WedgeBackground` 上（水平镜像），所以从下面滑过去的面板会被这块底挡住。

## 裁定（2026-11-16 leader）

照官方做出血，并且给筛选块补上官方的 `WedgeBackground` 楔形底。

- 43f 当年把楔形底判为不属于筛选块，这一点改按官方源码，以上面的 `file:line` 为依据。
- 观感 parity 是项目的默认立场；所有者 2026-11-16 又重申「尽可能对齐官方」。

## Agent Brief

**Category:** bug
**Summary:** 轮播滚动元素上下各扩出 B1 = 筛选栏底到屏顶的高度 + 5、B2 = 页脚高 + 5 作为出血，原来的位置用占位盒保留；筛选块照官方加不透明的楔形底；所有读轮播几何的测试 helper 统一减去出血。

**Current behavior:**
- 面板滑到筛选栏底边、页脚顶边时被硬切。
- `songSelectLayout.ts` 的 `carouselGeometry` 用底边对齐，把出血折进了框里。

**Desired behavior:**
- 面板能滑到筛选栏下方和页脚后面。
- 选中项居中、滚动钳位照官方：以出血之后的可视区为准。
- 筛选栏和页脚盖在面板上面。

**Key interfaces:**
- `src/screens/songSelectLayout.ts` 的 `carouselGeometry`；
- `src/screens/SongSelect.svelte` 的 `.ss-list` 与筛选块；
- 测试 helper `listGeometry`、`centreLine`（43g / 43m / 43n / 43o）；
- 120 spec 里的 `test.fixme('B-07 出血…')`，改成正式用例。

**Acceptance criteria:**
- [ ] 先红：把 `test.fixme` 转成正式用例，接线之前跑是红的。
- [ ] 元件级 DPR 2 截图：1280×720、1920×1080、1024×768 三个视口，改前、改后各一张，看三轮。
- [ ] 滚动帧间隔不比改前差。
- [ ] 43c / 43g / 43m / 43n / 43o / 120 远端全绿；`npm run check` 退出 0；impeccable 逐条处置。

**Out of scope:** 筛选控件的样式（43f 已做）；性能（124）。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `f7209c6b`。报告 `close-2026-11-14/c-bleed.md`。出血和楔形底都照官方做了。leader 合并后 check 9543/9543；远端把 120/124/43g/43m/43n/43o/43v/49n/32c 放在一起跑，154/154。楔形底的颜色用本仓色板，依据 §0。

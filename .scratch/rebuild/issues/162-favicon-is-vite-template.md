# 162：站点图标还是 Vite 模板的 logo

**Status:** done

**类别**：bug（模板残留） · **区域**：站点外壳 / `public/`
**来源**：c-perfx（152/155，2026-11-17）的范围外发现，见 `close-2026-11-14/c-perfx.md`。

## 现象

`public/favicon.svg` 是 Vite 脚手架模板自带的 logo（`ec56b46d` 带进来），不是本站的标志。浏览器标签页、媒体会话（点唱机 / 游玩时的系统媒体控件）显示的都是它。155 只把它改成了无滤镜的便宜版本，图形没换。

## Agent Brief

**Category:** bug
**Summary:** 换成本站自己的标志：取主菜单 logo 的自绘图形（`src/screens/sharedLogo/**` 一带，用 git grep 找生成 logo SVG 的模块），简化成适合 16–64 px 显示的版本。素材边界照 CLAUDE.md：只用本仓自绘图形，不取 osu-resources 的任何贴图或字形；配色按 SPEC §0 自选。155 的约束继续成立：图标里不许有滤镜、蒙版、模糊（`src/faviconRaster.test.mts` 守着）。
**Acceptance criteria:**
- [ ] `faviconRaster.test.mts` 仍绿；新增断言：favicon 不再含 Vite 模板的路径特征。
- [ ] 16 / 32 / 64 px 渲染截图各一张，亮色与暗色标签栏背景下都看得清，亲眼看三轮。
- [ ] `npm run check` 退出 0；155、05d 在远端全绿。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `dd69569c`。c-shell4：public/favicon.svg 换成主菜单球的简化版（竖向渐变、三枚半透明三角、白环，760 B，无滤镜）；先红 faviconRaster.test.mts 新增两条（无 Vite 模板特征、用主菜单球的渐变色）；16 / 32 / 64 px 亮暗底截图两轮，第一轮环太细已加粗。合并后 check 9712/9712。

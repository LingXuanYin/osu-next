# 347：用户看得到的项目名从 Suwebo 改成 su!webo

**Status:** ready-for-agent

**类别**：命名 · **区域**：全站文案 / logo / 公开仓说明
**来源**：所有者 2026-11-26 原话：「suwebo改为 su!webo」。313（2026-11-19 改名 Suwebo）、316、318 是上一轮改名的票，触点清单可参照 313 票面。

## Agent Brief（2026-11-26 leader 分诊）

**做什么**：凡是用户看得到的项目名（`Suwebo`、logo 字样 `suwebo`）一律改成 `su!webo`，全小写，`!` 紧跟在 `su` 后面，写法和 `osu!` 对应。句中、句首、标题也一样，不大写首字母。

**范围**：
- 先列触点：`timeout 30 git grep -n -i 'suwebo' -- src tests index.html README.md THIRD-PARTY-NOTICES.md docs public`，逐条判断用户看不看得到。
- 要改的包括：
  - `src/settings/buildInfo.ts` 的 `APP_NAME`、`index.html` 的 `<title>`。
  - 主菜单 logo 与启动屏 logo 的字样（313 票面第 16 行列的位置）。
  - logo 读屏名（318）。
  - 四语文案里指本产品的名字（316 改过的那几处，以及「了解 Suwebo」一类）。
  - README 标题和正文里的项目名。
  - 合成演示谱的元数据里的项目名（`src/testing/demoBeatmaps.ts`）。
  - 断言这些字样的测试期望。
- **不改**：
  - `package.json` 的 `name`，npm 包名不允许 `!`。
  - 仓库名、GitHub 地址、`projectLinks.ts` 的 URL、Pages 路径。
  - IndexedDB / localStorage 的存储键、文件名、标识符。
  - 已关票的票面与车道报告（历史记录）。

**注意**：
- logo 与启动屏是自绘字样：看 `!` 在那套字形里怎么画（官方 osu! logo 的 `!` 是同一字体的感叹号），宽度和间距要和字母协调，不要只把字符串一换了事。
- 如果字样是走 `svgDataUri` 的 SVG，保持纯 ASCII（`!` 本身是 ASCII）。
- 文案里 `su!webo` 后面紧跟标点时，读起来别和感叹句混淆；中文句子里照写 `su!webo`，不加引号。

**验收**：
- 先红：把断言项目名的测试期望先改成 `su!webo` 并跑红（`46a-a11y` 的 logo 读屏名、设置页文案单测等，用 `timeout 30 git grep -l -i 'suwebo' -- tests src` 机械列出）。
- `npm run check` 全绿；受影响 spec 全跑。
- 视觉三轮：主菜单 logo、启动屏 logo、设置页「了解 su!webo」处、浏览器标签页标题，远端截图，自己用 Read 看 PNG，放大看 `!` 的字形和间距。
- 改完再 grep 一次 `suwebo`（不分大小写），剩下的每一处在报告里写明为什么不改。

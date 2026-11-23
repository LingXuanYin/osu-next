# 337：韩文没有随包字体，无 CJK 字体的系统上显示方块

**Status:** needs-triage

**类别**：bug（i18n） · **区域**：字体
**来源**：2026-11-24，335 的实现和审查发现，335 之前就存在。

## 现象

- `src/app.css` 里 Noto Sans SC 有 101 个切片，unicode-range 声明了韩文音节 11172 个中的 80 个，但逐片读 woff2 的 cmap，这 80 个的字形数为 0。现代谚文 U+1100–11FF 没有声明。
- 字体栈（`--font-family-base`，`src/app.css:1386`）之后是系统字体，所以韩文全靠系统字体。
- 按字体栈推断：Windows（Malgun Gothic）、macOS（Apple SD Gothic Neo）、Android 显示正常。无 CJK 字体的 Linux 显示方块，远端 GPU 机的 ko 截图整个界面都是方块。

## 官方

`osu.Game/OsuGameBase.cs:496` 注册了 `Fonts/Noto/Noto-Hangul`。

## 待定

1. 补一份韩文子集字体（比如 Noto Sans KR，OFL 许可），按 unicode-range 切片按需加载，核对对包体积和首屏的影响。
2. 去掉 Noto Sans SC 切片里没有字形的韩文 unicode-range 声明，避免多下载切片。
3. `THIRD-PARTY-NOTICES.md` 同步更新。

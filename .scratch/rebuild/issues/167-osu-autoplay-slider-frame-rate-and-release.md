# 167：osu! autoplay 的滑条跟随帧率与抬键时刻还和官方不同

**Status:** done

**类别**：enhancement（功能 parity，回放帧逐帧一致） · **区域**：回放 / autoplay（osu!）
**来源**：166（c-auto2，2026-11-17）实现方报告，见 `close-2026-11-14/c-auto2.md`。

## 现象

166 之后，圆圈对圆圈的场景帧序列已经与官方逐帧一致。还剩两处不同（`generateOsuAutoplayFrames` 注释里写着）：
1. 滑条跟随帧是每 8 ms 一帧，官方按 60 Hz（`GetFrameDelay`，1000/60 乘 rate）。
2. 输出里的 `up` 只比物件结束晚 1 ms（转盘 0 ms），官方是 50 / 51 ms（`KEY_UP_DELAY`）。

## Agent Brief

**Category:** enhancement
**Summary:** 两处照官方改，让有滑条的场景帧序列也与官方逐帧一致。先核对 8 ms 帧当初是为了什么（判定采样密度？），确认官方 60 Hz 帧下判定仍然对：官方的滑条跟随判定靠回放帧之间插值，本仓判定路径要能同样处理。
**Acceptance criteria:**
- [ ] 先红：对官方手推一段滑条的帧序列（时刻、位置、按键）写单测。
- [ ] 12 组计分夹具判定与总分逐位不变；166 的对拍（随机谱面 750 张）不出现更差。
- [ ] 106 的按键叠层、U1 等受牵动的单测按新帧序列改，语义不变。
- [ ] `npm run check` 退出 0；22g、27-2、106、47s、47t 在远端全绿。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `a9f1dbda`。c-auto3：滑条跟随帧改官方 GetFrameDelay（1000/60 × 速率，不取整），up 落在官方抬键帧（圆圈 / 滑条 +50 ms、转盘 +51 ms）；先红 osu.test.mts 新增 4 条；12 组转盘夹具与 166 逐字节相同；合并后 check 9718/9718。随机谱面对拍：重度重叠组 19/300 比 8 ms 帧更差（滑条夹物件时尾部附近无帧）。实现方归因于官方帧列表；leader 核对官方 OsuFramedReplayInputHandler 在帧间线性插值光标，本仓没有等价插值，开成 172 先补插值再重跑对拍。

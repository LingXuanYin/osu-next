# 19g R0 最终报告

固定 pin：`1d3fb41daa0cb10fd345b6be408c47bc671b2ef5`。仅执行三次 R0，原证据全部保留；不执行第四次，不接 R1，不人工加负载，不改 spec/阈值，不核销 D68。

| job | TS | 假 GL | build | 真实 R0 / 第一红 | 清理 |
| --- | --- | --- | --- | --- | --- |
| #1 | rc2：helper 四条 TS2339 | 未跑 | 未跑 | 未跑 | cleanup0、residual0、2.549s |
| #2 | 通过 | 4/4 通过 | 通过 | 浏览器启动 rc1：Socket path too long | cleanup0、residual0、9.537s |
| #3 | 通过 | 4/4 通过 | 通过 | **真实页面基础校准未通过，rc1** | cleanup0、residual0、28.772s；shortTMP removed |

最终结论：**TS/fakeGL/build 通过，真实 R0 未通过；不能称 instrument pass。** 尚未执行 INJ-A/INJ-B。

第三次记录 68 samples、17 events、8 digests、3 contexts。首红存在 spec 的三态前提错误：`glowPresent` 在 `stamp-colour` 条件固定返回 `null`，但 spec line70 的 `bar && glow !== false` 把 unknown 当成 complete，进入“两行戳必须解码”的断言，随后因 s56 A 行缺失停止。这是测试前提错误，不能靠降低 decode 阈值掩盖。

下一步候选仅为显式 `glow === true`，或彩色背衬减 bg 的正期望 classifier。本轮未修改、未执行这些候选。全部17个自然事件保留，不吞掉、不擅自重分类。

s56 PNG 已查看：normal 接盘/果实和 N 戳存在，glow/A 区域缺失。截图 N=638、A=null；A 行13格 RGB 全为彩色背衬 `[32,32,96]`。相邻 s55/s57 的原始戳分别完整为628/647，但未保存这两张 PNG，不补造图像。GL frames628/638/647 均记录 normal/add 两个 draw、正确来源 owners、相同 canonical digest、`masked=104`、`maskErrors=0`、无 swallowed。

读回帧号准确区分：s56 的 `sample.rb` 是下一 rAF，N/A=641；`R0-exact` 的同任务 render-end N/A=643。二者完整但均不同于截图帧638。**screenshot vs render-end 不同完成帧候选仅为 unresolved evidence，b/c 未区分；不归因 GPU、产品或 Pixi。**

三次 job 的 manifest/driver-result/supervisor-result 和原始日志均已拉回，pull_rc=0；远端 rc 分别2/1/1，有匹配结果，不是 SSH255 transport unknown。

第三次独有短 TMP 已在零残留后删除。最终现场只读后检时间：2026-10-06 14:50:02 UTC。记录的 supervisor/worker/monitor/后代 PID 全部 absent；own slot 进程数0、42191监听0、共享锁free、RTX5090显存0MiB。后检保存在第三 OUT 的 `final-postcheck.txt`。

远端 `<remote-ci-root>/slots/19g` 暂留 leader 复核；未清 slot。三个本地 OUT 均位于 `.tmp/codex-resume/19g/cloud-r0-<上述job>/`。D68 保持未定、未核销。


## leader归档（2026-10-06）

固定EA基线，三轮只到R0；真实R0未通过，INJ-A/INJ-B/R1未执行。完整日志/PNG/JSON/runner及两次设施修正已归档 <shared-evidence>

helper对stamp-colour的glow固定返回null，spec guard却用glow!=false，unknown被误称complete。TS/fakeGL/build通过不等于真实仪器校准通过；leader一度在commentary误称instrument pass，已撤回。下一步须先修三态前提、保留所有自然事件与正期望/同任务校准，不能降低decode或采样阈值去绿。

全部job cleanup0/residual0，第三独有短TMP已删；leader精确删除自身completed slots/19g、剩slots=[]。D68仍未定/未核销，19f/36c仍等19g。43d已在独立树准备实现，不与此源码冲突；此报告不是关闭19g的证据。

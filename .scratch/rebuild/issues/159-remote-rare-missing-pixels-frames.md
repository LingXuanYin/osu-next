# 159：远端偶发「整帧全黑 / 某个部件那一帧没画出来」

**Status:** ready-for-agent

**类别**：bug（渲染，待查） · **区域**：游玩渲染器
**来源**：c-repro2（95/110/114/101，2026-11-17）的范围外发现，见 `close-2026-11-14/c-repro2.md`。

## 现象

- 110 的残余：远端在 postrender 采样，两批 ×20 共 35970 帧里有 5 帧全黑（约 1.4e-4）。这些帧的 draw call 数（9）和 dim / tint 与正常帧相同；本机 480 帧 0 次。
- 19f 漏接用例：远端约 1/25 偶发，J+40 那一帧中心白点没画出来，钩子里该部件 `visible: true`。47d 取证 `c-meas-47d-19fctl` 也见过一次（J+0）。
- 把 Pixi 默认片元精度全局改成 highp，做对照 ×20，20/20 绿，样本不够区分。

CLAUDE.md：不得把用户可见的 bug 归因于 GPU / 渲染引擎。所以要么证明这是读法问题（读回时机、`preserveDrawingBuffer`、合成器交换），要么找到产品漏画的原因。

## Agent Brief

**Category:** bug
**Summary:** 先判读法还是漏画。在同一帧里同时取两份读数：WebGL `readPixels`（在 postrender 里，`gl.finish()` 之后）和页面截图。全黑帧如果 `readPixels` 正常、只有截图黑，就是读法或合成器问题，改测试的读法；如果 `readPixels` 也黑，二分 Pixi 渲染路径（RT 复用、滤镜链、纹理上传时机），在产品里修。
**Acceptance criteria:**
- [ ] 远端 ≥ 20000 帧的成对读数与判读写进报告。
- [ ] 判为产品漏画的，修后同样的采样量 0 次；判为读法的，改测试读法，并用人为制造的漏画证明新读法仍能抓到。
- [ ] `npm run check` 退出 0；36c、19f、47d 在远端全绿。

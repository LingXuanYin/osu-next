// 124 / D-05：载入时把游玩里会用到的 WebGL 程序先编译、链接一遍。
// 官方在启动时预编译常用着色器（`osu.Game/Screens/Loader.cs:117-144` 的 `ShaderPrecompiler`），游玩中不临时编译。
// Pixi 在某个渲染管线第一次画东西时才编译它的程序，而 WebGL 的编译链接是同步的（`getProgramParameter` 等它完成）：
// osu 第一个滑条第一次走「不合批的 Graphics」（顶点多于 400 的描边，`GraphicsContextSystem` 的 `batchMode: 'auto'`）时，那一帧本机 34.5 ms、远端 350 ms。
// 这里在载入期（过渡屏还在、游玩没开始）把每条管线各画一次到一张 1×1 的离屏纹理上，之后游玩里同一程序直接复用。

import { AlphaFilter, Container, Graphics, Mesh, MeshGeometry, RenderTexture, Sprite, Texture, type Renderer } from 'pixi.js'

/** 画一遍各条管线：合批的 Graphics / Sprite（批处理程序）、不合批的 Graphics（GraphicsPipe 自己的程序）、Mesh（NineSliceSprite、Text 之外的网格）、带 AlphaFilter 的容器（滤镜程序与它的离屏回合）。 */
export function warmGameplayShaders(renderer: Renderer): void {
  const target = RenderTexture.create({ width: 1, height: 1 })
  const root = new Container()
  const batched = new Graphics().circle(0, 0, 1).fill(0xffffff)
  const unbatched = new Graphics()
  unbatched.context.batchMode = 'no-batch'
  unbatched.moveTo(0, 0).lineTo(1, 1).stroke({ width: 2, color: 0xffffff, cap: 'round', join: 'round' })
  const sprite = new Sprite(Texture.WHITE)
  const mesh = new Mesh({ geometry: new MeshGeometry({ positions: new Float32Array([0, 0, 1, 0, 1, 1]), uvs: new Float32Array([0, 0, 1, 0, 1, 1]), indices: new Uint32Array([0, 1, 2]) }), texture: Texture.WHITE })
  const filtered = new Container()
  filtered.addChild(new Graphics().rect(0, 0, 1, 1).fill(0xffffff))
  filtered.filters = [new AlphaFilter({ alpha: 0.5 })]
  root.addChild(batched, unbatched, sprite, mesh, filtered)
  try {
    renderer.render({ container: root, target })
  } finally {
    root.destroy({ children: true })
    target.destroy(true)
  }
}

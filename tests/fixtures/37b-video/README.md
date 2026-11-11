# 37b 视频夹具（本仓自己生成，随仓库）

全部由 `testsrc2` / `smptebars`（ffmpeg 自带的合成测试源）生成，没有任何社区谱面素材。
`tests/37b-background-video.spec.ts` 把它们装进 `.osz` 里用，视频时长由用例现读（`loadedmetadata`），不写死。
扩展名必须在官方白名单里（`.mp4 .mov .avi .flv .mpg .wmv .m4v`），`.webm` 不在，所以不用 WebM。

生成命令（ffmpeg 8.1；编码器见 `ffmpeg -encoders`）：

```
# 主夹具：AV1，320x180，4 s，25 fps（开放编解码，Playwright 的 chromium 能解）
ffmpeg -f lavfi -i "testsrc2=size=320x180:rate=25" -t 4 -c:v libaom-av1 -crf 45 -b:v 0 -cpu-used 8 -pix_fmt yuv420p -an -movflags +faststart clip-av1.mp4
# 第二个不同内容的 AV1（多视频用例各用各的字节）：色条
ffmpeg -f lavfi -i "smptebars=size=320x180:rate=25" -t 4 -c:v libaom-av1 -crf 45 -b:v 0 -cpu-used 8 -pix_fmt yuv420p -an -movflags +faststart clip-av1-b.mp4
# 同一份 AV1 装进 .m4v 名字（MP4 容器）
ffmpeg -i clip-av1.mp4 -c copy -f mp4 clip-av1.m4v

# 格式探针（D367）：每个白名单扩展名一份真容器，160x90，2 s
ffmpeg -f lavfi -i "testsrc2=size=160x90:rate=25" -t 2 -c:v libx264    -pix_fmt yuv420p -an legacy-h264.mp4
ffmpeg -f lavfi -i "testsrc2=size=160x90:rate=25" -t 2 -c:v libx264    -pix_fmt yuv420p -an -f mov legacy-h264.mov
ffmpeg -f lavfi -i "testsrc2=size=160x90:rate=25" -t 2 -c:v mpeg4      -pix_fmt yuv420p -an legacy-mpeg4.avi
ffmpeg -f lavfi -i "testsrc2=size=160x90:rate=25" -t 2 -c:v flv1       -pix_fmt yuv420p -an legacy-flv1.flv
ffmpeg -f lavfi -i "testsrc2=size=160x90:rate=25" -t 2 -c:v wmv2       -pix_fmt yuv420p -an legacy-wmv2.wmv
ffmpeg -f lavfi -i "testsrc2=size=160x90:rate=25" -t 2 -c:v mpeg1video -pix_fmt yuv420p -an -f mpeg legacy-mpeg1.mpg
```

ffmpeg 的 mov 封装器不收 AV1 / VP9（`av1 only supported in MP4 and AVIF`），所以 `.mov` 探针用 H.264。

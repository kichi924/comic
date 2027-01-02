# 生漫日漫线稿模型

`anime.onnx` 是 [Informative Drawings](https://github.com/carolineec/informative-drawings) 的 anime_style 卷积网络，来源为 [Kazuhito00 的 ONNX 转换版](https://github.com/Kazuhito00/Informative-Drawings-ONNX-Sample/blob/541eb96e237d1f68fc68b4219958347c84b6dd2f/model/anime_style_512x512.onnx)。两个上游仓库均标注 MIT，许可文本见本目录。用于从静态分镜提取学习得到的黑白线稿。输入 RGB 取值为 0 到 255，输出白纸为 1，墨线为 0。前端在此基础上合成上色、网点和五官。

为减少浏览器内存和 CPU 开销，仅将 ONNX 输入高宽从 512 固定为 320，未改变权重。原版 SHA-256 为 `b173ca227c00947a26c21fa9850611288316993c37c77d13c6dedb6ba717608e`。随站点提供的版本为 `3f2bd78a0531373fe2d35e35b6eb53ff1cbb425dfda156c156aff86bbd5bd385`。如需复现，在独立的 Python 环境中安装 onnx，使用以下代码。

```python
import onnx
model = onnx.load('anime_style_512x512.onnx')
for index in (2, 3):
    model.graph.input[0].type.tensor_type.shape.dim[index].dim_value = 320
onnx.checker.check_model(model)
onnx.save(model, 'anime.onnx')
```

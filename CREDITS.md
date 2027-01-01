# 第三方资源

- 本地语音识别：`onnx-community/whisper-base`（基于 OpenAI Whisper Base），Apache-2.0。模型在浏览器本机运行，语音与音轨不上传。
- 模型运行库：Transformers.js，Apache-2.0；ONNX Runtime Web，MIT。
- 语音模型来源：`https://huggingface.co/onnx-community/whisper-base`。首次使用时通过同源代理按需下载并缓存，也可按项目配置自托管；模型文件不重复打入本源码包。
- 故事重编排方法参考：`https://github.com/danjdewhurst/story-skills`，MIT。项目内 `skills/story-restructure` 仅保留适用于真实视频证据边界的情节主干、节拍与连续性审校方法；许可证见 `skills/licenses/story-skills-MIT.txt`。
- 分镜方法参考：Serge Shima，`https://github.com/smixs/visual-skills`，CC BY 4.0。项目内 `skills/storyboard-direction` 改写为真实候选画面的纵向漫画选帧规则，不用于生成无依据的新镜头；许可证与署名见 `skills/licenses/visual-skills-CC-BY-4.0.txt`、`skills/licenses/visual-skills-NOTICE.txt`。

- 生漫 v78 的首页插图与六张 AI 风格展示卡为本次生成的示意素材。视频示例、原本地样图及历史参考资料来自上传的 v77 包，正式发布前请核对其商用授权。

- v79「晴日手记」的相机与花海、「樱花粉」的猫与樱花由本次图像生成工具制作。两幅图均为站点插画，画风卡片仅作预览。

## v80

- 十张本地样图由本次生成的摄影风格素材经应用自身渲染器处理。非真实用户投稿。
- 分镜沿用上述两套技能的时间顺序和证据规则。参考 [PySceneDetect AdaptiveDetector](https://github.com/Breakthrough/PySceneDetect/blob/main/scenedetect/detectors/adaptive_detector.py) 的邻域相对变化方法，结合自有 RGB 网格和稳定性判断。
- 漫画处理参考 [OpenCV NPR](https://github.com/opencv/opencv/blob/4.x/modules/photo/src/npr.cpp) 的保边与提线流程及 [Lygia Kuwahara](https://github.com/patriciogonzalezvivo/lygia/blob/main/filter/kuwahara.glsl) 的局部滤色思路，独立实现像素算法。
- 普通话识别使用 [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models) 的 zipformer-ctc-small-zh-int8-2025-07-16，浏览器端 ONNX Runtime Web 推理。字节词表格式参照 [icefall](https://github.com/k2-fsa/icefall/blob/master/icefall/byte_utils.py)。权重未提交，商业发行前需单独核实该模型的使用和分发授权。

## v81

- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 0.10.35，Apache-2.0。使用 [Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) float16 第 1 版模型。构建脚本使用固定摘要校验官方源或相同字节的镜像。模型未提交，发布前应单独核对模型许可及实际使用地的个人信息要求。
- 标题及拟声词使用[站酷快乐体](public/fonts/zcool-kuaile/README.md)，随附 SIL OFL 1.1 许可。
- 人像原帧和验收用短片来自本项目 v80 合成样图。人像成稿由本地关键点绘制和分镜排字流程输出。

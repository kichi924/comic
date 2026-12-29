# 第三方资源

- 本地语音识别：`onnx-community/whisper-base`（基于 OpenAI Whisper Base），Apache-2.0。模型在浏览器本机运行，语音与音轨不上传。
- 模型运行库：Transformers.js，Apache-2.0；ONNX Runtime Web，MIT。
- 语音模型来源：`https://huggingface.co/onnx-community/whisper-base`。首次使用时通过同源代理按需下载并缓存，也可按项目配置自托管；模型文件不重复打入本源码包。
- 故事重编排方法参考：`https://github.com/danjdewhurst/story-skills`，MIT。项目内 `skills/story-restructure` 仅保留适用于真实视频证据边界的情节主干、节拍与连续性审校方法；许可证见 `skills/licenses/story-skills-MIT.txt`。
- 分镜方法参考：Serge Shima，`https://github.com/smixs/visual-skills`，CC BY 4.0。项目内 `skills/storyboard-direction` 改写为真实候选画面的纵向漫画选帧规则，不用于生成无依据的新镜头；许可证与署名见 `skills/licenses/visual-skills-CC-BY-4.0.txt`、`skills/licenses/visual-skills-NOTICE.txt`。

- 生漫 v78 的首页插图与六张 AI 风格展示卡为本次生成的示意素材。视频示例、原本地样图及历史参考资料来自上传的 v77 包，正式发布前请核对其商用授权。

- v79「晴日手记」的相机与花海、「樱花粉」的猫与樱花由本次图像生成工具制作。两幅图均为站点插画，画风卡片仅作预览。

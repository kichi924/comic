# 生漫 · comic

把短视频里的生活片段做成可编辑的竖屏漫画。项目以 v55 核心源码为基础，加入解码画布复用修复和宠物四格打样台。

## 应用入口

- `/` 生漫主应用。浏览器抽帧和语音识别，服务端接收候选图与转写做理解，支持原影漫画化和逐格修饰。素材建议使用 H.264 MP4，最长约 3 分钟、最大 300 MiB。
- `/pet-studio.html` 宠物四格。也可从首页进入。选择照片或从视频暂停取帧，逐格填写短句，替换全部四格后可关闭样张水印并导出 PNG。素材仅在浏览器内处理，关闭前请导出。该页面无需数据库和 AI，可单独由静态服务器提供。

## 在云端开发环境运行

使用 Node.js 24、npm 11。打开仓库根目录的终端。

```sh
cd app
npm ci
npm run check
npm test
node --test contracts/story.test.mjs
npm run build
npm run dev -- --host 0.0.0.0 --port 3000
```

仅在受访问控制的开发环境启动开发服务。构建产物位于 dist/public 与 dist/boot.js。仅托管静态文件无法运行主应用后端。

## 完整功能配置

在云端的密钥设置中配置环境变量，不提交真实密钥。

- MySQL 8.4 连接使用 DATABASE_URL。首次仅对专用空开发库运行 `npm run db:push` 建表。现有迁移记录缺少完整空库基线，升级已有数据库前应在备份副本上演练。
- 生产运行需要 APP_ID、APP_SECRET、KIMI_AUTH_URL、KIMI_OPEN_URL。平台网关和对象存储按授权配置 KIMI_AGENTGW_BASE_URL、KIMI_AGENTGW_API_KEY、KIMI_STORAGE_RESOURCE_ID。浏览器语音模型下载需要可访问的模型资源，代理可设置 ASR_MODEL_HOST。
- 配置后在 app 目录执行 `npm start`，端口由 PORT 控制，默认 3000。部署前自行补齐授权的示例视频、风格预览、图标等静态资源。当前为开发版，仅含测试积分，尚无真实支付。开放外部访问前请验证权限、资产分享、账务与完整实片流程。

## 继续开发

前端入口在 app/src/pages/Home.tsx，抽帧在 app/src/lib/video.ts。理解与任务位于 app/api/video-understanding.ts 和 app/api/jobs.ts。app/contracts/story.ts 提供事件时间线、补帧建议和基础分页的独立示例，尚未接入主流程。四格工具源码在 app/public/pet-studio.html。

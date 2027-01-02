# 生漫 v82 · 视频转日漫与电影条漫

[v82 云端与本机 AI、胶片和验收](docs/V82.md) · [日漫试读](docs/previews/v82/manga.jpg) · [电影试读](docs/previews/v82/movie.jpg)

首页提供四款 AI 日漫与八款电影胶片。上传后可在「日漫线稿」选择本机或本站云端免费计算，默认在本机运行。旧版本说明中的「本地漫画」已由这两个入口替代。

[v81 人物和分镜说明](docs/V81.md) · [同一帧对比](docs/previews/v81/slider.png) · [试读六格漫画](docs/previews/v81/comic.jpg)

[v80 画风、语音和选帧说明](docs/V80.md) · 云预览构建前执行 `sh scripts/prepare-zh-asr.sh`。旧版指南中的语音限制以 v80 为准。
从一段日常短视频生成能读、能改、能回放的分镜漫画。访客可先试《雨夜来信》，也可以选择本地画风并导入字幕。登录后可以保存、发布、管理分享、兑换 Plus。当前交付适合受控内测。付费整格重绘、内容治理、域名、真机验收与现金支付边界见 [发布验收](docs/发布验收.md)。

- [v79 网站换肤和个人云端预览](docs/网站皮肤与云端体验.md) · [晴日手记桌面](docs/previews/v79/journal-1440.png) · [手机](docs/previews/v79/journal-390.png) · [樱花粉](docs/previews/v79/blossom-390.png) · [管理后台](docs/previews/v79/admin.png)
- [v78 产品与评审](docs/产品与评审.md) · [视频理解](docs/视频理解.md) · [会员与后台验收](docs/会员QA.md)
- v78 历史截图 · [桌面首页](docs/previews/desktop.png) · [手机首页](docs/previews/mobile.png) · [在线阅读](docs/previews/reader.png) · [积分兑换](docs/previews/plus.png) · [支付管理](docs/previews/admin.png) · [示例 JPG](docs/previews/comic.jpg)
- 示例 JPG 来自自动化测试，作品已按撤销流程下线，二维码指向测试机。正式分享请从自己的 HTTPS 站点生成。

## 在 Codex Cloud 体验

请先看 [v79 体验指南](docs/网站皮肤与云端体验.md)。个人预览使用独立数据库、媒体卷和端口 3001。默认「晴日手记」，管理员可通过「会员中心 → 管理后台 → 网站外观」更换。以下命令均在云环境中运行。

## 使用 v78 预构建运行包

**预构建运行包**包含 dist、迁移工具、网站服务与本地演示配置。解压后在包含此文件的目录运行。需要支持 Compose v2 的 Docker、POSIX shell 与 OpenSSL，Windows 用户可在 WSL 中操作。

```sh
sh local-demo.sh
```

首次启动拉取 node:22-alpine 与 mariadb:11.4，创建专用数据库和私有图片卷。等待启动后打开 http://127.0.0.1:3000 。若端口已占用，可用 `LOCAL_WEB_PORT=3062 sh local-demo.sh`。本机演示仅监听回环地址，每个新账号赠送 2000 测试积分。支付宝、微信支付和云端 AI 均未启用。此演示配置请勿用于公网。

1. 点击「体验示例」，点第一格 Live 查看静音原片，进入「编辑漫画」修改台词。
2. 选择「分享网页」并注册。再次选择分享，按需勾选公开 Live，生成链接。可下载 HTML 与带作品二维码的 JPG。在本机另开隐私窗口访问链接，可验证回流和点赞。
3. 打开「我的作品」查看阅读、点赞和注册数并撤销链接。打开「会员中心」维护档案、查询流水、用积分兑换 Plus。
4. 测试自己的素材时选「本地漫画」，先用短 MP4 搭配 SRT。网络或设备不支持本机转写时，可选跳过语音。可用 [示例字幕](docs/示例字幕.srt) 搭配 public/demo/rain-letter.mp4 测试。运行包内该片位于 dist/public/demo/。详见 [字幕格式与证据规则](docs/视频理解.md)。

```sh
docker compose --env-file .env.compose ps
docker compose --env-file .env.compose logs --tail 80 web
docker compose --env-file .env.compose stop
```

再次启动请沿用 `.env.compose` 和原数据库卷，修改端口时也请沿用同一套凭据。不要将该文件打包或提交。Compose 项目名默认为 shengman78。

## 从源码构建

**源码包**包含前后端、锁文件、建表迁移、测试与 v77 历史文档。构建在 Linux、Node.js 24 与 npm 上验证，容器运行使用 Node.js 22。先在项目根目录执行下列命令。

```sh
npm ci
npm run check
npm run lint
npm test -- --maxWorkers=3
npm run build
```

构建后可直接按上节启动本地演示，或按下一节连接自己的环境。开发热更新使用 `npm run dev`。前端通过 Vite 加载同站服务端入口，完整生产服务由 `npm start` 提供。不要只部署 dist/public。运行包中的 JS 已包含服务端依赖，直接运行时无需 npm ci。

## 独立站点与数据库

准备空的 MySQL 协议数据库，使用 utf8mb4。已在 MariaDB 11.4 系列实测。需要执行迁移的账号具有建表、修改结构、创建索引与外键权限。运行时建议另配最小权限账号。单个图片请求上限 8 MiB，反向代理请求上限建议至少 10 MiB，数据库 max_allowed_packet 可设 64 MiB。按实际模型耗时配置网关超时。

```sh
cp .env.example .env
openssl rand -hex 32
```

将生成的随机值存入独立环境的 APP_SECRET。不得使用示例账号名或公开值作为密钥。密钥变更会使旧登录失效。设置以下选项，勿将任何生产密钥放进 VITE_ 变量。

| 环境变量 | 用途 |
| --- | --- |
| APP_ID、APP_SECRET | 每个环境各自的应用标识与随机签名密钥 |
| DATABASE_URL | mysql://用户名:经过URL编码的密码@地址:端口/库名 |
| COMIC_MEDIA_DIR | 单机模式设为项目目录之外、仅服务进程可读写的持久化绝对路径。禁止由静态服务器直出。单机模式关闭云端重绘 |
| KIMI_AGENTGW_BASE_URL、KIMI_AGENTGW_API_KEY | 与代码所用多模态及 generate_image 工具协议兼容的服务端网关。未配置时保留免费本地路径 |
| KIMI_STORAGE_RESOURCE_ID | 远端存储资源标识。使用网关存储和重绘时需配置并清空 COMIC_MEDIA_DIR。两种存储切换前需迁移媒体文件 |
| SIGNUP_CREDITS | 正常默认 0，允许整数 0 至 100000。生产赠分前须配套限流和防滥用 |
| ASR_ENABLED | 设为 false 时停用语音识别与权重下载，仍可导入 SRT / VTT |
| PRIVATE_PREVIEW | 设为 true 时在分享界面提示私人体验范围，访问控制由云平台负责 |
| ASR_MODEL_HOST | 本机语音模型的服务端下载源，默认 hf-mirror.com。需可访问 onnx-community/whisper-base/resolve/main/ 下的模型文件 |
| VITE_ASR_MODEL_HOST、VITE_LOCAL_AI_ASSETS | 源码构建前的模型地址或本地权重开关。启用本地权重时放到 public/models/onnx-community/whisper-base/，自行提供 q8 所需完整文件并重新构建 |
| PORT | 服务端监听端口，默认 3000 |

先迁移数据库再启动，多个实例的同一数据库只执行一次迁移。源码也可在开发阶段使用 `npm run db:migrate`，两种方式沿用同一迁移记录。

```sh
node dist/migrate.js
npm start
```

使用同源 HTTPS 域名和根路径，保留 Host、Cookie 与查询参数。代理不得共享缓存 /api/。访问 /api/capabilities 仅能检查配置开关，实际权限和连通性需要真实任务复验。外部域名的登录 Cookie 要求 HTTPS。二维码和 HTML 使用生成时的站点地址，localhost、内网地址及临时域名不适合对外分享。

### 初始化管理员

没有预置管理员或默认密码。先在站内注册专用账号，核实账号归属，再由数据库管理员取得真实 id 与 unionId。下面示例将申请账号假设为 studio_ops，示例编号 123 必须换成查询结果。

```sql
SELECT id, unionId, role FROM users WHERE unionId = 'local:studio_ops';
UPDATE users SET role='admin' WHERE id=123 AND unionId='local:studio_ops' AND role='user';
```

本机 Compose 可通过以下命令进入其专用数据库控制台。确认仅一行更新后重新登录，在「会员中心」进入后台。后台可管理普通账号、查流水、调积分、赠送权益、暂停与恢复、下架分享、核对操作记录、维护支付商户号草稿。商户号草稿不会开通支付。

```sh
docker compose --env-file .env.compose exec db sh -c 'exec mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"'
```

### 从 v78 升级

备份原数据库、私有媒体和密钥，构建后用原迁移流程应用 0008_site_appearance。首次未配置站点皮肤时默认「晴日手记」。新开独立预览时请保持独立的项目名和卷。

### 从 v77 升级

- 先备份数据库和文件存储，保留原版本与密钥。在隔离副本核对已执行迁移及实际表结构，特别是手工建表、旧匿名 owner、旧测试积分与已发布的历史分享。仅凭客户端 Cookie 不再认领历史空间，未绑定的旧内容需要人工核验归属。
- 以 db/migrations/meta/_journal.json 的顺序为准。补齐新库所需基础结构。0006_members 引入会员、审计、会话版本及扣费归属，0007_share_likes 加入唯一点赞与撤销级联。旧库中缺失或重复的表、列和索引须先在副本核对。避免按文件名字典序执行全部 SQL 或强制推表。
- 验证余额、会员、登录、旧作品读取、旧版已生成格、分享撤销及旧任务恢复，再分批切换流量。出现错账或归属异常时停写并回切到一致的数据库和媒体备份。新旧站不要共用写入路径。
- 原始 README-v77.md、PRD-生漫-v77.md、verifier/v1、verifier/v2 和 miniprogram 为历史基线。收费和业务流程延续 v78，v79 的外观、体验限制和测试见体验指南。小程序与 App 未在本轮发布。

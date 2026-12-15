# 个人导航

[English](README.en.md) | 简体中文

个人导航是一个部署在 Cloudflare Workers 上的书签与工具站。访客可以浏览公开导航、搜索站点和提交留言，管理员可以整理收藏、管理提醒并分享文件。应用使用 TypeScript 和 Vite，结构化数据保存在 Cloudflare D1，图片和传输文件保存在私有 R2 存储桶。

## 功能与入口

| 功能 | 入口 | 用途 |
| --- | --- | --- |
| 公开导航 | `/` | 按分类和子分类浏览站点，支持站内搜索和 Google、百度、必应搜索。站内搜索支持拼音全拼和首字母。 |
| 导航管理 | `/admin` | 管理分类、子分类和站点，支持拖拽排序、批量整理、公开标签、私密备注和可见性设置。 |
| 访客留言 | 首页「留言建议」 | 访客可以提交留言或推荐站点，管理员可在后台处理或审核收录。 |
| 提醒中心 | 管理页「提醒中心」 | 管理站点签到、订阅到期、VPS 库存和价格提醒，并设置收件邮箱。 |
| 文本云盘 | `/admin/textdisk/` | 创建、编辑和整理文本文件，生成只读分享链接。 |
| 个人图床 | `/admin/images/` | 上传、分组和管理图片，生成可撤回的外链，为导航站点选择图标。 |
| 文件传输 | `/admin/files/` | 上传、归档和下载原始文件，支持断点续传和带有效期的取件链接。 |
| AI 助手 | 管理页右下角 | 提供通用问答、本站操作说明和公开收藏推荐。 |

后台功能共用管理员密码和 Session。公开导航仅展示公开分类中已分组的公开站点，站内搜索遵守相同的可见性规则。

## 使用说明

### 提醒中心

在「提醒邮箱」中可设置最多 5 个收件地址，并为每个地址勾选要接收的签到、订阅到期、VPS 补货和 VPS 涨价提醒。已有地址默认接收全部类型。配置 Resend 并保存地址后，可点击该地址下方的「发送测试邮件」。

- **站点签到**支持按北京时间自然日或累计小时设置周期。待签到项目会在提醒中心显示，标记完成后重新计算下次提醒时间。
- **订阅到期**支持设置提前提醒天数，填写 `0` 表示到期当天开始提醒。站点签到和订阅到期每天北京时间 20:00 合并成一封邮件，有待提醒项目时发送。
- **VPS 监控**通过 [StockPing](https://meowvps.com/tools/stock/) 获取补货事件和价格。管理员可按商家、套餐名称和计费周期查找并关注套餐，搜索结果按每期原币标价升序排列。关注后默认开启补货提醒，可单独开启涨价提醒。补货每分钟检查，涨价每 15 分钟进入检查队列，并比较同币种、同计费周期的报价。

### 文件与分享

| 工具 | 容量与访问 |
| --- | --- |
| 文本云盘 | 单文件最多 2,000,000 个字符。持有分享链接的人可读取对应文本。 |
| 个人图床 | 单图最多 10 MiB，每批最多 20 张。图片与站点图标共用 512 MiB 容量。普通上传保留原图，生成图标时会缩小并转换为 WebP。图片默认私密，可按需开启外链。 |
| 文件传输 | 单文件最多 5 GiB，传输区默认 8 GiB。临时文件保留 7 天，也可长期保存。取件链接默认有效 24 小时，可选 1 小时或 7 天。上传文件夹前先将其打包成 ZIP。 |

图床外链和文件取件链接均由 Worker 校验权限。自动托管的站点图标随引用它的站点可见性开放。

### 导入与备份

打开管理页的「导入与备份」，可导入浏览器导出的 HTML 书签、导出导航书签，以及下载和恢复导航 JSON。导入前可以预览，导入的站点默认私密。恢复支持合并和覆盖两种方式，覆盖前需先下载现有导航备份。

导航 JSON 包含分类、站点及其管理属性，请按私密数据保管。完整备份还需保存 D1 数据及对应的 R2 对象。

### AI 助手

助手使用 Cloudflare Workers AI。发起对话时，Worker 会提交当前问题、最近对话、本站使用说明及匹配的公开站点摘要。通过运行时变量 `AI_ASSISTANT_ENABLED` 控制入口，`1` 为开启，`0` 为关闭。 [Workers AI 用量与定价](https://developers.cloudflare.com/workers-ai/platform/pricing/)

## 部署到 Cloudflare

### 1. 准备资源

在项目目录安装依赖并登录 Wrangler。建议使用 Node.js 22.13 或更新的 LTS 版本。Windows PowerShell 可用 `npm.cmd` 和 `npx.cmd` 运行相同命令。

```bash
npm ci
npx wrangler login
```

首次部署时，创建所需的 D1 数据库和私有 R2 桶。已有资源可直接复用。

```bash
npx wrangler d1 create start
npx wrangler r2 bucket create images
npx wrangler r2 bucket create transfers --storage-class Standard
```

编辑 [`wrangler.jsonc`](wrangler.jsonc)，使数据库 ID、存储桶名称和自定义域名与目标 Cloudflare 账户一致。

| 绑定 | 对应资源 |
| --- | --- |
| `DB` | D1 数据库 `start` |
| `IMAGES_BUCKET` | 私有 R2 桶 `images` |
| `TRANSFERS_BUCKET` | 私有 R2 桶 `transfers` |
| `ASSETS` | 前端构建目录 `dist/` |
| `AI`、`ASSISTANT_RATE_LIMITER` | Workers AI 和助手限流 |

R2 桶应保持私有。分享路由应遵循 Worker 的缓存响应头，以便撤回外链或取件链接时及时生效。

### 2. 配置运行时变量

| 变量 | 配置条件 | 用途 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | 必填，Secret | 管理员密码 |
| `SESSION_TOKEN_PEPPER` | 必填，Secret | 用于计算会话与登录限流记录的随机值 |
| `RESEND_API_KEY` | 启用邮件提醒时必填，Secret | Resend API 密钥 |
| `RESEND_FROM_EMAIL` | 启用邮件提醒时必填 | 已验证域名下的发件地址 |
| `AI_ASSISTANT_ENABLED` | 可选 | 使用 `1` 开启助手，使用 `0` 关闭 |
| `TRANSFER_STORAGE_LIMIT_GIB` | 可选 | 传输区容量，单位 GiB，接受正整数，默认 `8` |

可在 Cloudflare 控制台配置运行时变量和 Secrets，也可用 `npx wrangler secret put <变量名>` 设置 Secret。使用邮件提醒时，先在 Resend 验证发件域名，部署后在「提醒中心 → 提醒邮箱」保存收件地址。 [Cloudflare Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Resend 域名验证](https://resend.com/docs/dashboard/domains/introduction)

### 3. 应用生产数据库迁移

部署前检查并应用 [`migrations/`](migrations/) 中的待执行迁移。

```bash
npx wrangler d1 migrations list start --remote
npx wrangler d1 migrations apply start --remote
```

`apply` 会应用所有待执行的迁移，请先核对列表和目标数据库。 [Cloudflare D1 迁移](https://developers.cloudflare.com/d1/reference/migrations/)

### 4. 发布并验证

使用 **Cloudflare Workers Builds** 时，配置生产分支，构建命令设为 `npm run build`，部署命令设为 `npx wrangler deploy`。生产 D1 迁移成功后推送生产分支。 [Cloudflare Git 部署](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/)

手动部署时执行：

```bash
npm run build
npx wrangler deploy
```

部署完成后，检查首页可见性、后台登录、文件管理和分享链接。启用邮件时，在提醒中心确认收件邮箱和发件配置，并查看 Worker 的 Cron 调用及 Resend 发送记录。Worker 使用 UTC 调度，`0 12 * * *` 对应北京时间 20:00，`* * * * *` 按分钟运行 VPS 监控。

## 本地开发

在项目根目录创建本地 `.dev.vars`，填写 `ADMIN_PASSWORD` 和 `SESSION_TOKEN_PEPPER`。联调邮件时再配置 Resend 变量。请将 `.dev.vars` 和真实凭据留在本地，提交前检查 Git 状态。

```bash
npm ci
npx wrangler d1 migrations apply start --local
npm run dev:worker
```

访问 Wrangler 输出的本地地址，默认端口为 `8787`。如需前端热更新，在另一个终端运行 `npm run dev`，并保持本地 Worker 运行以提供 API。联调使用本地 D1，生产迁移使用 `--remote`。

| 命令 | 用途 |
| --- | --- |
| `npm run dev:worker` | 构建前端并启动本地 Worker |
| `npm run dev` | 启动 Vite 开发服务 |
| `npm test` | 运行自动化测试 |
| `npm run build` | 运行 TypeScript 检查并构建前端 |

## 项目结构

| 路径 | 用途 |
| --- | --- |
| [`src/worker.ts`](src/worker.ts) | Worker 入口、请求路由和定时任务 |
| [`src/`](src/) | 导航界面、管理员工具及业务模块 |
| [`public/`](public/) | 静态资源和文本云盘页面 |
| [`migrations/`](migrations/) | D1 数据库迁移 |
| [`tests/`](tests/) | 自动化测试 |
| [`wrangler.jsonc`](wrangler.jsonc) | Cloudflare 绑定、域名和定时任务配置 |

## 开源许可证

本项目采用 [MIT License](LICENSE)。

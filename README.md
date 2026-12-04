# 个人导航

一个部署在 Cloudflare Workers 上的个人工具站。导航、管理员管理、签到提醒、订阅到期提醒和文本云盘共用一个 Worker；需要持久化的功能使用同一个 D1 数据库，但按功能使用不同的数据表。

## 功能

- 公开导航：分类、子分类和站点支持公开/私密控制。
- 管理页面：维护分类、子分类、站点顺序、图标、私密备注、公开标签和可见性。
- 搜索：站内搜索，以及 Google、百度、必应外部搜索。
- 站内搜索支持中文、英文、拼音全拼和首字母，覆盖站名、网址、公开标签、分类及子分类；拼音库按需加载。管理页搜索结果右侧可直接编辑站点，公开页和管理员紧凑布局不显示编辑入口。
- 公开标签：编辑时可直接修改输入框内的已有标签，清空输入框后保存即可删除。标签用分号分隔，也接受旧的逗号格式。最多 10 个，每个最多 24 个字符，忽略大小写去重。管理员和访客都可查看及搜索，公开接口仅返回访客可见站点的标签。管理页可按当前子分类的单个标签筛选，切换分类或子分类时清除筛选；筛选后排序保留隐藏站点的位置，切换筛选清空批量选择。
- 访客仅能查看公开分类下已分组的公开站点；分类计数和站内搜索遵守相同规则。未分组站点仅在管理员页面显示。
- 公开页和管理页按子分类显示站点；本次打开页面时记住各分类最后选择的子分类，首次进入和重新打开页面默认选中第一个子分类，不写入浏览器存储。管理页额外提供“未分组”筛选，无子分类时可直接整理未分组站点。进入管理模式后，分类、子分类标签和站点可直接拖拽排序，松开后自动保存；普通状态不可拖动，“未分组”不参与排序。子分类拖到标签栏左右边缘时持续自动滚动，松开或取消即停止；管理页重新渲染后保留各分类的标签栏滚动位置。分类和站点保留“前移/后移”按钮，子分类编辑弹窗仅修改名称；分组内站点排序保留其他组的位置。
- 已取消站点公开备注的编辑、展示和搜索，使用公开标签展示补充信息；历史备注仍保留在数据库和 JSON 备份中，编辑其他字段不会清除，私密备注继续仅管理员可见。此调整无需新增数据库迁移，标签功能仍需已有的 `0013_entry_tags.sql`。
- 管理页可删除空子分类，有站点时按钮禁用且服务端拒绝删除；空子分类明确显示当前组为空。
- 切换搜索引擎保留关键词；编辑弹窗支持未保存提醒、Esc 关闭和键盘焦点管理；站点图标加载失败时显示名称首字。
- 批量整理：管理模式每次最多选择 50 个站点，支持移动分类/子分类、修改公开或私密状态；切换分组会清空选择。
- 站点移动：通过编辑或批量整理移入其他分类、子分类（含未分组）时，统一追加到目标组末尾；仅编辑名称、链接等内容时保留原位置。
- 保存站点及批量整理后，接口直接返回保存后的站点和相关子分类，管理页据此更新导航，无需重新请求完整导航、登录状态、提醒、邮箱设置及订阅列表；保存失败时保留表单和原列表。
- 管理页优先加载导航，再后台读取提醒设置及订阅；签到提醒直接从当前导航计算。删除站点、签到和拖拽/按钮排序仅更新相关数据，不重新加载整个管理页；排序失败时恢复原顺序，后台加载不会覆盖正在编辑的导航表单。
- 网址提示：新增和编辑时，忽略协议差异、`www`、默认端口、末尾斜线、常见跟踪参数及参数顺序，提示可能重复的页面；保留业务参数、路径大小写、非默认端口、其他子域名和 hash 路由。同站点不同页面仅作轻提示，不阻止保存，也不会自动修改网址。
- 提醒状态：按北京时间显示到期倒计时、过期天数，区分到期状态与邮件提醒状态，提供续期日期快捷操作及最近邮件提交记录；邮件服务接收不代表送达。
- 外观：公开导航和管理页通过太阳/月亮图标切换浅色和深色主题，默认浅色，偏好保存在当前浏览器。公开页和管理页均可通过列表/网格图标按钮切换卡片和紧凑列表，分别记忆布局偏好。管理页紧凑布局与访客页使用同一浏览样式，不显示站点编辑或排序操作；点击“管理”自动切换到卡片布局，管理中切换到紧凑布局则结束管理。独立的文本云盘页面不受此设置影响。
- 访客留言：无需登录，可只留言或可选附上站点。管理员在“访客留言”中逐条标记已读、忽略或审核加入导航，留言本身不公开。
- 签到提醒：支持按北京时间自然日或按累计小时设置周期。
- 邮件提醒：由 Cron 每天检查，通过 Resend 发送签到和订阅到期汇总邮件。
- 订阅提醒：维护少量会员、域名或服务的到期日期；`0` 表示到期当天提醒。
- 文本云盘：提供轻量的文本文件管理与分享能力，复用管理员 Session，数据存储在 D1 的 `textdisk_files` 表中。
- 文件传输：上传和下载原件，支持临时中转、长期保存、分片续传和可撤回的取件链接。
- AI 助手：启用后在管理页右下角打开，支持通用问答、本站操作帮助和公开收藏推荐。

## 页面和接口

| 地址 | 认证 | 用途 |
| --- | --- | --- |
| `/` | 无 | 公开导航页与访客留言表单 |
| `/api/public/feedback` | 无，仅同源 POST | 提交留言及可选站点 |
| `/api/admin/feedback` | 管理员 Session | 待处理留言列表 |
| `/api/admin/feedback/<id>` | 管理员 Session，同源 POST | 逐条批准、已读或忽略 |
| `/api/admin/assistant/chat` | 管理员 Session，同源 POST | AI 对话及公开收藏推荐 |
| `/admin` | 管理员密码 | 导航管理、签到提醒、订阅提醒和提醒邮箱 |
| `/admin/textdisk/` | 管理员 Session | 文本文件管理和编辑 |
| `/admin/files/` | 管理员 Session | 文件上传、续传、归档及取件链接 |
| `/files/<ID>/<Token>` | Token | 有效期内下载单个原始文件 |
| `/textdisk/<Token>/<路径>/<文件名>` | Token | 公开读取已分享的文本文件 |

`/admin/textdisk/` 直接访问时，如果当前没有 Session，会跳转到 `/admin` 登录；登录成功后返回文本云盘页面。导航管理和文本云盘使用同一套管理员密码和 Session。

## AI 助手

登录 `/admin` 后，从右下角的头像打开。助手可以回答通用问题、介绍本站操作，以及推荐导航公开页能看到的已有收藏。收起面板可继续对话，刷新、退出或点「新对话」会清空当前记录。

- 发送消息时，问题、最近两轮对话、本站使用说明和匹配的公开站点摘要会交由 Cloudflare Workers AI 处理。模型收到的站点摘要只含名称、域名、分类和标签等公开字段；站点链接由 Worker 从已有收藏生成。
- 仓库的 `wrangler.jsonc` 已设定 `"AI_ASSISTANT_ENABLED": "1"`，并通过 `keep_vars` 保留控制台已有的运行时变量。按现有流程部署后即可试用。若希望用完免费额度后停止推理，请确认 Cloudflare 账户使用 Workers Free。将开关设为 `"0"` 后重新部署即可关闭。复用现有 Worker 和 D1，无需新的 Secrets 或数据库迁移。
- Workers Free 的 AI 免费额度为每天 10,000 Neurons，UTC 00:00 重置。查看 Cloudflare 控制台的 Workers AI 用量即可核对实际消耗。额度耗尽时仍可使用站内搜索。[Workers AI 定价](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- `npm.cmd test` 使用模拟 AI binding。真实本地联调时可使用同目录的临时 Wrangler 配置副本，将 `ai.remote` 设为 `true`，保留本地 D1，登录 Wrangler 后以 `wrangler dev --config <配置副本> --var AI_ASSISTANT_ENABLED:1` 启动。真实联调会使用账户的 Workers AI 额度。[Cloudflare 本地开发绑定](https://developers.cloudflare.com/workers/local-development/bindings-per-env/)

## 访客留言与站点审核

- 访客通过首页“留言建议”提交，留言、站点名称、站点链接任填至少一项即可提交，留言最多 2000 字；站点链接仅允许不含用户名、密码的 HTTP(S) 链接。站点名称可单独提交，链接有值但名称为空时使用域名。
- 同一来源在每个 15 分钟窗口内最多提交 5 条，来源地址仅用于生成哈希限流键，不直接存储 IP。留言列表和审核接口仅管理员可访问。
- 管理页顶部“访客留言”显示待处理记录；纯留言支持“标记已读”或“忽略”，附站点名称或链接时支持“审核并加入”或“忽略”；只有站名时由管理员补全链接。每次展示最早 100 条，处理后可刷新加载后续记录。
- 审核时可修改站名、URL、分类、子分类和可见性，复用相似网址提示，默认设为私密。留言不会自动展示在导航中；公开站点仍必须位于公开分类且已分组。
- 批准与建站在同一个数据库批次中完成，并使用唯一关联防止重复加入。已读、忽略和批准记录留在数据库中，移出待处理列表。
- 上线前先执行 `0010_visitor_feedback.sql` 迁移；不需要增加 Secrets，也不会自动发送邮件或通知访客。

## 管理员认证

- 管理员只有密码登录，没有公开注册和用户管理功能。
- Session 保存于 D1，Cookie 使用 `HttpOnly` 和 `SameSite=Lax`；生产环境使用 `Secure`。
- Session 有效期为 7 天。
- 同一来源在 15 分钟内最多允许 5 次失败登录尝试。
- 管理员修改、删除、排序和签到操作要求同源请求。

必须配置以下 Worker Secrets：

| 名称 | 必需 | 用途 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | 是 | 管理员登录密码 |
| `SESSION_TOKEN_PEPPER` | 是 | Session 和登录限制记录的哈希辅助值 |
| `RESEND_API_KEY` | 邮件提醒需要 | Resend API 密钥 |
| `RESEND_FROM_EMAIL` | 邮件提醒需要 | 已验证域名下的发件地址 |

不要把真实密码、API key、pepper 或 `.dev.vars` 提交到 GitHub。

## 签到和邮件提醒

### 网页签到

添加站点时可以设置提醒方式：

- `天`：按北京时间自然日计算，完成签到后在目标日期的北京时间 `00:00` 进入提醒周期。
- `小时`：从完成签到的时间开始累计小时数。

待签到项目会显示在管理员页面的提醒中心中，完成签到后重新计算下一次提醒时间。

### Resend 邮件

Worker 的 Cron 配置为 `0 12 * * *`。Cloudflare Cron 使用 UTC，对应北京时间每天 `20:00`。

- 当天没有待签到或订阅到期提醒时，不发送邮件。
- 有任一类提醒时，只发送一封汇总邮件。
- 邮件收件人是在管理员页面的“提醒邮箱”中保存的唯一邮箱。
- 邮件发送记录按北京时间日期去重，避免同一天重复发送。

启用邮件提醒需要：

1. 应用 `0007_email_reminders.sql` 和后续迁移。
2. 配置 `RESEND_API_KEY` 和 `RESEND_FROM_EMAIL`。
3. 在 Resend 验证发件域名。
4. 在管理员页面保存收件邮箱。
5. 部署包含 Cron 配置的 Worker。

Resend 发件域名的 DNS 记录按 Resend 控制台说明添加到 Cloudflare；只需要发送邮件，不需要启用 Receiving。

### 待确认：普通账户签到提醒与发信服务

以下为待确认方案，尚未实施。当前仍由 Resend 向管理员设置的唯一邮箱发送提醒。

- **开户方式**：仅由管理员邀请，还是允许用户自行注册？是否允许用户自行绑定或更换提醒邮箱，邮箱验证由谁负责？
- **提醒权限与范围**：普通账户是否只能为自己启用、管理和完成签到？是否先只开放签到提醒，订阅到期提醒继续由管理员使用？
- **发送与去重**：若支持多个账户，每人只收到属于自己的签到汇总。确认是否沿用当前发送时间，并将发送去重从按日期调整为按账户和日期。
- **发信服务**：少量邀请用户可试用 Cloudflare Email Sending，Workers 免费计划仅能发往已验证的地址，每个收件人需点一次 Cloudflare 的验证链接，同一账户的目的地址上限为 200 个。若开放自助注册或频繁换绑邮箱，优先评估保留 Resend，也可比较支持向未验证地址发送的 Workers 付费计划。[Cloudflare 收件地址验证](https://developers.cloudflare.com/email-service/configuration/destination-addresses/) · [Cloudflare 限额](https://developers.cloudflare.com/email-service/platform/limits/) · [Cloudflare 定价](https://developers.cloudflare.com/email-service/platform/pricing/) · [Resend 定价](https://resend.com/pricing)
- **切换条件**：如果决定迁移，先确认实际收件箱能收到邮件，并验证定时发送、失败重试及重复发送保护，再切换正式发送渠道。

## 订阅到期提醒

订阅提醒提供面向个人使用的基础管理功能，适用于少量订阅记录：

- 在管理员页面新增、编辑、启用、停用或删除订阅。
- 到期日期格式为 `YYYY-MM-DD`。
- `提前提醒天数 = 7` 表示提前 7 天，`0` 表示到期当天提醒。
- 从提醒日起，每天北京时间 `20:00` 将该订阅加入邮件汇总，过期后仍继续提醒，直到保存续期、停用或删除。同一天仍只发一封汇总邮件。
- 续期后按新的到期日重新计算提醒日。
- 管理链接和备注都是可选的。
- 当前不包含自动续订、支付记录或批量导入。

## 文本云盘

文本云盘用于管理和分享小型文本资料，页面地址为 `/admin/textdisk/`。服务使用导航项目已有的管理员认证，不需要额外密码或独立账号体系。

- 文件和文件夹保存在同一个 D1 中的 `textdisk_files` 表，和导航、提醒、订阅使用不同的数据表。
- 管理端支持新建、编辑、保存、重命名、移动和删除文件或文件夹。
- 文本内容单文件上限约为 `2,000,000` 个字符。
- 文本文件可以生成 Token 分享链接；分享接口仅允许读取对应文件内容。
- Token 是文件访问凭据，分享链接不应授予不必要的访问范围。
- 文本云盘不使用 KV，也不需要单独部署 Pages 前端。

文本云盘管理页面由当前 Worker 的 Workers Assets 提供，公开分享内容由 Worker 路由直接读取。

## 文件传输

登录导航管理页后打开「文件传输」。上传默认私密，上传完成后临时文件保留 7 天；也可选择长期保存，或在过期前修改。生成的取件链接默认有效 24 小时，可改为 1 小时或 7 天。文件到期、撤回链接或生成新链接后，旧链接无法再下载。图片、视频及其他文件都按原始字节存储和下载。

- 单文件上限 5 GiB；超过 16 MiB 的文件分片上传。上传整个文件夹时，先将它打包成 ZIP 再上传。网络中断、暂停或刷新后，从列表选择原文件继续，浏览器会先核对已接收分片。未完成的上传超过 24 小时无进展后进入定时清理。
- 内容存在私有 R2 Standard 桶 `transfers`；清单、上传进度及权限存在现有 D1。删除和过期清理由 Worker 处理，R2 删除成功后释放传输区容量。传输区默认 8 GiB，可在 Wrangler 的 `vars` 或 Cloudflare 运行时变量设置正整数 `TRANSFER_STORAGE_LIMIT_GIB` 调整。此限制和账户的 R2 免费额度分别计算，图床仍占用同一个账户的免费额度。

首次发布前，在 Cloudflare 账户中创建 **私有、Standard 类型**的 `transfers` 桶，然后应用 D1 迁移。若主分支连接了 Git 自动部署，先完成这两步，再推送代码。

```powershell
npx.cmd wrangler r2 bucket create transfers --storage-class Standard
npx.cmd wrangler d1 migrations apply start --remote
```

取件通过本站 Worker 检查权限。请保持 R2 桶私有，并让 `/files/*` 遵循 Worker 的不缓存响应。R2 的默认未完成 multipart 清理可兜底；已上传文件的保留期限由 D1 管理。

## 数据库和迁移

项目使用 Cloudflare D1，绑定名称为 `DB`，当前配置的数据库名称为 `start`。迁移文件位于 `migrations/`，按顺序包括：

| 迁移 | 内容 |
| --- | --- |
| `0001_initial.sql` | 初始导航数据表和登录限制表 |
| `0002_admin_secret_sessions.sql` | 管理员 Session 表 |
| `0003_subcategories.sql` | 子分类 |
| `0004_private_notes.sql` | 私密备注 |
| `0005_reminder_modes.sql` | 签到提醒模式 |
| `0006_convert_elapsed_reminders_to_hours.sql` | 转换旧的累计提醒数据 |
| `0007_email_reminders.sql` | 管理员邮箱和邮件发送记录 |
| `0008_subscriptions.sql` | 订阅到期提醒 |
| `0009_textdisk.sql` | 文本云盘文件表 |
| `0010_visitor_feedback.sql` | 访客留言、来源限流和站点审核关联 |
| `0011_image_library.sql` | R2 图床元数据和分享权限 |
| `0012_site_icons.sql` | 自动站点图标标记、内容去重和域名缓存 |
| `0013_entry_tags.sql` | 站点标签，已有站点默认无标签 |
| `0014_file_transfers.sql` | 文件传输记录和已确认分片 |

功能共用一个 D1，但数据表按用途分开：导航使用 `categories`、`subcategories`、`entries`；认证使用 `admin_sessions` 和 `login_attempts`；邮件使用 `reminder_settings` 和 `reminder_email_deliveries`；订阅使用 `subscriptions`；文本云盘使用 `textdisk_files`；访客留言使用 `visitor_feedback` 和 `feedback_rate_limits`。

部署时应按迁移编号顺序将目标 D1 更新到当前版本；后续数据库结构变化使用新的迁移文件。

## 本地开发

要求：

- Node.js `>=20`
- 已安装依赖的 npm 项目
- 本地运行 Worker 时需要 Wrangler

在 Windows PowerShell 中执行：

```powershell
npm.cmd ci
node .\node_modules\wrangler\bin\wrangler.js d1 migrations apply start --local
npm.cmd run dev:worker
```

`npm.cmd run dev:worker` 会先构建前端，再启动 Wrangler 本地 Worker，完整预览请打开其输出的本地地址（默认 `http://localhost:8787`）。需要前端热更新时，再在第二个终端运行 `npm.cmd run dev`；Vite 会将 `/api` 转发到 `http://127.0.0.1:8787`。仅启动 Vite 无法提供 Worker API 和 D1 功能；后端未启动时会显示明确的接口错误，不会把 HTML 首页当作导航数据。

本地 Worker 可通过项目根目录的 `.dev.vars` 读取以下环境变量：

```text
ADMIN_PASSWORD=本地运行所需的管理员密码
SESSION_TOKEN_PEPPER=本地运行所需的随机字符串
RESEND_API_KEY=邮件提醒所需的 API key
RESEND_FROM_EMAIL=已验证域名下的发件地址
```

常用命令：

```powershell
npm.cmd run build       # TypeScript 检查并构建到 dist/
npm.cmd run test        # 运行 Vitest 全量测试
npm.cmd run test:watch  # 监听模式运行测试
npm.cmd run dev         # 仅启动 Vite
npm.cmd run dev:worker  # 启动完整本地 Worker
```

本地 D1 与远程 D1 相互独立。

## 部署到 Cloudflare

### 1. 登录并安装依赖

```powershell
npm.cmd ci
node .\node_modules\wrangler\bin\wrangler.js login
```

### 2. 检查并应用远程迁移

```powershell
node .\node_modules\wrangler\bin\wrangler.js d1 migrations list start --remote
node .\node_modules\wrangler\bin\wrangler.js d1 migrations apply start --remote
```

目标 D1 应包含 `migrations/` 中的全部迁移，当前版本要求包含 `0013_entry_tags.sql`。

### 3. 配置 Secrets

```powershell
node .\node_modules\wrangler\bin\wrangler.js secret put ADMIN_PASSWORD
node .\node_modules\wrangler\bin\wrangler.js secret put SESSION_TOKEN_PEPPER
node .\node_modules\wrangler\bin\wrangler.js secret put RESEND_API_KEY
node .\node_modules\wrangler\bin\wrangler.js secret put RESEND_FROM_EMAIL
```

如果 `RESEND_FROM_EMAIL` 已在 Cloudflare Worker Variables 中配置，可以不重复配置为 Secret。邮件提醒未启用时，可省略 `RESEND_API_KEY` 和 `RESEND_FROM_EMAIL`。

### 4. 构建并部署

```powershell
npm.cmd run build
node .\node_modules\wrangler\bin\wrangler.js deploy
```

`wrangler.jsonc` 当前配置了：

- Worker 名称：`start`
- Worker 入口：`src/worker.ts`
- 静态资源目录：`dist`
- 静态资源绑定：`ASSETS`
- D1 绑定：`DB`
- Cron：`0 12 * * *`
- 文本云盘和 API 路径优先交由 Worker 处理

如果使用 Cloudflare Workers Builds，可以让生产分支构建并部署；数据库迁移仍应单独执行并检查结果。

## 部署验证

1. 打开 `/`，确认公开页面只显示公开分类和站点。
2. 打开 `/admin`，确认密码登录和导航管理正常。
3. 打开提醒中心，确认签到提醒、订阅提醒和提醒邮箱状态正常。
4. 直接打开 `/admin/textdisk/`，确认未登录时跳转 `/admin`，登录后返回文本云盘。
5. 新建一个文本文件并保存，确认 D1 中 `textdisk_files` 有对应记录。
6. 在 Cloudflare Triggers 中确认 Cron 为 `0 12 * * *`。
7. 邮件功能启用后，在 Resend 中查看发送状态。

## 故障排查

### 文本云盘无法加载文件列表

确认远程 D1 已应用 `0009_textdisk.sql`，并重新部署包含当前 Worker 路由和 `public/admin/textdisk/index.html` 的版本。文本云盘不是独立 Pages 项目，不需要另外部署前端。

### 没有收到邮件

依次检查：

1. `reminder_settings` 中已经保存收件邮箱。
2. `RESEND_API_KEY` 和 `RESEND_FROM_EMAIL` 已配置。
3. Resend 发件域名已经验证。
4. 当前存在签到逾期项目或到期订阅。
5. Cron 已部署并执行到当天的北京时间 `20:00`。
6. `reminder_email_deliveries` 没有记录当天已发送的邮件。

## 目录说明

| 路径 | 作用 |
| --- | --- |
| `src/worker.ts` | Worker 路由、导航 API、认证 API 和 Cron 入口 |
| `src/client.ts` | 导航公开页、管理页及交互逻辑 |
| `src/styles.css` | 导航页面样式 |
| `src/auth.ts` | 管理员密码和 Session |
| `src/feedback.ts` | 访客留言校验、限流、列表与原子审核 |
| `src/reminders.ts` | 签到提醒时间计算 |
| `src/email-reminders.ts` | Resend 邮件提醒 |
| `src/subscription-reminders.ts` | 订阅到期日期和提醒查询 |
| `src/textdisk.ts` | 文本云盘 D1 操作和分享接口 |
| `index.html` | Vite 导航页入口 |
| `public/admin/textdisk/index.html` | 实际部署的文本云盘前端 |
| `public/navigation-icon.svg` | 导航页和文本云盘使用的品牌图标 |
| `migrations/` | D1 数据库迁移 |
| `tests/` | Vitest 自动化测试 |
| `vite.config.ts` | Vite 构建配置 |
| `wrangler.jsonc` | Worker、Assets、D1 和 Cron 配置 |

## 手动书签导入、导出与导航备份

登录管理页后，打开右上角“导入与备份”。不增加定时任务、外部服务或数据库迁移；功能代码在打开弹窗时才加载。

- **HTML 导入**：选择 Chrome、Edge、Firefox 等浏览器导出的书签 HTML，先预览再确认。顶层文件夹对应分类，更深层级合并成 `子分类 / 更深文件夹`；没有文件夹的书签归入“导入书签”。无效协议或超长条目跳过并计数，所有导入站点默认私密，之后可用现有批量整理调整可见性和分类。
- **HTML 导出**：默认仅导出访客实际可见的站点，同时排除私密分类、私密站点及未分组站点。管理员可勾选包含全部站点。HTML 仅保存名称、网址和文件夹关系，不携带备注、标签或签到属性。
- **JSON 备份**：保存导航分类、子分类、站点、排序、图标、可见性、历史公开备注、私密备注、公开标签、签到间隔与状态。兼容不含标签的旧版备份，恢复时默认无标签。包含空分类和未分组站点。文件为明文，请妥善保管；它不是整个 D1 数据库备份，不包含留言、订阅、文本云盘、图床文件及其管理记录、邮件设置、会话、凭据或浏览器外观偏好。图床图标仅备份链接，不能用于恢复已删除的图片。
- **合并恢复**：同名分类合并，保留已有内容及属性，追加新内容。重复网址按现有规范化规则默认跳过，可选择仍添加；同站点不同路径仅提示。来自私密分类的站点即使并入同名公开分类，也保持私密。
- **覆盖恢复**：仅接受本站格式的 JSON，按备份替换全部导航数据，包括重复条目及公开/私密属性。必须先下载覆盖前备份、确认保存并输入“覆盖恢复”。其他工具的数据不受影响。

文件上限 5 MB；单份备份最多 1,000 个分类、5,000 个子分类和 5,000 个站点。合并后的总量也按此校验。预览表显示前 200 个站点，统计及写入覆盖全部有效条目。预览后数据变化会拒绝提交；写入在一个 D1 batch 事务中完成，失败整体回滚。

验证：`npm test` 与 `npm run build`。真实 SQLite 事务测试需要 Node 22.13+（较早版本跳过该组）；运行 `npm run dev` 后，可打开 `/tests/bookmarks-browser.html` 检查 HTML 解析及用模拟数据操作预览、合并和覆盖，不接触实际数据库。该测试页不包含在生产构建中。

## R2 个人图床与图标托管

直接访问 `/admin/images/`，也可手动将图床地址添加为导航站点；和文本云盘复用管理员登录。图片保存在 R2，名称、分组、内容摘要及分享权限保存在现有 D1。未增加 KV、第三方服务或生产依赖；图床前端独立构建，导航图标选择器按需加载。调研与取舍见 [R2 图床方案](docs/r2-image-research.md)。

- 点击、拖拽或粘贴上传，单图最多 10 MiB，每批最多 20 张，逐张显示结果，可重试失败项。接受 PNG、JPEG、GIF、WebP、ICO；服务端检查实际内容，不接收 SVG/HTML。
- 图床总容量上限为 0.5 GiB（512 MiB），普通图片、站点图标和待清理记录共用额度。图床显示已用容量，R2 对象删除后释放空间，复用已有图片不重复计入。
- 默认私密，仅管理员可查看。已有相同的私密图片会复用；已有公开图片不会被当作新的私密上传复用。
- 支持搜索、分组、私密/外链筛选、分页、预览、下载、改名和删除。普通上传保留原图；勾选“生成图标”时在浏览器转换为最长边 256 像素的 WebP，不适用于动态图。
- 在图片“管理”中主动开启外链，再复制链接或 Markdown。关闭外链后旧链接不再响应；再次开启生成新链接。已经被他人下载的副本不能撤回。
- 编辑站点时，点击图标区域的“从图床选择”按钮，选择已开启外链的图片。选择器不会自动公开私密图片；关闭外链或删除图片会使对应站点图标失效。
- 上传/删除中断会保留未完成记录，管理员可重试删除清理。R2 与 D1 不支持跨服务事务，因此不能保证服务中断时绝对没有残留文件。

### 首次启用：需要你执行

**如果 Git 推送会触发自动部署，请先完成前两步。** 以下命令在项目目录执行，需要登录有权限的 Cloudflare 账号。

1. 在 Cloudflare 控制台启用 R2（若要求开通计费，由你自行确认），创建名为 `images` 的私有桶；也可执行：

   ```powershell
   npx.cmd wrangler r2 bucket create images
   ```

   当前 `wrangler.jsonc` 已配置绑定 `IMAGES_BUCKET` → `images`。使用其他桶名时同步修改 `bucket_name`，绑定名保持不变。**不要开启桶的 r2.dev 公开访问或绑定公开域名**；分享通过本站 Worker 的 `/images/…` 路由检查权限，不需要 S3 密钥。

2. 应用 D1 迁移（图床需要 `0011_image_library.sql`，自动站点图标还需要 `0012_site_icons.sql`，不会修改已有导航数据）：

   ```powershell
   npx.cmd wrangler d1 migrations apply start --remote
   ```

3. 推送触发既有自动部署，或手动构建并部署：

   ```powershell
   npm.cmd run build
   npx.cmd wrangler deploy
   ```

4. 打开 `/admin/images/` 上传测试图片，确认默认私密；开启外链后用未登录窗口验证可见，再关闭并刷新验证失效。导航编辑中选择已分享的图标并保存。

没有 R2 绑定或 D1 表时，图床会提示具体配置步骤，导航和文本云盘仍独立使用。不要对 `/images/*`、`/icons/*` 或 `/api/admin/images*` 配置忽略源站头的强制缓存规则：普通图片和图床管理预览使用 `Cache-Control: no-store`；自动站点图标使用 `private, no-cache, must-revalidate`，浏览器可保留图片，但每次使用须重新校验权限。两者都会检查 D1 当前权限。自动图标可在权限校验后复用 Worker 内部边缘缓存，命中浏览器 ETag 时直接返回 304；仍有相应 Worker/D1 请求，缓存未命中时还会读取 R2。列表每页 40 张且懒加载，普通图片预览读取原图，大图较多时仍会增加传输和浏览器解码开销；站点图标建议用“生成图标”上传。

图床不包含在导航 JSON 备份中，完整备份需同时保存 R2 对象和 D1 的 `image_library`、`site_icon_cache` 表；恢复其中一个无法独立恢复图床。导航备份中的 `/icons/…` 链接依赖原图床和站点域名；跨站迁移还需恢复对应图床对象及元数据。当前不提供图床自动备份或迁移工具。

### 自动保存站点图标（一期）

- 新增站点时留空图标，站点先保存，再通过 Worker 后台任务获取并存入现有 R2。下次加载导航时显示托管图标；当前页面保留原来的外部图标和 Emoji 兜底，不轮询等待。失败不影响站点保存，可在编辑中重试。
- 编辑弹窗的魔棒按钮优先重新获取并保存图标到图床，验证成功后预览，点击“保存站点”才替换站点图标。普通获取错误保留原值；明确未找到且当前为空或为同域名第三方来源链接时，清空表单图标并提示未找到。获取期间更改网址、选择其他图标或关闭弹窗，迟到的结果不会覆盖选择。
- 来源兼容：服务器请求与浏览器直接加载可能收到不同响应。临时网络或 5xx 错误最多重试一次，两次共享原有 5 秒时限；拒绝访问、限流和带 `Retry-After` 的响应不自动重试同一服务器来源。仅当 API 明确报告 `ICON_SOURCE_UNAVAILABLE`（502/504）时，手动获取及旧第三方链接的编辑预览恢复浏览器直接加载同一个第三方链接，最多等待 6 秒。浏览器加载成功则使用外链，以失败提示明确未保存到图床、未验证占位图，并保留 API 返回的原始失败原因（如来源 HTTP 403 或超时）；此模式只检查图片能否显示，不读取内容进行占位图校验或上传，因此可能显示第三方返回的占位图。浏览器也失败则保留原错误。鉴权、明确未找到、格式、大小、转换及存储失败不触发此模式，不访问站点自身或其他图标服务。
- 占位图过滤：服务器元数据的 `source` 为 `default`、`sourceUrl` 为 `default.svg`，或来源返回 404/410、匹配已确认的灰底居中单字母 SVG 模板（即使 HTTP 200），统一提示“未找到站点图标”，不回填、不转换、不保存；后台也不回写这类图标。识别针对具体模板，不按“含有字母”一概拦截正常 Logo。旧第三方链接打开编辑框后先通过只读接口获取已验证内容，以临时 Blob 图片预览；服务器来源不可用时才按上述浏览器直连模式预览。该检查不批量删除或改写已有数据库记录，手动点击获取并保存站点后才持久化表单变更。
- SVG 来源：手动获取遇到 UTF-8 SVG 时，由已登录编辑器以 Blob 图片解码，按比例缩小至最长边 256 像素并转换为 PNG，再回传保存到“站点图标”。仅保存成功后回填托管链接；转换或上传失败保留原图标。原始 SVG 不插入页面 DOM、不直接作为文档提供，也不存入图床；普通上传仍拒绝 SVG/HTML。此转换按需加载，不新增生产依赖。浏览器图片模式的脚本和外部资源限制见 [MDN](https://developer.mozilla.org/en-US/docs/Web/SVG/Guides/SVG_as_an_image)。后台新增遇到 SVG 时仍保留外部图标显示，可在编辑中点击魔棒转换并托管。
- 已有 Emoji、自定义图片链接和手动选择的图床图片均不会被自动覆盖。仅普通新增入口触发后台获取；一期不批量处理已有站点，不处理导入、批量操作或留言收录产生的站点。
- 图标记录默认归入“站点图标”，按完整域名复用（路径不参与，子域名分别缓存），相同内容仅在自动图标之间去重，不复用普通私密图片。缓存不自动过期，显式点击魔棒可刷新；刷新后其他站点的旧图标保持不变。来源切换不批量改写已有图床记录或第三方链接，旧 `faviconextractor.com` 和 `a.favicon.im` 链接仍可识别并在编辑时通过新来源获取预览。
- 自动图标在图床标记“随导航可见性”，无法单独开启普通外链。`/icons/{id}` 仅在至少一个公开分类中的公开且有子分类的站点引用它时向访客提供；其他情况仅管理员可查看。共享图标仍被其他公开站点引用时保持可见。删除站点不删除图标；删除图床图片则立即使引用失效。
- 加载优化：用一次 D1 查询同时检查图片和公开引用；浏览器 ETag 命中时省去 R2 读取和图片传输。Worker 内部用 Cache API 缓存不可变图片内容 24 小时，缓存键包含图片 ID 和内容摘要，不能通过 HTTP 直接访问。所有请求先检查当前权限，再返回 304 或读取内部缓存；不缓存权限结果。缓存不可用时回退 R2，无需新绑定、依赖或数据库迁移。边缘缓存仅对已写入的节点生效，首次加载仍取决于网络线路、D1 和 R2；不保证比第三方的长期浏览器缓存更快。参见 [Cloudflare Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/)。
- 图标来源使用 `https://favicon.vemetric.com/{域名}?size=128&format=png`。先追加 `response=json` 获取最多 16 KiB 的元数据，确认不是默认占位图后，再从固定同源图片接口下载；不访问元数据中的 `url` 或 `sourceUrl`。元数据无效时明确报错，不以浏览器显示成功替代校验。参见 [Vemetric API](https://vemetric.com/favicon-api)。仅发送域名，不发送输入网址的路径、查询参数或凭据；两次请求都只允许同源重定向，并与重试共享总计 5 秒截止时间，图片最多 1 MiB。Vemetric 通常直接返回 PNG，仍保留按内容校验 PNG/JPEG/GIF/WebP/ICO 和浏览器 SVG 转换能力。原始 SVG 和 HTML 不入库，不新增生产依赖、数据库迁移、站点自身直取或其他来源兜底。
- 先执行 `npx.cmd wrangler d1 migrations apply start --remote`，再部署新版。继续使用现有 `IMAGES_BUCKET` 私有桶，无需 KV、新桶或新 Secrets。后台任务失败仅记录通用日志；R2/D1 非跨服务事务，取消表单、刷新失败或异常中断可能留下未引用记录，可在图床手动清理。

# 个人导航

一个基于 Cloudflare Workers、D1 和 Vite 的个人导航站。支持公开浏览、管理员管理、站内搜索、分类管理、签到提醒、订阅到期提醒，以及通过 Resend 发送每日邮件提醒。

## 功能概览

- 公开导航页：访客只能看到公开分类和公开站点。
- 管理员页面：管理分类、子分类和站点，可新增、编辑、删除和调整顺序。
- 可见性控制：分类和站点都可以设置为公开或私密。
- 站点信息：支持站点名称、网址、备注、图标 URL、Emoji 或根据网址自动获取图标。
- 搜索引擎切换：`站内`、`谷歌`、`百度`、`必应`。
- 站内搜索：输入时即时显示结果，也可以按回车搜索。
- 签到提醒：支持按天或按小时设置签到周期，并显示待签到和逾期项目。
- 邮件提醒：每天北京时间 `20:00` 检查逾期项目，有逾期项目时通过 Resend 发送一封汇总邮件。
- 订阅到期提醒：以订阅到期日期为基础，提前指定天数发送一次提醒，并合并到同一封 Resend 邮件。

## 访问方式

- 公开页面：`/`
- 管理员页面：`/admin`

管理员登录后，右上角可以使用以下操作：

- `查看公开页`：打开访客看到的页面。
- `管理` / `完成管理`：显示或隐藏管理操作。
- `提醒邮箱`：设置或更换唯一的管理员收件邮箱。
- `待签到`：查看需要签到和已经逾期的项目。
- `退出`：退出当前管理员会话。

## 搜索规则

### 站内搜索

站内搜索会对以下内容进行不区分大小写的包含匹配：

- 站点名称
- 实际网址
- 公开备注
- 分类名称
- 子分类名称

输入时会在搜索框下方即时显示匹配结果，不需要先按回车。按回车后，站内搜索框会继续保持焦点，方便直接修改关键词再次搜索。

站内搜索不会匹配私密备注。访客只能搜索公开分类和公开站点；管理员登录后可以搜索公开和私密的导航内容。

### 外部搜索

选择 `谷歌`、`百度` 或 `必应` 后，按回车或点击搜索会在新标签页打开对应搜索引擎。

## 签到和邮件提醒

### 网页端提醒

每个站点可以设置签到周期和提醒方式。签到后会记录最近一次签到时间，并根据周期计算下一次签到时间。逾期项目会在网页端的待签到区域继续显示，直到完成签到。

### Resend 邮件提醒

邮件提醒由 Cloudflare Worker 的 Cron Trigger 触发：

- 配置中的 Cron 表达式是 `0 12 * * *`。
- Cloudflare Cron 使用 UTC，该时间对应北京时间每天 `20:00`。
- 当天没有签到逾期项目或订阅到期提醒时，不发送邮件。
- 当天有签到逾期项目或订阅到期提醒时，发送一封汇总邮件。
- 昨天及更早仍未完成的项目，会继续出现在后续邮件中。
- 完成签到后，该项目会从后续提醒中消失。
- 邮件包含签到站点名称/网址，以及订阅名称和到期日期。
- 收件人是管理页面中保存的唯一管理员邮箱。
- 管理员邮箱可以在管理页面右上角的 `提醒邮箱` 中更换。
- 邮件查询包含私密站点，因为邮件只发送到管理员邮箱；请妥善保护该邮箱。

邮件功能需要同时满足以下条件：

1. D1 已应用邮件提醒相关迁移。
2. Cloudflare Worker 已配置 `RESEND_API_KEY`。
3. Cloudflare Worker 已配置 `RESEND_FROM_EMAIL`。
4. Resend 中的发件域名已验证并启用发送。
5. 管理页面已保存管理员邮箱。
6. 当前确实存在签到逾期项目或订阅到期提醒。
7. Worker 的 Cron Trigger 已部署并正常运行。

### 订阅到期提醒（MVP）

订阅提醒和导航站点的签到提醒共用同一个每日 Cron、管理员邮箱和 Resend 配置。当前 MVP 在管理员页面提供基础的新增、编辑、启用/停用和删除功能，相关接口复用现有管理员会话保护，适合订阅数量较少的个人使用。

- `expires_on` 使用北京时间日期格式 `YYYY-MM-DD`。
- `remind_before_days` 为 `7` 表示提前 7 天，`0` 表示到期当天。
- 每个订阅针对同一个到期日期只发送一次；如果错过提醒日，会在之后的下一次检查中补发一次。
- 修改到期日期后，会自动形成新一轮提醒。
- `url` 和 `note` 均为可选字段。

示例 SQL（请在目标 D1 数据库中执行，不要把真实敏感信息写入代码）：

```sql
INSERT INTO subscriptions
  (name, expires_on, remind_before_days, url, note, is_active, created_at, updated_at)
VALUES
  ('示例会员', '2026-12-31', 7, 'https://example.com/account', '到期后手动续费', 1,
   CAST(strftime('%s', 'now') AS INTEGER) * 1000,
   CAST(strftime('%s', 'now') AS INTEGER) * 1000);
```

修改日期或停用订阅：

```sql
UPDATE subscriptions
SET expires_on = '2027-12-31', last_notified_expiry_on = NULL,
    updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE id = 1;

UPDATE subscriptions SET is_active = 0 WHERE id = 1;
```

## Resend 配置

当前项目使用的发件域名可以是单独的子域名，例如：

```text
notify.xizi.cc.cd
```

发件地址示例：

```text
reminders@notify.xizi.cc.cd
```

在 Resend 中验证域名时，将 Resend 提供的 DNS 记录添加到 Cloudflare：

- DKIM：按 Resend 页面提供的 TXT 记录添加。
- SPF：按 Resend 页面提供的 CNAME 记录添加。
- DMARC：可选，建议从 `p=none` 开始观察投递情况。
- Resend 的发送相关 DNS 记录在 Cloudflare 中使用 `DNS Only`，不要开启代理。
- 本项目只需要发送邮件，不需要开启 Resend Receiving。

在 Cloudflare Worker 中配置以下变量：

| 变量 | 类型 | 用途 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Secret | 管理员登录密码 |
| `SESSION_TOKEN_PEPPER` | Secret | 会话令牌加密辅助值 |
| `RESEND_API_KEY` | Secret | Resend API 密钥 |
| `RESEND_FROM_EMAIL` | Secret 或变量 | 已验证域名下的发件地址 |

示例：

```text
RESEND_FROM_EMAIL=reminders@notify.xizi.cc.cd
```

不要把真实的 `RESEND_API_KEY`、管理员密码、会话 pepper 或本地 `.dev.vars` 上传到 GitHub。

参考文档：[Resend Domains](https://resend.com/docs/dashboard/domains/introduction)、[Resend Send Email API](https://resend.com/docs/api-reference/emails/send-email)。

## 数据库

项目使用 Cloudflare D1，数据库名称为 `start`。迁移文件位于 `migrations/`，当前包括：

- `0001_initial.sql`：初始导航数据表。
- `0002_admin_secret_sessions.sql`：管理员会话相关表。
- `0003_subcategories.sql`：子分类。
- `0004_private_notes.sql`：私密备注。
- `0005_reminder_modes.sql`：提醒模式。
- `0006_convert_elapsed_reminders_to_hours.sql`：转换旧的逾时提醒数据。
- `0007_email_reminders.sql`：管理员邮箱和邮件发送记录。
- `0008_subscriptions.sql`：订阅到期提醒。

已经应用到远程数据库的迁移不要修改或删除。后续数据库结构变化应新增更大的编号，例如 `0008_*.sql`。

邮件提醒迁移会创建：

- `reminder_settings`：保存唯一的管理员收件邮箱。
- `reminder_email_deliveries`：记录每天是否已经发送过汇总邮件，避免同一天重复发送。
- `subscriptions`：保存订阅到期日期和提醒状态。

## 本地开发

要求 Node.js `>=20`。

在 Windows PowerShell 中执行：

```powershell
npm.cmd ci
node .\node_modules\wrangler\bin\wrangler.js d1 migrations apply start --local
npm.cmd run dev:worker
```

常用命令：

```powershell
npm.cmd run dev       # 仅启动 Vite 前端开发服务
npm.cmd run dev:worker # 构建后启动 Wrangler Worker 本地服务
npm.cmd run build     # TypeScript 检查并构建前端
npm.cmd test          # 运行测试
```

本地需要测试管理员登录或 Resend 时，可以自行创建 `.dev.vars`，内容只保存在本机，不要提交。例如：

```text
ADMIN_PASSWORD=替换为本地测试密码
SESSION_TOKEN_PEPPER=替换为本地测试用随机字符串
RESEND_API_KEY=替换为测试用 API key
RESEND_FROM_EMAIL=reminders@notify.xizi.cc.cd
```

本仓库当前没有提交 `.dev.vars.example`，因此不要把真实配置误认为模板文件。

## 部署到 Cloudflare

### 首次准备

在项目目录执行：

```powershell
npm.cmd ci
node .\node_modules\wrangler\bin\wrangler.js login
npm.cmd run build
```

确认远程 D1 迁移状态：

```powershell
node .\node_modules\wrangler\bin\wrangler.js d1 migrations list start --remote
node .\node_modules\wrangler\bin\wrangler.js d1 migrations apply start --remote
```

如果输出 `No migrations to apply!`，表示当前迁移已经应用。也可以在 Cloudflare Dashboard 的 D1 数据库 `start` 中打开 Console 检查表结构。

### 配置 Worker Secrets

使用 Cloudflare Dashboard 或 Wrangler 配置以下 Secret。真实值不要写进 README、源码或 Git：

```powershell
node .\node_modules\wrangler\bin\wrangler.js secret put ADMIN_PASSWORD
node .\node_modules\wrangler\bin\wrangler.js secret put SESSION_TOKEN_PEPPER
node .\node_modules\wrangler\bin\wrangler.js secret put RESEND_API_KEY
node .\node_modules\wrangler\bin\wrangler.js secret put RESEND_FROM_EMAIL
```

如果 `RESEND_FROM_EMAIL` 已作为普通变量配置，则不需要重复配置为 Secret，但必须保证 Worker 运行时可以读取到它。

### 部署代码

手动部署：

```powershell
npm.cmd run build
node .\node_modules\wrangler\bin\wrangler.js deploy
```

本项目的 `wrangler.jsonc` 已配置：

- Worker 名称：`start`
- Worker 入口：`src/worker.ts`
- 静态资源目录：`dist`
- D1 绑定：`DB`
- 自定义域名：`abc.xizi.cc.cd`
- Cron：`0 12 * * *`

如果 Cloudflare Workers Builds 已连接 GitHub，应将生产分支设置为 `main`。推送到 `main` 后由 Cloudflare 构建和部署；数据库迁移仍建议单独执行并检查结果。

## 部署后的检查

1. 打开 `/`，确认访客只能看到公开内容。
2. 打开 `/admin`，确认可以登录并看到管理操作。
3. 在右上角打开 `提醒邮箱`，确认邮箱可以保存和更换。
4. 在管理员页面打开 `订阅`，确认可以新增、编辑和停用订阅。
5. 检查 Cloudflare D1 中存在 `reminder_settings`、`reminder_email_deliveries` 和 `subscriptions`。
6. 检查 Cloudflare Worker 的 Triggers 中存在 `0 12 * * *`。
7. 准备一个测试用逾期站点或订阅，等待 Cron 或使用受控的测试方式验证邮件。
8. 在 Resend 的发送日志中确认邮件状态。

没有逾期项目时不会发送测试邮件；保存邮箱本身也不会立即发送邮件。

## 回退和恢复

### 代码回退

本项目不要求新建分支。上传到 GitHub 前，先确认改动内容；上传后可以通过 GitHub 的提交历史或 Cloudflare Workers 的部署版本回到上一版代码。

回退代码不会自动回退 D1 结构。已经应用的迁移不要直接删除或改写；如需恢复数据库数据，应先使用 Cloudflare Dashboard 提供的数据恢复能力或备份，再进行单独处理。

### 上传前建议

```powershell
git status
git diff -- README.md
npm.cmd run build
npm.cmd test
```

确认无误后再提交和推送。当前 README 更新只修改本地文件，不会自动执行 `git commit` 或 `git push`。

## 目录说明

| 路径 | 作用 |
| --- | --- |
| `src/client.ts` | 前端页面、搜索、管理员界面和交互逻辑 |
| `src/styles.css` | 页面样式和响应式布局 |
| `src/worker.ts` | Worker 路由、API 和 Cron 入口 |
| `src/auth.ts` | 管理员认证和会话逻辑 |
| `src/reminders.ts` | 网页签到提醒逻辑 |
| `src/subscription-reminders.ts` | 订阅到期日期计算和 D1 查询 |
| `src/email-reminders.ts` | Resend 邮件提醒逻辑 |
| `src/shared.ts` | 前后端共享类型和常量 |
| `migrations/` | D1 数据库迁移 |
| `tests/` | 自动化测试 |
| `wrangler.jsonc` | Cloudflare Worker、D1、静态资源和 Cron 配置 |
| `package.json` | npm scripts 和依赖 |

## 已知限制

- 邮件提醒依赖 Cloudflare Cron、D1 和 Resend 三部分同时正常工作。
- 邮件使用北京时间日期去重，每个北京时间日期最多发送一封汇总邮件。
- 邮件提醒只在检查时发送，不会因为刚保存管理员邮箱就立即发送。
- 订阅提醒管理界面只覆盖少量记录的基础维护；批量导入等操作仍可通过 D1 Console 或 Wrangler SQL 完成。
- 订阅提醒每个到期日期只发送一次，不包含过期后重复提醒、自动续订或支付记录。
- 站内搜索只匹配站点名称、网址、公开备注、分类和子分类，不匹配私密备注。
- 当前项目没有单独提交自动化 GitHub Actions 工作流；如果未使用 Cloudflare Workers Builds，需要手动运行 Wrangler 部署命令。

# 个人导航

基于 Cloudflare Workers、D1 和 Vite 的个人导航站点。访客页只展示公开分类与公开站点；管理员从 `/admin` 登录后可管理全部导航、私密备注、子分类、排序和签到提醒。

导航内容保存在 D1，日常新增、编辑站点不需要修改或上传数据文件。

## 主要功能

- 明亮的导航卡片页，桌面端自适应卡片、手机端每行两张卡片。
- 公开/私密分类和站点隔离；公开页不会返回私密导航数据。
- 管理员登录后默认仍是导航页，进入“管理”后才出现编辑能力。
- 分类、子分类、站点的创建、编辑、删除和拖动排序。
- 图标可自动获取、使用 Emoji 或保留自定义图标链接。
- 公开备注与私密备注分开显示；私密备注只在管理员页显示。
- 签到提醒支持：按北京时间自然日零点刷新，或按累计小时计算。
- 可在管理模式中设置一个管理员邮箱；每天北京时间 20:00 通过 Resend 汇总提醒全部历史逾期且仍未签到的站点。

## 目录与文件说明

| 路径 | 作用 | 是否上传 GitHub |
| --- | --- | --- |
| `src/client.ts` | 浏览器端页面、卡片、弹窗、管理交互、搜索与 Emoji 选择器。 | 是 |
| `src/styles.css` | 所有桌面和手机端视觉样式。 | 是 |
| `src/worker.ts` | Worker API、D1 读写、公开/私密数据过滤、排序和签到接口。 | 是 |
| `src/auth.ts` | 管理员会话、Cookie、登录限流及密码比较。 | 是 |
| `src/reminders.ts` | 北京时间自然日与累计小时两种签到时间计算。 | 是 |
| `src/email-reminders.ts` | 管理员提醒邮箱、Resend 邮件内容、每日汇总发送和防重复逻辑。 | 是 |
| `src/shared.ts` | 前后端共用的 TypeScript 类型。 | 是 |
| `src/cloudflare.d.ts` | Cloudflare Worker 和 D1 绑定的类型声明。 | 是 |
| `migrations/` | D1 数据库结构和数据转换迁移，按编号顺序执行。 | 是，且不要修改已执行的文件 |
| `tests/` | 认证、安全与签到逻辑的自动测试。 | 是 |
| `scripts/` | 旧导航备份的提取和导入 SQL 生成脚本。 | 是 |
| `.github/workflows/deploy.yml` | 推送到 `main` 后的测试、构建和 Worker 部署流程。 | 是 |
| `index.html` | Vite 的 HTML 入口。 | 是 |
| `package.json` / `package-lock.json` | 项目命令和依赖版本锁定。 | 是 |
| `tsconfig.json` | TypeScript 编译检查配置。 | 是 |
| `vite.config.ts` | Vite 构建配置。 | 是 |
| `wrangler.jsonc` | Worker 名称、D1 绑定、静态资源和域名路由配置。 | 是 |
| `.dev.vars.example` | 本地开发所需变量的模板，不包含真实值。 | 是 |
| `.gitignore` | 指定不上传的构建产物、缓存、私密资料和本地变量。 | 是 |
| `README.md` | 本文档。 | 是 |
| `legacy/`、`seed/` | 旧导航的恢复资料和导入文件，可能包含私密导航。 | 不上传 |
| `start.txt` | 本地个人说明文件；应保持不上传，建议移出项目目录。 | 不上传 |
| `node_modules/` | 本地安装的依赖。 | 不上传 |
| `dist/` | 每次构建自动生成的网站静态文件。 | 不上传 |
| `.wrangler/`、`.npm-cache/`、`coverage/` | 本地 Worker 数据、安装缓存和测试报告。 | 不上传 |

## 日常使用

- 访问 `/`：仅查看公开导航。
- 访问 `/admin`：输入管理员密码；默认可浏览全部站点，点击“管理”才显示编辑按钮。
- 新增或编辑站点：选择公开性、子分类、图标、公开/私密备注和签到间隔。
- 签到间隔选“天”时，按北京时间的自然日计算，下一次提醒在零点刷新；选“小时”时，从完成签到开始累计。
- 进入管理模式后可设置或更换唯一的管理员收件邮箱。每天 20:00 仅在仍有待签到项目时发送邮件；昨天及更早的逾期项目会持续提醒，直到完成签到。
- 改动导航内容只在 `/admin` 中完成，保存在 D1，不需要重新部署网站。

## 本地开发

需要 Node.js 20 或更高版本。

```powershell
npm ci
Copy-Item .dev.vars.example .dev.vars
node .\node_modules\wrangler\bin\wrangler.js d1 migrations apply start --local
npm.cmd run dev:worker
```

`.dev.vars` 只能填写本地测试值，绝不能上传。打开终端输出的本地地址后，可预览首页和 `/admin`。

常用命令：

```powershell
npm.cmd test
npm.cmd run build
```

不要手动修改 `dist/`，它会在每次构建时重新生成。

## D1 迁移

迁移文件按编号执行。已经应用到远程 D1 的迁移不能修改、合并或重新编号；需要变更时新建下一个迁移文件。

查看远程尚未执行的迁移：

```powershell
node .\node_modules\wrangler\bin\wrangler.js d1 migrations list start --remote
```

执行所有尚未应用的迁移：

```powershell
node .\node_modules\wrangler\bin\wrangler.js d1 migrations apply start --remote
```

当前版本中，若远程已经执行过 `0005_reminder_modes.sql`，则应在部署支持“小时”签到的代码前执行 `0006_convert_elapsed_reminders_to_hours.sql`。启用邮件提醒前还需要执行 `0007_email_reminders.sql`。Wrangler 会提示确认，并在执行前创建备份。

## 部署

首次部署前，在 Cloudflare Worker 的 **Settings → Variables and Secrets** 设置以下 Worker Secret：

- `ADMIN_PASSWORD`：管理员登录密码。
- `SESSION_TOKEN_PEPPER`：用于会话和登录限流的独立随机值。
- `RESEND_API_KEY`：Resend 创建的 API Key。
- `RESEND_FROM_EMAIL`：已在 Resend 验证域名下的发件地址，例如 `reminders@example.com`。

不要把这些值写入 `.dev.vars.example`、源代码、README 或 GitHub。部署配置包含 `0 12 * * *` 的 Cloudflare Cron Trigger，对应每天北京时间 20:00。

本地手动部署：

```powershell
npm.cmd run build
node .\node_modules\wrangler\bin\wrangler.js deploy
```

项目也包含 GitHub Actions：推送到 `main` 后会执行测试、构建和部署。GitHub 仓库需要配置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID` 两个 Actions Secret。数据库迁移不会由该工作流自动执行，仍需先手动运行上面的 D1 迁移命令。

## 上传与清理

上传 GitHub 时，保留“是否上传 GitHub”为“是”的文件即可。`.gitignore` 会自动排除构建产物和恢复资料，但上传前仍建议检查 GitHub 的待上传文件列表。

可以安全删除并按需重新生成：

```text
node_modules/
dist/
.wrangler/
.npm-cache/
coverage/
```

`.dev.vars` 可以在不再本地开发时删除，但下次开发需要重新复制模板。`legacy/` 与 `seed/` 只应在确认远程 D1 已完整导入、已经导出 D1 备份且不再需要恢复旧导航后再删除。不要删除 `src/`、`migrations/`、`tests/`、`scripts/`、`.github/`、各配置文件、锁定文件或 README。

项目目录内任何含有明文凭据的个人说明文件都不应上传；请移出项目目录或删除，并在曾经上传过的情况下立即更换对应凭据。

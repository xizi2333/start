# Personal Navigation

[简体中文](README.md) | English

Personal Navigation is a bookmarks and utilities site deployed on Cloudflare Workers. Visitors can browse public bookmarks, search for sites, and submit feedback. The administrator can organize bookmarks, manage reminders, and share files. The app uses TypeScript and Vite, with structured data in Cloudflare D1 and images and transferred files in private R2 buckets.

## Features and routes

| Feature | Route | Purpose |
| --- | --- | --- |
| Public navigation | `/` | Browse sites by category and subcategory; search locally or with Google, Baidu, and Bing. Local search supports full pinyin and initials. |
| Navigation management | `/admin` | Organize categories and sites with drag-and-drop sorting, batch actions, public tags, private notes, and visibility settings. |
| Visitor feedback | Homepage feedback form | Visitors can submit feedback or suggest sites for the administrator to review. |
| Reminders | Reminder center on the admin page | Manage site check-ins, subscription renewals, VPS stock and price alerts, and recipient email addresses. |
| Text disk | `/admin/textdisk/` | Create, edit, and organize text files and generate read-only share links. |
| Image library | `/admin/images/` | Upload and organize images, create revocable public links, and select site icons. |
| File transfer | `/admin/files/` | Upload, archive, and download files, with resumable uploads and expiring share links. |
| AI assistant | Bottom-right corner of the admin page | Ask general questions, get help using the site, and receive public bookmark recommendations. |

Admin features share a password and session. Public navigation and search show only public, grouped sites within public categories.

## Usage

### Reminders

Set up to five reminder email addresses and choose which site check-in, subscription renewal, VPS restock, and VPS price increase reminders each address receives. Existing addresses start with all types enabled. After configuring Resend and saving an address, use its test email button to check delivery.

- **Site check-ins** can recur by Beijing calendar day or elapsed hours. Due items appear in the reminder center; marking one complete schedules its next reminder.
- **Subscription reminders** can be configured a number of days ahead; `0` starts reminders on the due date. Due check-ins and subscriptions are combined into one email at 20:00 Beijing time each day when there are items to report.
- **VPS monitoring** uses [StockPing](https://meowvps.com/tools/stock/) for stock events and prices. Search and follow plans by provider, plan name, and billing cycle; results are sorted by the listed price per period in the original currency. Stock alerts are enabled by default for followed plans; price increase alerts can be enabled separately. Stock is checked every minute, while price checks are queued every 15 minutes and compare prices with the same currency and billing cycle.

### Files and sharing

| Tool | Limits and access |
| --- | --- |
| Text disk | Up to 2,000,000 characters per file. Anyone with a share link can read the corresponding text. |
| Image library | Up to 10 MiB per image and 20 images per batch. Images and site icons share a 512 MiB quota. Normal uploads retain the original; generated icons are resized and converted to WebP. Images are private by default and can be shared individually. |
| File transfer | Up to 5 GiB per file, with an 8 GiB transfer quota by default. Temporary files are retained for 7 days; files can also be kept long term. Share links expire after 24 hours by default, with 1-hour and 7-day options. Pack folders as ZIP files before uploading. |

The Worker checks access to image and file share links. Automatically hosted site icons are public according to the visibility of sites that reference them.

### Import and backup

Use **Import and Backup** on the admin page to import browser-exported HTML bookmarks, export bookmarks, and download or restore navigation JSON. Imports can be previewed and imported sites are private by default. Restore supports merge and replace modes; download a current navigation backup before replacing data.

Navigation JSON includes categories, sites, and their administrative attributes, so treat it as private data. A complete backup also requires the D1 data and corresponding R2 objects.

### AI assistant

The assistant uses Cloudflare Workers AI. Each conversation request sends the current question, recent conversation, site instructions, and matching public bookmark summaries to the Worker. Set `AI_ASSISTANT_ENABLED` to `1` to enable the assistant or `0` to disable it. See [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/).

## Deploy to Cloudflare

### 1. Prepare resources

Install dependencies and log in to Wrangler. Node.js 22.13 or a newer LTS release is recommended. In Windows PowerShell, `npm.cmd` and `npx.cmd` can be used for the same commands.

```bash
npm ci
npx wrangler login
```

For a first deployment, create the D1 database and private R2 buckets, or reuse existing resources:

```bash
npx wrangler d1 create start
npx wrangler r2 bucket create images
npx wrangler r2 bucket create transfers --storage-class Standard
```

Edit [`wrangler.jsonc`](wrangler.jsonc) to match the database ID, bucket names, and custom domain in your Cloudflare account.

| Binding | Resource |
| --- | --- |
| `DB` | D1 database `start` |
| `IMAGES_BUCKET` | Private R2 bucket `images` |
| `TRANSFERS_BUCKET` | Private R2 bucket `transfers` |
| `ASSETS` | Frontend build directory `dist/` |
| `AI`, `ASSISTANT_RATE_LIMITER` | Workers AI and assistant rate limiter |

Keep the R2 buckets private. Share routes should respect the Worker's cache headers so that revocation takes effect promptly.

### 2. Configure runtime variables

| Variable | Requirement | Purpose |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Required secret | Administrator password |
| `SESSION_TOKEN_PEPPER` | Required secret | Random value used to hash sessions and login rate-limit records |
| `RESEND_API_KEY` | Required secret when email reminders are enabled | Resend API key |
| `RESEND_FROM_EMAIL` | Required when email reminders are enabled | Sender address on a verified domain |
| `AI_ASSISTANT_ENABLED` | Optional | Set to `1` to enable or `0` to disable the assistant |
| `TRANSFER_STORAGE_LIMIT_GIB` | Optional | Transfer quota in GiB; positive integer, default `8` |

Configure variables and secrets in the Cloudflare dashboard, or use `npx wrangler secret put <VARIABLE_NAME>` for secrets. For email reminders, verify the sending domain with Resend and save the recipient addresses in the reminder center after deployment. See [Cloudflare Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) and [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction).

### 3. Apply production database migrations

Review and apply pending migrations in [`migrations/`](migrations/) before deploying:

```bash
npx wrangler d1 migrations list start --remote
npx wrangler d1 migrations apply start --remote
```

`apply` runs all pending migrations, so check the list and target database first. See [Cloudflare D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/).

### 4. Deploy and verify

For **Cloudflare Workers Builds**, configure the production branch with `npm run build` as the build command and `npx wrangler deploy` as the deploy command. Apply production D1 migrations before pushing the production branch. See [Cloudflare Git deployments](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/).

For manual deployment:

```bash
npm run build
npx wrangler deploy
```

After deployment, check homepage visibility, admin login, file management, and share links. If email is enabled, verify the recipient and sender configuration, Worker Cron invocations, and Resend logs. Cron schedules use UTC: `0 12 * * *` is 20:00 Beijing time, and `* * * * *` runs the VPS monitor every minute.

## Local development

Create a local `.dev.vars` in the project root with `ADMIN_PASSWORD` and `SESSION_TOKEN_PEPPER`. Add the Resend variables when testing email. Keep `.dev.vars` and real credentials local and check Git status before committing.

```bash
npm ci
npx wrangler d1 migrations apply start --local
npm run dev:worker
```

Open the local address printed by Wrangler, normally port `8787`. For frontend hot reloading, run `npm run dev` in another terminal while keeping the local Worker running to serve the API. Local development uses local D1; production migrations use `--remote`.

| Command | Purpose |
| --- | --- |
| `npm run dev:worker` | Build the frontend and start the local Worker |
| `npm run dev` | Start the Vite development server |
| `npm test` | Run automated tests |
| `npm run build` | Run TypeScript checks and build the frontend |

## Project structure

| Path | Purpose |
| --- | --- |
| [`src/worker.ts`](src/worker.ts) | Worker entry point, request routing, and scheduled tasks |
| [`src/`](src/) | Navigation UI, admin tools, and business modules |
| [`public/`](public/) | Static assets and the text disk page |
| [`migrations/`](migrations/) | D1 database migrations |
| [`tests/`](tests/) | Automated tests |
| [`wrangler.jsonc`](wrangler.jsonc) | Cloudflare bindings, domain, and Cron configuration |

## License

This project is licensed under the [MIT License](LICENSE).

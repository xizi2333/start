# R2 图床调研与实现取舍

调研日期：2026-09-20。星数为当天 GitHub REST API 结果，不是质量评分。结合 README、源码和测试筛选；未部署这些第三方项目，也不把抽查等同于全面安全审计。本实现独立编写，不复制第三方项目代码。

| 项目 | Stars | 源码观察及取舍 |
| --- | ---: | --- |
| [MarSeventh/CloudFlare-ImgBed](https://github.com/MarSeventh/CloudFlare-ImgBed) | 6519 | MIT；成熟的多渠道文件托管、目录、批量操作和链接复制。抽查 `functions/upload/index.js` 的 R2 路径先写对象、后写索引。借鉴上传队列和管理体验，不引入 Telegram/S3/WebDAV 等多渠道系统及其配置复杂度。 |
| [roimdev/roim-picx](https://github.com/roimdev/roim-picx) | 301 | Apache-2.0；Workers/Pages、R2、D1、KV，具备目录和数据库分页。`functions/rest/routes/upload.ts` 用 `waitUntil` 异步落 D1；本项目改为元数据与对象均写好后才报告成功。`routes/images.ts` 长期 immutable 缓存不适合可撤销私密分享。 |
| [htlin222/img-hosting](https://github.com/htlin222/img-hosting) | 12 | MIT；虽星少，`src/images.ts` 包含内容嗅探、SHA-256 去重、D1 失败时清理 R2，并有 hardening/upload/delete 测试。优先借鉴这些边界设计；其公开图片路径及删除后缓存自然过期策略不照搬。复用本站 Session，不新增 Access、Bearer API Key。 |
| [tsaitang404/poto](https://github.com/tsaitang404/poto) | 0 | Workers/R2/D1；`src/lib/upload.ts` 区分格式大小、SVG 风险检查，且有上传管理测试。未见明确许可证，因此仅比较设计。不引入 AI OCR、标签分析和强制格式转换；同源图床首版不接收 SVG/HTML，避免依赖正则清洗主动内容。 |
| [ppixiu/CF-ImgBed](https://github.com/ppixiu/CF-ImgBed) | 20 | 原 twiify/CF-ImgBed 跳转到此仓库；Astro/R2/KV。`src/pages/api/upload.ts` 支持目录和多种输入渠道，以 MIME 判断格式。借鉴目录体验，改用内容校验；不开放任意 URL 服务端抓取，也不引入 KV。未见明确许可证，不复制实现。 |

## 本项目的方案

- R2 私有桶 `IMAGES_BUCKET` 存文件；现有 D1 新表存名称、分组、类型、字节数、内容摘要、存储状态和分享令牌。
- `/admin/images/` 独立管理页，和文本云盘一样复用管理员 Session；导航首页只增加入口，不加载图床 UI。
- 默认私密。管理员选择开启外链后才生成不可猜测的分享 URL；关闭外链后重新开启使用新令牌。图片读取每次检查当前权限，不用长期公开缓存。
- 上传限制为单图 10 MiB、每批最多 20 张，逐张上传；服务端实际计数请求体，检查 PNG/JPEG/GIF/WebP/ICO 内容特征，不信任扩展名和声明 MIME。不接收 SVG/HTML，不抓取任意远程 URL。
- 上传记录先处于未完成状态，R2/D1 完成都成功后才可读；失败清理；删除先关闭访问再删除对象，失败保留可重试记录。R2 与 D1 没有跨服务事务，不宣称绝对原子性。
- 只对已有私密图片去重，避免重复上传意外复用已公开外链。改名或调整分组仅改 D1 元数据，不复制 R2 对象。
- 图标选择沿用图床权限。公开导航需要已开启外链的图片；不会因为设置站点图标自动公开个人图片。
- 搜索、分页、懒加载预览；不引入 UI 框架、自动 AI、额外存储服务或生产依赖。

## 官方依据

- [R2 Workers API：绑定、get/put/delete 与一致性](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)
- [R2 私有和公开桶](https://developers.cloudflare.com/r2/buckets/public-buckets/)
- [创建 R2 桶](https://developers.cloudflare.com/r2/buckets/create-buckets/)

生产桶创建、D1 新表迁移和部署由用户执行；本地验证不得使用真实图片或修改远程数据库。

# 云枢 IDP

基于 Bun、Next.js App Router、Elysia、PostgreSQL 和 Drizzle ORM 的企业统一登录服务。

## 本地启动

需要 Bun 1.4+、Docker Compose。

```powershell
Copy-Item .env.example .env
docker compose up -d postgres
bun install
bun run db:generate
bun run db:migrate
bun run keys:local
bun run keys:local:rate-limit
bun run --cwd apps/api seed:local-test-user
bun run --cwd apps/api seed:local-demo-apps
bun run dev
```

PostgreSQL 通过宿主机 `localhost:5433` 提供服务，避免与本机已有的 5432 端口服务冲突。Web 前端运行在 `http://localhost:3000`，Elysia API 运行在 `http://localhost:4000`。浏览器经 Next.js rewrite 转发 `/api`、`/oidc` 和 `/.well-known` 至 API。

`keys:local` 会在被 Git 忽略的 `.local-secrets/` 目录生成独立的开发签名密钥和导入加密密钥。不要将这些密钥用于其他环境。`/health/live` 和 `/health/ready` 分别检查进程存活及数据库、签名密钥、导入加密密钥和限流 HMAC 密钥就绪状态。

`seed:local-test-user` 仅允许在 `APP_ENV=local` 时运行，创建 `test.admin` 管理员账号，生成随机临时密码并仅在首次创建时输出一次；账号要求首次登录后改密。请妥善保存首次输出的临时密码。

`seed:local-demo-apps` 会创建/更新三款本地公开 OIDC 客户端演示应用（财务、项目协作、知识库）。门户打开应用后会使用 Authorization Code + PKCE 登录；演示 RP 在浏览器中校验 `state`、`nonce`、RS256 ID Token 签名、Issuer/Audience/有效期，并调用 UserInfo。此脚本仅允许本地环境；应用展示的业务模块和数据均为模拟内容。

## 已实现功能

- 账号密码登录、大小写不敏感的账号匹配、登录失败限流和登录审计。
- 服务端会话、登出、会话过期、CSRF 与 Origin 校验。
- 首次登录强制修改密码；密码使用 Argon2id 哈希。
- 登录页和首次改密页面已连接认证 API。
- 管理员用户列表、搜索/筛选/分页、创建、编辑、启停和重置密码；停用/重置会撤销现有会话与未使用授权码，并保护最后一个有效管理员。
- UTF-8 CSV 用户预校验与导入、独立错误/临时凭证报告、AES-256-GCM 加密暂存和 10 分钟单次下载凭证。
- OIDC 客户端管理、内置图标白名单、仅一次展示客户端密钥、密钥轮换、启停及员工应用门户。
- OIDC Discovery、JWKS、Authorization Code + PKCE S256、RS256 ID/Access Token、UserInfo 和登出；不签发 Refresh Token。
- 管理员审计查询、详情和 CSV 导出；时间范围最多 90 天，单次导出最多 10,000 条。

运行 API 集成测试：

```powershell
bun run --cwd apps/api test
```

## 工作区

- `apps/web`：Next.js 页面和 shadcn/ui 基础配置。
- `apps/api`：Elysia HTTP API、认证流程、配置和健康检查。
- `packages/database`：Drizzle schema、PostgreSQL 客户端和版本化迁移。

账号认证、用户管理、CSV 导入、OIDC Provider/客户端管理、应用门户和审计记录已实现首期功能。部署前请按环境配置独立的数据库、OIDC 签名密钥、导入加密密钥和限流 HMAC 密钥；本地密钥仅用于开发。

# 云枢 IDP — Web 前端

基于 Next.js App Router 的企业统一登录前端。后端（API / OIDC Provider / 数据库）已拆分为独立 server 项目，本仓库只保留前端。

## 本地启动

需要 Node.js 20+ 和 npm。

```powershell
Copy-Item .env.example .env
npm install
npm run dev
```

前端运行在 `http://localhost:3000`。浏览器经 Next.js rewrite 将 `/api`、`/oidc` 和 `/.well-known` 转发至独立 server；通过 `.env` 中的 `WEB_API_ORIGIN` 指定 server 地址（默认 `http://localhost:4000`）。

## 目录结构

- `src/app`：Next.js App Router 页面（登录、改密、管理后台、应用门户等）。
- `src/components`：页面组件与 shadcn/ui 基础组件。
- `src/lib`：客户端工具函数。

## 已实现页面

- 登录页、首次登录强制改密页面。
- 管理员用户列表、搜索/筛选/分页、创建、编辑、启停和重置密码。
- UTF-8 CSV 用户预校验与导入界面。
- OIDC 客户端管理界面。
- 员工应用门户。
- 管理员审计查询、详情和 CSV 导出界面。

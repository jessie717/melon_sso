/**
 * 认证 API 客户端 —— 已按 melon_sso_server 现有契约为准适配。
 *
 * 服务端现状（melon_sso_server）：
 * - 路径无 /api 前缀，由 next.config.ts 的 rewrite 统一剥掉，前端一律调 /api/auth/*
 * - 响应为裸对象 { user } / { message }，没有 { data } / { error } 信封
 * - 无 CSRF 机制，写请求不校验 Token
 * - 用户字段为 { id, username, email }，没有角色与强制改密概念
 */

export type AuthUser = {
  id: string
  account: string
  name: string
  isAdmin: boolean
}

/** 服务端 /auth/me 返回的原始用户结构 */
type ServerUser = {
  id: string
  username: string
  email: string | null
}

type ApiError = {
  error?: {
    code?: string
    message?: string
    fieldErrors?: Record<string, string>
  }
}

/**
 * 获取当前登录用户；未登录或请求失败返回 null。
 *
 * 字段映射（服务端 → 前端 AuthUser）：
 * - username → account / name（服务端暂无独立显示名，用账号名兜底）
 * - isAdmin 恒 false、mustChangePassword 恒 false ——
 *   服务端尚无角色与强制改密字段，admin 页面因此暂不可用，待对应 API 落地后再对齐
 */
export async function fetchCurrentUser(): Promise<{
  user: AuthUser
  mustChangePassword: boolean
} | null> {
  const response = await fetch('/api/auth/me', {
    cache: 'no-store',
    credentials: 'same-origin'
  })
  if (!response.ok) return null

  const payload = (await response.json().catch(() => null)) as { user?: ServerUser } | null
  if (!payload?.user) return null

  return {
    user: {
      id: payload.user.id,
      account: payload.user.username,
      name: payload.user.username,
      isAdmin: false
    },
    mustChangePassword: false
  }
}

/**
 * 占位实现：melon_sso_server 当前没有 CSRF 机制，写请求不校验 Token。
 *
 * admin / 设置密码等尚未对接后端的页面仍在调用本函数，先返回空串保持编译与运行不中断；
 * 这些页面真正对接时应连同 CSRF 流程一起移除。
 * 登录 / 注册 / auth-gate 已完成迁移，不再使用本函数。
 */
export async function fetchCsrfToken(): Promise<string> {
  return ''
}

/**
 * 解析错误响应。兼容两种形状：
 * - 服务端现状：{ message }
 * - 需求文档契约（admin 等未来接口）：{ error: { code, message, fieldErrors } }
 */
export async function readApiError(response: Response) {
  const payload = (await response.json().catch(() => null)) as
    (ApiError & { message?: string }) | null
  return {
    code: payload?.error?.code,
    message: payload?.message ?? payload?.error?.message ?? '服务暂不可用，请稍后重试。',
    fieldErrors: payload?.error?.fieldErrors ?? {}
  }
}

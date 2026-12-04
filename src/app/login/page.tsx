'use client'

import { Eye, EyeOff } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FormEvent, useEffect, useState } from 'react'

import { fetchCurrentUser, readApiError } from '@/lib/auth-client'

/**
 * 读取并校验 returnTo —— 只允许跳回 SSO 服务端（NEXT_PUBLIC_SSO_ORIGIN）。
 * 白名单按 origin 精确比较：既挡住外部钓鱼地址（/login?returnTo=https://evil.com），
 * 也挡住前缀伪装（http://localhost:3060.evil.com）。
 * 不合法或缺失一律返回 null，调用方回落到默认去向。
 */
function readSafeReturnTo(): string | null {
  const returnTo = new URLSearchParams(window.location.search).get('returnTo')
  if (!returnTo) return null
  try {
    const target = new URL(returnTo)
    const allowed = new URL(process.env.NEXT_PUBLIC_SSO_ORIGIN ?? 'http://localhost:3060')
    return target.origin === allowed.origin ? returnTo : null
  } catch {
    return null
  }
}

export default function LoginPage() {
  const router = useRouter()
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [logoutFailed, setLogoutFailed] = useState(false)
  const [retryingLogout, setRetryingLogout] = useState(false)
  const [logoutMessage, setLogoutMessage] = useState('')
  const [registered, setRegistered] = useState(false)

  function authenticatedDestination(mustChangePassword: boolean) {
    const continueOidc = new URLSearchParams(window.location.search).get('continue') === 'oidc'
    if (mustChangePassword) {
      return continueOidc ? '/account/set-password?continue=oidc' : '/account/set-password'
    }
    return continueOidc ? '/oidc/authorize?resume=1' : '/apps'
  }

  useEffect(() => {
    let active = true
    async function initializeLogin() {
      const failedLogout = new URLSearchParams(window.location.search).get('logout') === 'failed'
      if (failedLogout && active) {
        setLogoutFailed(true)
        setLogoutMessage('未能确认服务端已结束会话。请重试退出，或重新登录。')
      }
      if (new URLSearchParams(window.location.search).get('registered') === '1' && active) {
        setRegistered(true)
      }
      try {
        const currentUser = await fetchCurrentUser()
        if (currentUser && !failedLogout) {
          if (active) {
            // 已登录 + 带 returnTo（授权流程回跳）→ 直接整页跳转，不再落 /apps
            // returnTo 是跨端口绝对地址，router.replace 认不了，必须用 location.href
            const returnTo = readSafeReturnTo()
            if (returnTo) {
              window.location.href = returnTo
              return
            }
            router.replace(authenticatedDestination(currentUser.mustChangePassword))
          }
          return
        }
      } catch (error: unknown) {
        if (active) {
          setErrorMessage(error instanceof Error ? error.message : '无法连接认证服务，请稍后重试。')
        }
      }
    }
    void initializeLogin()

    return () => {
      active = false
    }
  }, [router])

  async function retryLogout() {
    if (retryingLogout) return
    setRetryingLogout(true)
    setLogoutMessage('')
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin'
      })
      if (!response.ok) {
        const apiError = await readApiError(response)
        setLogoutMessage(`${apiError.message} 服务端会话可能仍有效，请稍后重试。`)
        return
      }
      setLogoutFailed(false)
      setLogoutMessage('已成功退出登录。')
      router.replace('/login')
      router.refresh()
    } catch {
      setLogoutMessage('无法连接认证服务，服务端会话可能仍有效，请稍后重试。')
    } finally {
      setRetryingLogout(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) {
      return
    }

    setSubmitting(true)
    setErrorMessage('')
    try {
      // 服务端契约：POST /auth/login，body { username, password }，Set-Cookie 下发会话
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ username: account.trim(), password })
      })

      if (!response.ok) {
        const apiError = await readApiError(response)
        setPassword('')
        setErrorMessage(apiError.message)
        return
      }

      // 有合法 returnTo（授权流程回跳）→ 整页跳转回去，实现"登录完无感继续"
      const returnTo = readSafeReturnTo()
      if (returnTo) {
        window.location.href = returnTo
        return
      }
      // 服务端暂无 mustChangePassword，固定按正常登录处理
      router.replace(authenticatedDestination(false))
      router.refresh()
    } catch {
      setPassword('')
      setErrorMessage('无法连接认证服务，请检查网络后重试。')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="grid min-h-screen bg-white lg:grid-cols-[minmax(0,1.1fr)_minmax(420px,0.9fr)]">
      <section className="hidden flex-col justify-between bg-linear-to-br from-slate-950 via-blue-950 to-blue-700 p-12 text-white lg:flex">
        <div className="text-lg font-semibold">SSO 登录平台</div>
        <div className="max-w-xl">
          <h1 className="text-4xl leading-tight font-semibold">一次登录，通行企业全部业务系统</h1>
          <p className="mt-5 max-w-lg leading-7 text-blue-100">
            使用企业统一身份账号安全访问已启用的业务应用。
          </p>
        </div>
        <p className="text-sm text-blue-100">企业统一身份认证中心</p>
      </section>
      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md">
          <p className="text-primary text-sm font-semibold lg:hidden">SSO 登录平台</p>
          <h2 className="mt-4 text-2xl font-semibold">登录中心</h2>
          <p className="text-muted mt-2 text-sm">使用管理员分配给您的账号和密码登录。</p>
          {registered && (
            <div
              aria-live="polite"
              className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
              role="status"
            >
              注册成功，请使用新账号登录。
            </div>
          )}
          {logoutFailed && (
            <div className="mt-5 space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
              <p aria-live="polite" role="status">
                {logoutMessage}
              </p>
              <button
                className="rounded-lg border border-amber-400 px-3 py-2 font-medium disabled:opacity-50"
                disabled={retryingLogout}
                onClick={() => void retryLogout()}
                type="button"
              >
                {retryingLogout ? '正在重试…' : '重试退出登录'}
              </button>
            </div>
          )}
          <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
            <label className="block text-sm font-medium">
              账号
              <input
                autoComplete="username"
                className="border-border focus:border-primary mt-2 h-11 w-full rounded-lg border px-3 outline-none focus:ring-2 focus:ring-blue-100"
                name="account"
                placeholder="请输入账号"
                required
                maxLength={50}
                value={account}
                onChange={(event) => setAccount(event.target.value)}
              />
            </label>
            <label className="block text-sm font-medium">
              密码
              <span className="relative mt-2 block">
                <input
                  autoComplete="current-password"
                  className="border-border focus:border-primary h-11 w-full rounded-lg border px-3 pr-12 outline-none focus:ring-2 focus:ring-blue-100"
                  name="password"
                  placeholder="请输入登录密码"
                  required
                  type={passwordVisible ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  aria-label={passwordVisible ? '隐藏密码' : '显示密码'}
                  className="text-muted hover:text-foreground absolute inset-y-0 right-0 flex w-11 items-center justify-center"
                  onClick={() => setPasswordVisible((visible) => !visible)}
                  type="button"
                >
                  {passwordVisible ? (
                    <EyeOff aria-hidden="true" size={18} />
                  ) : (
                    <Eye aria-hidden="true" size={18} />
                  )}
                </button>
              </span>
            </label>
            {errorMessage && (
              <p
                aria-live="polite"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                role="alert"
              >
                {errorMessage}
              </p>
            )}
            <button
              className="bg-primary h-11 w-full rounded-lg font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
              type="submit"
              disabled={submitting}
            >
              {submitting ? '正在登录…' : '登录'}
            </button>
          </form>
          <p className="text-muted mt-5 text-center text-sm">忘记密码？请联系系统管理员。</p>
          <p className="text-muted mt-2 text-center text-sm">
            还没有账号？
            <Link className="text-primary ml-1 font-medium hover:underline" href="/register">
              注册账号
            </Link>
          </p>
        </div>
      </section>
    </main>
  )
}

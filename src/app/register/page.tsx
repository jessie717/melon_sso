'use client'

import { Eye, EyeOff } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FormEvent, useEffect, useState } from 'react'

import { fetchCsrfToken, fetchCurrentUser, readApiError } from '@/lib/auth-client'

export default function RegisterPage() {
  const router = useRouter()
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [confirmVisible, setConfirmVisible] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    let active = true
    async function redirectIfAuthenticated() {
      try {
        const response = await fetchCurrentUser()
        if (active && response.ok) {
          router.replace('/apps')
        }
      } catch {
        // 未登录时保持在注册页
      }
    }
    void redirectIfAuthenticated()
    return () => {
      active = false
    }
  }, [router])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) {
      return
    }
    if (password !== confirmPassword) {
      setFieldErrors({ confirmPassword: '两次输入的密码不一致。' })
      return
    }

    setSubmitting(true)
    setErrorMessage('')
    setFieldErrors({})
    try {
      const csrfToken = await fetchCsrfToken()
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({ account: account.trim(), password })
      })
      if (!response.ok) {
        const apiError = await readApiError(response)
        setFieldErrors(apiError.fieldErrors)
        setErrorMessage(apiError.message)
        return
      }

      router.replace('/login?registered=1')
    } catch {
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
            注册后即可使用统一身份账号访问已启用的业务应用。
          </p>
        </div>
        <p className="text-sm text-blue-100">企业统一身份认证中心</p>
      </section>
      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md">
          <p className="text-primary text-sm font-semibold lg:hidden">SSO 登录平台</p>
          <h2 className="mt-4 text-2xl font-semibold">注册账号</h2>
          <p className="text-muted mt-2 text-sm">创建您的统一身份账号，注册后即可登录。</p>
          <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
            <label className="block text-sm font-medium">
              账号
              <input
                autoComplete="username"
                className="border-border focus:border-primary mt-2 h-11 w-full rounded-lg border px-3 outline-none focus:ring-2 focus:ring-blue-100"
                maxLength={64}
                minLength={3}
                name="account"
                placeholder="3–64 位字母、数字、点、下划线或连字符"
                required
                value={account}
                onChange={(event) => setAccount(event.target.value)}
                aria-invalid={!!fieldErrors.account}
              />
              {fieldErrors.account && (
                <span className="mt-1 block text-xs font-normal text-red-700">
                  {fieldErrors.account}
                </span>
              )}
            </label>
            <label className="block text-sm font-medium">
              密码
              <span className="relative mt-2 block">
                <input
                  autoComplete="new-password"
                  className="border-border focus:border-primary h-11 w-full rounded-lg border px-3 pr-12 outline-none focus:ring-2 focus:ring-blue-100"
                  maxLength={128}
                  minLength={15}
                  name="password"
                  placeholder="请输入登录密码"
                  required
                  type={passwordVisible ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  aria-invalid={!!fieldErrors.password}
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
              <span className="text-muted mt-1 block text-xs font-normal">
                15–128 个字符；不要求字符类别组合，请避免常见或已泄露密码。
              </span>
              {fieldErrors.password && (
                <span className="mt-1 block text-xs font-normal text-red-700">
                  {fieldErrors.password}
                </span>
              )}
            </label>
            <label className="block text-sm font-medium">
              确认密码
              <span className="relative mt-2 block">
                <input
                  autoComplete="new-password"
                  className="border-border focus:border-primary h-11 w-full rounded-lg border px-3 pr-12 outline-none focus:ring-2 focus:ring-blue-100"
                  maxLength={128}
                  name="confirmPassword"
                  placeholder="请再次输入密码"
                  required
                  type={confirmVisible ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  aria-invalid={!!fieldErrors.confirmPassword}
                />
                <button
                  aria-label={confirmVisible ? '隐藏密码' : '显示密码'}
                  className="text-muted hover:text-foreground absolute inset-y-0 right-0 flex w-11 items-center justify-center"
                  onClick={() => setConfirmVisible((visible) => !visible)}
                  type="button"
                >
                  {confirmVisible ? (
                    <EyeOff aria-hidden="true" size={18} />
                  ) : (
                    <Eye aria-hidden="true" size={18} />
                  )}
                </button>
              </span>
              {fieldErrors.confirmPassword && (
                <span className="mt-1 block text-xs font-normal text-red-700">
                  {fieldErrors.confirmPassword}
                </span>
              )}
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
              disabled={submitting}
              type="submit"
            >
              {submitting ? '正在注册…' : '注册'}
            </button>
          </form>
          <p className="text-muted mt-5 text-center text-sm">
            已有账号？
            <Link className="text-primary ml-1 font-medium hover:underline" href="/login">
              返回登录
            </Link>
          </p>
        </div>
      </section>
    </main>
  )
}

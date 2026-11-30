'use client'

import { FormEvent, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

import { useConfirmation } from '@/components/confirm-dialog'
import { PageShell } from '@/components/page-shell'
import { fetchCsrfToken, readApiError } from '@/lib/auth-client'

export default function NewUserPage() {
  const router = useRouter()
  const { confirm, dialog } = useConfirmation()
  const [account, setAccount] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [temporaryPassword, setTemporaryPassword] = useState('')
  const [copyMessage, setCopyMessage] = useState('')

  useEffect(() => {
    const changed = Boolean(account || name || email || isAdmin)
    if (!changed || temporaryPassword) return
    const preventLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const interceptNavigation = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return
      if (!(event.target instanceof Element)) return
      const link = event.target.closest('a[href]')
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download')) return
      const destination = new URL(link.href, window.location.href)
      if (
        destination.origin !== window.location.origin ||
        destination.pathname === window.location.pathname
      )
        return
      event.preventDefault()
      event.stopPropagation()
      void confirm({
        title: '放弃新建用户',
        description: '当前用户信息尚未提交，离开后输入内容将丢失。',
        confirmLabel: '放弃输入',
        destructive: true
      }).then((confirmed) => {
        if (confirmed)
          router.push(`${destination.pathname}${destination.search}${destination.hash}`)
      })
    }
    window.addEventListener('beforeunload', preventLeaving)
    document.addEventListener('click', interceptNavigation, true)
    return () => {
      window.removeEventListener('beforeunload', preventLeaving)
      document.removeEventListener('click', interceptNavigation, true)
    }
  }, [account, name, email, isAdmin, temporaryPassword, confirm, router])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setErrorMessage('')
    setFieldErrors({})
    try {
      const csrfToken = await fetchCsrfToken()
      const response = await fetch('/api/admin/users', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({ account, name, email, isAdmin })
      })
      if (!response.ok) {
        const apiError = await readApiError(response)
        setErrorMessage(apiError.message)
        setFieldErrors(apiError.fieldErrors)
        return
      }
      const payload = (await response.json()) as {
        data: { temporaryPassword: string }
      }
      setTemporaryPassword(payload.data.temporaryPassword)
    } catch {
      setErrorMessage('无法连接服务，请检查网络后重试。')
    } finally {
      setSubmitting(false)
    }
  }

  async function copyCredential() {
    try {
      await navigator.clipboard.writeText(temporaryPassword)
      setCopyMessage('已复制到剪贴板。')
    } catch {
      setCopyMessage('复制失败，请手动安全转交此临时密码。')
    }
  }

  function closeCredential() {
    setTemporaryPassword('')
    router.replace('/admin/users')
  }

  async function cancel() {
    const changed = Boolean(account || name || email || isAdmin)
    if (
      !changed ||
      (await confirm({
        title: '放弃新建用户',
        description: '当前用户信息尚未提交，离开后输入内容将丢失。',
        confirmLabel: '放弃输入',
        destructive: true
      }))
    ) {
      router.push('/admin/users')
    }
  }

  return (
    <PageShell
      eyebrow="用户管理"
      title="创建用户"
      description="创建员工账号并生成仅展示一次的初始改密凭证。"
    >
      <section className="border-border max-w-2xl rounded-2xl border bg-white p-6 shadow-sm md:p-8">
        <form className="space-y-5" onSubmit={submit}>
          <label className="block text-sm font-medium">
            账号
            <input
              autoComplete="off"
              className="border-border focus:border-primary mt-2 h-11 w-full rounded-lg border px-3 outline-none"
              maxLength={64}
              minLength={3}
              pattern="[A-Za-z0-9._-]{3,64}"
              required
              value={account}
              onChange={(event) => setAccount(event.target.value)}
              aria-invalid={!!fieldErrors.account}
            />
            <span className="text-muted mt-1 block text-xs font-normal">
              3–64 位字母、数字、点、下划线或连字符；创建后不可修改。
            </span>
            {fieldErrors.account && (
              <span className="mt-1 block text-xs text-red-700">{fieldErrors.account}</span>
            )}
          </label>
          <label className="block text-sm font-medium">
            姓名
            <input
              autoComplete="name"
              className="border-border focus:border-primary mt-2 h-11 w-full rounded-lg border px-3 outline-none"
              maxLength={100}
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={!!fieldErrors.name}
            />
            {fieldErrors.name && (
              <span className="mt-1 block text-xs text-red-700">{fieldErrors.name}</span>
            )}
          </label>
          <label className="block text-sm font-medium">
            邮箱（可选）
            <input
              autoComplete="email"
              className="border-border focus:border-primary mt-2 h-11 w-full rounded-lg border px-3 outline-none"
              maxLength={254}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={!!fieldErrors.email}
            />
            {fieldErrors.email && (
              <span className="mt-1 block text-xs text-red-700">{fieldErrors.email}</span>
            )}
          </label>
          <label className="flex items-start gap-3 text-sm">
            <input
              checked={isAdmin}
              className="mt-1"
              onChange={(event) => setIsAdmin(event.target.checked)}
              type="checkbox"
            />
            <span>
              <span className="font-medium">设为管理员</span>
              <span className="text-muted mt-1 block text-xs font-normal">
                管理员可管理用户、OIDC 应用和审计记录。
              </span>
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
          <div className="flex gap-3">
            <button
              className="border-border rounded-lg border px-4 py-2.5 text-sm"
              disabled={submitting}
              onClick={() => void cancel()}
              type="button"
            >
              取消
            </button>
            <button
              className="bg-primary rounded-lg px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50"
              disabled={submitting}
              type="submit"
            >
              {submitting ? '正在创建…' : '创建用户'}
            </button>
          </div>
        </form>
      </section>

      {temporaryPassword && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 p-4">
          <section
            aria-labelledby="initial-password-title"
            className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl"
            role="dialog"
            aria-modal="true"
          >
            <h2 className="text-xl font-semibold" id="initial-password-title">
              用户已创建
            </h2>
            <p className="text-muted text-sm">
              请立即安全转交以下初始密码。用户首次登录后必须修改密码；关闭此窗口后密码不会再次显示。
            </p>
            <output className="block rounded-lg bg-slate-50 p-4 font-mono text-sm break-all select-all">
              {temporaryPassword}
            </output>
            {copyMessage && (
              <p aria-live="polite" className="text-muted text-sm">
                {copyMessage}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                className="border-border rounded-lg border px-4 py-2 text-sm"
                onClick={() => void copyCredential()}
                type="button"
              >
                复制密码
              </button>
              <button
                className="bg-primary rounded-lg px-4 py-2 text-sm font-medium text-white"
                onClick={closeCredential}
                type="button"
              >
                关闭
              </button>
            </div>
          </section>
        </div>
      )}
      {dialog}
    </PageShell>
  )
}

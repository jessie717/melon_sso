'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'

import { useConfirmation } from '@/components/confirm-dialog'
import { PageShell } from '@/components/page-shell'
import { fetchCsrfToken, readApiError } from '@/lib/auth-client'

type IconOption = { key: string; label: string; staticPath: string }
type ClientConfiguration = {
  clientId: string
  clientType: 'confidential' | 'public'
  name: string
  description: string | null
  iconKey: string | null
  launchUrl: string
  redirectUris: string[]
  postLogoutRedirectUris: string[]
  allowedScopes: string[]
  status: 'enabled' | 'disabled'
  hasSecret: boolean
}

type ClientDraft = {
  name: string
  description: string
  iconKey: string
  launchUrl: string
  clientType: 'confidential' | 'public'
  redirectUris: string[]
  logoutUris: string[]
  allowedScopes: string[]
  enabled: boolean
}

const scopes = ['openid', 'profile', 'email'] as const
const emptyDraft: ClientDraft = {
  name: '',
  description: '',
  iconKey: '',
  launchUrl: '',
  clientType: 'confidential' as const,
  redirectUris: [''],
  logoutUris: [] as string[],
  allowedScopes: ['openid'],
  enabled: true
}

export function ClientForm({ clientId }: { clientId?: string }) {
  const router = useRouter()
  const { confirm, dialog } = useConfirmation()
  const editing = Boolean(clientId)
  const initialDraft = useRef<ClientDraft>(emptyDraft)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [iconKey, setIconKey] = useState('')
  const [launchUrl, setLaunchUrl] = useState('')
  const [clientType, setClientType] = useState<'confidential' | 'public'>('confidential')
  const [redirectUris, setRedirectUris] = useState([''])
  const [logoutUris, setLogoutUris] = useState<string[]>([])
  const [allowedScopes, setAllowedScopes] = useState<string[]>(['openid'])
  const [enabled, setEnabled] = useState(true)
  const [icons, setIcons] = useState<IconOption[]>([])
  const [loading, setLoading] = useState(editing)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [clientSecret, setClientSecret] = useState('')
  const [savedClientId, setSavedClientId] = useState('')
  const [hasSecret, setHasSecret] = useState(false)
  const [copyMessage, setCopyMessage] = useState('')
  const [saveMessage, setSaveMessage] = useState('')
  const [savedDraftVersion, setSavedDraftVersion] = useState(0)

  const currentDraft = useCallback(
    (): ClientDraft => ({
      name,
      description,
      iconKey,
      launchUrl,
      clientType,
      redirectUris,
      logoutUris,
      allowedScopes,
      enabled
    }),
    [
      name,
      description,
      iconKey,
      launchUrl,
      clientType,
      redirectUris,
      logoutUris,
      allowedScopes,
      enabled
    ]
  )

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const iconResponse = await fetch('/api/admin/clients/icon-options', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal
        })
        if (!iconResponse.ok) {
          setErrorMessage((await readApiError(iconResponse)).message)
          return
        }
        const iconPayload = (await iconResponse.json()) as { data: { icons: IconOption[] } }
        setIcons(iconPayload.data.icons)

        if (!clientId) return
        const response = await fetch(`/api/admin/clients/${encodeURIComponent(clientId)}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          signal
        })
        if (!response.ok) {
          setErrorMessage((await readApiError(response)).message)
          return
        }
        const payload = (await response.json()) as { data: { client: ClientConfiguration } }
        const client = payload.data.client
        setName(client.name)
        setDescription(client.description ?? '')
        setIconKey(client.iconKey ?? '')
        setLaunchUrl(client.launchUrl)
        setClientType(client.clientType)
        setRedirectUris(client.redirectUris.length ? client.redirectUris : [''])
        setLogoutUris(client.postLogoutRedirectUris)
        setAllowedScopes(client.allowedScopes)
        setEnabled(client.status === 'enabled')
        setHasSecret(client.hasSecret)
        setSavedClientId(client.clientId)
        initialDraft.current = {
          name: client.name,
          description: client.description ?? '',
          iconKey: client.iconKey ?? '',
          launchUrl: client.launchUrl,
          clientType: client.clientType,
          redirectUris: client.redirectUris.length ? client.redirectUris : [''],
          logoutUris: client.postLogoutRedirectUris,
          allowedScopes: client.allowedScopes,
          enabled: client.status === 'enabled'
        }
      } catch {
        if (!signal?.aborted) setErrorMessage('无法连接服务，请检查网络后重试。')
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [clientId]
  )

  useEffect(() => {
    const controller = new AbortController()
    void Promise.resolve().then(() => load(controller.signal))
    return () => controller.abort()
  }, [load])

  useEffect(() => {
    const changed = JSON.stringify(currentDraft()) !== JSON.stringify(initialDraft.current)
    if (!changed) return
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
        title: '放弃未保存的修改',
        description: '当前应用配置尚未保存，离开后这些修改将丢失。',
        confirmLabel: '放弃修改',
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
  }, [currentDraft, savedDraftVersion, confirm, router])

  function updateUri(
    values: string[],
    setter: (next: string[]) => void,
    index: number,
    value: string
  ) {
    setter(values.map((item, current) => (current === index ? value : item)))
  }

  async function cancel() {
    const changed = JSON.stringify(currentDraft()) !== JSON.stringify(initialDraft.current)
    if (
      !changed ||
      (await confirm({
        title: '放弃未保存的修改',
        description: '当前应用配置尚未保存，返回后这些修改将丢失。',
        confirmLabel: '放弃修改',
        destructive: true
      }))
    ) {
      router.push('/admin/clients')
    }
  }

  async function changeClientType(nextType: 'confidential' | 'public') {
    if (
      editing &&
      clientType === 'confidential' &&
      nextType === 'public' &&
      !(await confirm({
        title: '切换为 Public 客户端',
        description: '保存后当前客户端密钥将立即删除，使用该密钥的服务端集成将无法继续认证。',
        confirmLabel: '删除密钥并切换',
        destructive: true
      }))
    ) {
      return
    }
    setClientType(nextType)
  }

  async function changeEnabled(nextEnabled: boolean) {
    if (
      editing &&
      enabled &&
      !nextEnabled &&
      !(await confirm({
        title: '停用 OIDC 应用',
        description: '保存后新授权请求将被拒绝，该应用也会从门户隐藏。',
        confirmLabel: '停用应用',
        destructive: true
      }))
    ) {
      return
    }
    setEnabled(nextEnabled)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setErrorMessage('')
    setFieldErrors({})
    try {
      const csrfToken = await fetchCsrfToken()
      const endpoint = editing
        ? `/api/admin/clients/${encodeURIComponent(clientId!)}`
        : '/api/admin/clients'
      const response = await fetch(endpoint, {
        method: editing ? 'PATCH' : 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({
          name,
          description,
          iconKey: iconKey || null,
          launchUrl,
          clientType,
          redirectUris: redirectUris.map((uri) => uri.trim()).filter(Boolean),
          postLogoutRedirectUris: logoutUris.map((uri) => uri.trim()).filter(Boolean),
          allowedScopes,
          enabled
        })
      })
      if (!response.ok) {
        const apiError = await readApiError(response)
        setErrorMessage(apiError.message)
        setFieldErrors(apiError.fieldErrors)
        return
      }
      const payload = (await response.json()) as {
        data: { client: { clientId: string }; clientSecret?: string }
      }
      setSavedClientId(payload.data.client.clientId)
      setClientSecret(payload.data.clientSecret ?? '')
      setHasSecret(clientType === 'confidential')
      initialDraft.current = currentDraft()
      setSavedDraftVersion((version) => version + 1)
      setSaveMessage('应用配置已保存。')
      if (!payload.data.clientSecret)
        router.replace(`/admin/clients/${encodeURIComponent(payload.data.client.clientId)}`)
    } catch {
      setErrorMessage('保存失败，请检查网络后重试。')
    } finally {
      setSubmitting(false)
    }
  }

  async function rotateSecret() {
    if (
      !clientId ||
      !(await confirm({
        title: '轮换客户端密钥',
        description: '轮换后旧密钥会立即失效。请确认客户端已准备好更新密钥，并安全保存新密钥。',
        confirmLabel: '立即轮换',
        destructive: true
      }))
    )
      return
    setSubmitting(true)
    setErrorMessage('')
    try {
      const csrfToken = await fetchCsrfToken()
      const response = await fetch(
        `/api/admin/clients/${encodeURIComponent(clientId)}/rotate-secret`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'X-CSRF-Token': csrfToken }
        }
      )
      if (!response.ok) {
        setErrorMessage((await readApiError(response)).message)
        return
      }
      const payload = (await response.json()) as { data: { clientSecret: string } }
      setClientSecret(payload.data.clientSecret)
    } catch {
      setErrorMessage('密钥轮换失败，请稍后重试。')
    } finally {
      setSubmitting(false)
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopyMessage('已复制到剪贴板。')
    } catch {
      setCopyMessage('复制失败，请手动复制并安全保存。')
    }
  }

  if (loading) {
    return (
      <PageShell
        eyebrow="OIDC 应用"
        title={editing ? '编辑应用' : '新建 OIDC 应用'}
        description="正在加载应用配置…"
      >
        <p className="text-muted text-sm">请稍候…</p>
      </PageShell>
    )
  }

  return (
    <PageShell
      eyebrow="OIDC 应用"
      title={editing ? '编辑应用' : '新建 OIDC 应用'}
      description="配置客户端类型、回调地址、Scope 与门户启动地址。"
    >
      <section className="border-border max-w-3xl rounded-2xl border bg-white p-6 shadow-sm md:p-8">
        <form className="space-y-5" onSubmit={submit}>
          {editing && (
            <label className="block text-sm font-medium">
              Client ID
              <input
                className="border-border mt-2 h-11 w-full rounded-lg border bg-slate-50 px-3 font-mono text-xs"
                readOnly
                value={savedClientId}
              />
            </label>
          )}
          <label className="block text-sm font-medium">
            应用名称
            <input
              className="border-border mt-2 h-11 w-full rounded-lg border px-3"
              maxLength={100}
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            {fieldErrors.name && <span className="text-xs text-red-700">{fieldErrors.name}</span>}
          </label>
          <label className="block text-sm font-medium">
            描述（可选）
            <textarea
              className="border-border mt-2 w-full rounded-lg border px-3 py-2"
              maxLength={500}
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
            {fieldErrors.description && (
              <span className="text-xs text-red-700">{fieldErrors.description}</span>
            )}
          </label>
          <fieldset>
            <legend className="text-sm font-medium">应用图标</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                aria-pressed={!iconKey}
                className={`rounded-lg border p-2 text-xs ${!iconKey ? 'border-primary bg-blue-50' : 'border-border'}`}
                onClick={() => setIconKey('')}
                type="button"
              >
                无图标
              </button>
              {icons.map((icon) => (
                <button
                  aria-label={icon.label}
                  aria-pressed={iconKey === icon.key}
                  className={`flex items-center gap-2 rounded-lg border p-2 text-xs ${iconKey === icon.key ? 'border-primary bg-blue-50' : 'border-border'}`}
                  key={icon.key}
                  onClick={() => setIconKey(icon.key)}
                  type="button"
                >
                  <Image alt="" className="h-8 w-8" height={32} src={icon.staticPath} width={32} />
                  {icon.label}
                </button>
              ))}
            </div>
            {fieldErrors.iconKey && (
              <p className="mt-1 text-xs text-red-700">{fieldErrors.iconKey}</p>
            )}
          </fieldset>
          <label className="block text-sm font-medium">
            门户启动地址
            <input
              className="border-border mt-2 h-11 w-full rounded-lg border px-3"
              placeholder="https://app.example.com"
              required
              type="url"
              value={launchUrl}
              onChange={(event) => setLaunchUrl(event.target.value)}
            />
            <span className="text-muted mt-1 block text-xs font-normal">
              本地模式允许 localhost / loopback HTTP；其他环境要求 HTTPS。
            </span>
            {fieldErrors.launchUrl && (
              <span className="text-xs text-red-700">{fieldErrors.launchUrl}</span>
            )}
          </label>
          <label className="block text-sm font-medium">
            客户端类型
            <select
              className="border-border mt-2 h-11 w-full rounded-lg border bg-white px-3"
              value={clientType}
              onChange={(event) =>
                void changeClientType(event.target.value as 'confidential' | 'public')
              }
            >
              <option value="confidential">Confidential（服务端应用，使用密钥）</option>
              <option value="public">Public（浏览器/原生应用，不使用密钥）</option>
            </select>
          </label>
          {editing && (
            <p className="text-muted text-xs">
              切换为 Confidential 会立即生成一次性新密钥；切换为 Public 会立即删除现有密钥。
            </p>
          )}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              Redirect URI（HTTPS；本地开发仅允许 loopback HTTP）
            </legend>
            {redirectUris.map((uri, index) => (
              <div className="flex gap-2" key={`redirect-${index}`}>
                <input
                  className="border-border h-10 min-w-0 flex-1 rounded-lg border px-3 font-mono text-xs"
                  required
                  value={uri}
                  onChange={(event) =>
                    updateUri(redirectUris, setRedirectUris, index, event.target.value)
                  }
                />
                <button
                  aria-label="删除回调地址"
                  className="border-border rounded-lg border px-3 text-sm disabled:opacity-40"
                  disabled={redirectUris.length <= 1}
                  onClick={() =>
                    setRedirectUris(redirectUris.filter((_, current) => current !== index))
                  }
                  type="button"
                >
                  删除
                </button>
              </div>
            ))}
            {fieldErrors.redirectUris && (
              <p className="text-xs text-red-700">{fieldErrors.redirectUris}</p>
            )}
            <button
              className="text-primary text-sm underline"
              onClick={() => setRedirectUris((current) => [...current, ''])}
              type="button"
            >
              新增回调地址
            </button>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Post Logout Redirect URI（可选）</legend>
            {logoutUris.map((uri, index) => (
              <div className="flex gap-2" key={`logout-${index}`}>
                <input
                  className="border-border h-10 min-w-0 flex-1 rounded-lg border px-3 font-mono text-xs"
                  value={uri}
                  onChange={(event) =>
                    updateUri(logoutUris, setLogoutUris, index, event.target.value)
                  }
                />
                <button
                  className="border-border rounded-lg border px-3 text-sm"
                  onClick={() =>
                    setLogoutUris(logoutUris.filter((_, current) => current !== index))
                  }
                  type="button"
                >
                  删除
                </button>
              </div>
            ))}
            {fieldErrors.postLogoutRedirectUris && (
              <p className="text-xs text-red-700">{fieldErrors.postLogoutRedirectUris}</p>
            )}
            <button
              className="text-primary text-sm underline"
              onClick={() => setLogoutUris((current) => [...current, ''])}
              type="button"
            >
              新增登出回调地址
            </button>
          </fieldset>
          <fieldset>
            <legend className="text-sm font-medium">Allowed Scopes</legend>
            <div className="mt-2 flex flex-wrap gap-4">
              {scopes.map((scope) => (
                <label className="flex items-center gap-2 text-sm" key={scope}>
                  <input
                    checked={allowedScopes.includes(scope)}
                    disabled={scope === 'openid'}
                    onChange={(event) =>
                      setAllowedScopes((current) =>
                        event.target.checked
                          ? [...current, scope]
                          : current.filter((value) => value !== scope)
                      )
                    }
                    type="checkbox"
                  />
                  {scope}
                </label>
              ))}
            </div>
            {fieldErrors.allowedScopes && (
              <p className="text-xs text-red-700">{fieldErrors.allowedScopes}</p>
            )}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input
              checked={enabled}
              onChange={(event) => void changeEnabled(event.target.checked)}
              type="checkbox"
            />
            保存后启用应用
          </label>
          {errorMessage && (
            <p
              aria-live="polite"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {errorMessage}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              className="bg-primary rounded-lg px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50"
              disabled={submitting}
              type="submit"
            >
              {submitting ? '正在保存…' : '保存'}
            </button>
            <button
              className="border-border rounded-lg border px-5 py-2.5 text-sm"
              onClick={cancel}
              type="button"
            >
              取消
            </button>
            {editing && clientType === 'confidential' && hasSecret && (
              <button
                className="rounded-lg border border-amber-300 px-4 py-2.5 text-sm text-amber-800"
                disabled={submitting}
                onClick={() => void rotateSecret()}
                type="button"
              >
                轮换客户端密钥
              </button>
            )}
          </div>
          {saveMessage && (
            <p aria-live="polite" className="text-sm text-green-700">
              {saveMessage}
            </p>
          )}
        </form>
      </section>

      {clientSecret && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 p-4">
          <section
            aria-labelledby="client-secret-title"
            className="w-full max-w-xl space-y-4 rounded-2xl bg-white p-6 shadow-xl"
            role="dialog"
            aria-modal="true"
          >
            <h2 className="text-xl font-semibold" id="client-secret-title">
              客户端密钥（仅显示一次）
            </h2>
            <p className="text-muted text-sm">
              请立即复制并安全保存。关闭后服务端不会再次返回明文密钥。
            </p>
            <p className="rounded-lg bg-slate-50 p-4 font-mono text-sm break-all">{clientSecret}</p>
            {copyMessage && (
              <p aria-live="polite" className="text-muted text-sm">
                {copyMessage}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                className="border-border rounded-lg border px-4 py-2 text-sm"
                onClick={() => void copy(clientSecret)}
                type="button"
              >
                复制密钥
              </button>
              <button
                className="bg-primary rounded-lg px-4 py-2 text-sm font-medium text-white"
                onClick={() => {
                  setClientSecret('')
                  if (!editing)
                    router.replace(`/admin/clients/${encodeURIComponent(savedClientId)}`)
                }}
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

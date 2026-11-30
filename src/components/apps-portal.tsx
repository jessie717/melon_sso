'use client'

import { useCallback, useEffect, useState } from 'react'
import Image from 'next/image'

import { PageShell } from '@/components/page-shell'
import { readApiError } from '@/lib/auth-client'

type PortalApp = {
  id: string
  name: string
  description: string | null
  iconKey: string | null
  launchUrl: string
}

export function AppsPortal() {
  const [apps, setApps] = useState<PortalApp[]>([])
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setErrorMessage('')
    try {
      const response = await fetch('/api/apps/me', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal
      })
      if (!response.ok) {
        setErrorMessage((await readApiError(response)).message)
        return
      }
      const payload = (await response.json()) as { data: { apps: PortalApp[] } }
      setApps(payload.data.apps)
    } catch {
      if (!signal?.aborted) setErrorMessage('无法加载应用，请检查网络后重试。')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void Promise.resolve().then(() => load(controller.signal))
    return () => controller.abort()
  }, [load])

  return (
    <PageShell
      eyebrow="员工门户"
      title="我的应用"
      description="选择已启用的业务应用以继续使用企业服务。"
    >
      {loading ? (
        <p aria-busy="true" className="text-muted text-sm">
          正在加载应用…
        </p>
      ) : errorMessage ? (
        <div
          className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          role="alert"
        >
          <span>{errorMessage}</span>
          <button className="underline" onClick={() => void load()} type="button">
            重试
          </button>
        </div>
      ) : apps.length === 0 ? (
        <section className="border-border rounded-2xl border bg-white p-8 text-center">
          <h2 className="font-medium">当前没有可用应用</h2>
          <p className="text-muted mt-2 text-sm">请联系管理员了解已分配的企业应用。</p>
        </section>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {apps.map((app) => (
            <li
              className="border-border flex min-h-48 flex-col rounded-2xl border bg-white p-5 shadow-sm"
              key={app.id}
            >
              <div className="flex items-center gap-3">
                {app.iconKey ? (
                  <Image
                    alt=""
                    className="h-12 w-12"
                    height={48}
                    src={`/app-icons/${app.iconKey}.svg`}
                    unoptimized
                    width={48}
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="text-primary flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-lg font-semibold"
                  >
                    {app.name.slice(0, 1)}
                  </div>
                )}
                <h2 className="font-semibold">{app.name}</h2>
              </div>
              <p className="text-muted mt-4 flex-1 text-sm leading-6">
                {app.description || '打开企业业务应用'}
              </p>
              <a
                className="bg-primary mt-4 inline-flex w-fit rounded-lg px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                href={app.launchUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                打开应用
              </a>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  )
}

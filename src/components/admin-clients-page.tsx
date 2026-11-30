'use client'

import Link from 'next/link'
import { FormEvent, useCallback, useEffect, useState } from 'react'

import { useConfirmation } from '@/components/confirm-dialog'
import { PageShell } from '@/components/page-shell'
import { TableLoadingRows } from '@/components/table-loading-rows'
import { useToast } from '@/components/toast'
import { fetchCsrfToken, readApiError } from '@/lib/auth-client'

type Client = {
  id: string
  clientId: string
  clientType: 'confidential' | 'public'
  name: string
  launchUrl: string
  status: 'enabled' | 'disabled'
  updatedAt: string
}

type Pagination = { page: number; pageSize: number; total: number; totalPages: number }

export default function ClientsPage() {
  const [clients, setClients] = useState<Client[]>([])
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 0
  })
  const [searchText, setSearchText] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const { confirm, dialog } = useConfirmation()
  const { showToast, toastElement } = useToast()

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setErrorMessage('')
      try {
        const params = new URLSearchParams({
          query,
          status,
          page: String(pagination.page),
          pageSize: String(pagination.pageSize)
        })
        const response = await fetch(`/api/admin/clients?${params}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          signal
        })
        if (!response.ok) {
          setErrorMessage((await readApiError(response)).message)
          return
        }
        const payload = (await response.json()) as {
          data: { clients: Client[]; pagination: Pagination }
        }
        setClients(payload.data.clients)
        setPagination(payload.data.pagination)
      } catch {
        if (!signal?.aborted) setErrorMessage('无法连接服务，请检查网络后重试。')
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [pagination.page, pagination.pageSize, query, status]
  )

  useEffect(() => {
    const controller = new AbortController()
    void Promise.resolve().then(() => load(controller.signal))
    return () => controller.abort()
  }, [load])

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPagination((current) => ({ ...current, page: 1 }))
    setQuery(searchText.trim())
  }

  async function copyClientId(clientId: string) {
    try {
      await navigator.clipboard.writeText(clientId)
      showToast('Client ID 已复制。')
    } catch {
      showToast('复制失败，请手动选择 Client ID。', 'error')
    }
  }

  async function toggle(client: Client) {
    const action = client.status === 'enabled' ? 'disable' : 'enable'
    if (
      action === 'disable' &&
      !(await confirm({
        title: '停用 OIDC 应用',
        description: `确定停用“${client.name}”吗？停用后新 OIDC 授权将被拒绝，门户也不再展示该应用。`,
        confirmLabel: '停用应用',
        destructive: true
      }))
    )
      return
    setWorking(true)
    setErrorMessage('')
    try {
      const csrfToken = await fetchCsrfToken()
      const response = await fetch(
        `/api/admin/clients/${encodeURIComponent(client.clientId)}/${action}`,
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
      await load()
      showToast(action === 'disable' ? 'OIDC 应用已停用。' : 'OIDC 应用已启用。')
    } catch {
      setErrorMessage('操作失败，请检查网络后重试。')
    } finally {
      setWorking(false)
    }
  }

  return (
    <PageShell
      eyebrow="管理后台"
      title="OIDC 应用"
      description="管理 OIDC 客户端、门户启动地址、精确回调地址与启停状态。"
    >
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <form className="flex flex-wrap gap-2" onSubmit={search}>
            <label className="sr-only" htmlFor="client-search">
              搜索应用名称或 Client ID
            </label>
            <input
              className="border-border h-10 w-72 rounded-lg border bg-white px-3 text-sm"
              id="client-search"
              maxLength={200}
              placeholder="搜索应用名称或 Client ID"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
            <button
              className="border-border h-10 rounded-lg border bg-white px-4 text-sm"
              type="submit"
            >
              搜索
            </button>
            <label className="sr-only" htmlFor="client-status">
              按状态筛选
            </label>
            <select
              className="border-border h-10 rounded-lg border bg-white px-3 text-sm"
              id="client-status"
              value={status}
              onChange={(event) => {
                setPagination((current) => ({ ...current, page: 1 }))
                setStatus(event.target.value)
              }}
            >
              <option value="">全部状态</option>
              <option value="enabled">启用</option>
              <option value="disabled">停用</option>
            </select>
          </form>
          <Link
            className="bg-primary rounded-lg px-4 py-2.5 text-sm font-medium text-white"
            href="/admin/clients/new"
          >
            新建应用
          </Link>
        </div>
        {errorMessage && (
          <div
            className="flex justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            role="alert"
          >
            <span>{errorMessage}</span>
            <button className="underline" onClick={() => void load()} type="button">
              重试
            </button>
          </div>
        )}
        <div className="border-border overflow-x-auto rounded-xl border bg-white">
          <table aria-busy={loading} className="w-full min-w-[980px] text-left text-sm">
            <thead className="text-muted bg-slate-50 text-xs">
              <tr>
                {['名称', 'Client ID', '客户端类型', '启动地址', '状态', '更新时间', '操作'].map(
                  (item) => (
                    <th className="px-4 py-3 font-medium" key={item}>
                      {item}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {loading ? (
                <TableLoadingRows columns={7} label="正在加载应用…" />
              ) : clients.length === 0 ? (
                <tr>
                  <td className="text-muted px-4 py-10 text-center" colSpan={7}>
                    暂无应用，
                    <Link className="text-primary underline" href="/admin/clients/new">
                      新建一个
                    </Link>
                  </td>
                </tr>
              ) : (
                clients.map((client) => (
                  <tr key={client.id}>
                    <td className="px-4 py-3 font-medium">{client.name}</td>
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs">{client.clientId}</span>
                      <button
                        aria-label={`复制 ${client.clientId}`}
                        className="text-primary ml-2 underline"
                        onClick={() => void copyClientId(client.clientId)}
                        type="button"
                      >
                        复制
                      </button>
                    </td>
                    <td className="px-4 py-3">{client.clientType}</td>
                    <td
                      className="max-w-xs truncate px-4 py-3 text-xs text-slate-600"
                      title={client.launchUrl}
                    >
                      {client.launchUrl}
                    </td>
                    <td className="px-4 py-3">{client.status === 'enabled' ? '启用' : '停用'}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {new Date(client.updatedAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-3">
                        <Link
                          className="text-primary underline"
                          href={`/admin/clients/${encodeURIComponent(client.clientId)}`}
                        >
                          查看/编辑
                        </Link>
                        <button
                          className="text-primary underline disabled:opacity-50"
                          disabled={working}
                          onClick={() => void toggle(client)}
                          type="button"
                        >
                          {client.status === 'enabled' ? '停用' : '启用'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="text-muted flex items-center justify-between text-sm">
          <span>共 {pagination.total} 个应用</span>
          <div className="flex items-center gap-3">
            <button
              className="border-border rounded border px-3 py-1.5 disabled:opacity-40"
              disabled={pagination.page <= 1 || loading}
              onClick={() => setPagination((current) => ({ ...current, page: current.page - 1 }))}
              type="button"
            >
              上一页
            </button>
            <span>
              {pagination.totalPages ? `${pagination.page} / ${pagination.totalPages}` : '0 / 0'}
            </span>
            <button
              className="border-border rounded border px-3 py-1.5 disabled:opacity-40"
              disabled={pagination.page >= pagination.totalPages || loading}
              onClick={() => setPagination((current) => ({ ...current, page: current.page + 1 }))}
              type="button"
            >
              下一页
            </button>
          </div>
        </div>
      </section>
      {dialog}
      {toastElement}
    </PageShell>
  )
}

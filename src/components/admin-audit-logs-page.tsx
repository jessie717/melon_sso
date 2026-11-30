'use client'

import { FormEvent, useCallback, useEffect, useState } from 'react'

import { PageShell } from '@/components/page-shell'
import { TableLoadingRows } from '@/components/table-loading-rows'
import { readApiError } from '@/lib/auth-client'

type AuditEvent = {
  id: string
  occurredAt: string
  eventType: string
  targetType: string
  targetId: string | null
  target: string
  outcome: 'success' | 'failure'
  sourceIp: string | null
  requestId: string
  summary: string
  safeMetadata?: unknown
  actorAccount: string | null
  actorName: string | null
}

type Pagination = { page: number; pageSize: number; total: number; totalPages: number }
type Filters = {
  from: string
  to: string
  eventType: string
  actor: string
  target: string
  outcome: string
}

function localDateTime(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function initialFilters(): Filters {
  const now = new Date()
  return {
    from: localDateTime(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)),
    to: localDateTime(now),
    eventType: '',
    actor: '',
    target: '',
    outcome: ''
  }
}

function isoDate(value: string) {
  return new Date(value).toISOString()
}

export default function AuditLogsPage() {
  const [filters, setFilters] = useState<Filters>(initialFilters)
  const [applied, setApplied] = useState<Filters>(initialFilters)
  const [events, setEvents] = useState<AuditEvent[]>([])
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    pageSize: 50,
    total: 0,
    totalPages: 0
  })
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [selected, setSelected] = useState<AuditEvent | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const load = useCallback(
    async (nextFilters: Filters, page: number, signal?: AbortSignal) => {
      setLoading(true)
      setErrorMessage('')
      try {
        const params = new URLSearchParams({
          from: isoDate(nextFilters.from),
          to: isoDate(nextFilters.to),
          eventType: nextFilters.eventType,
          actor: nextFilters.actor,
          target: nextFilters.target,
          outcome: nextFilters.outcome,
          page: String(page),
          pageSize: String(pagination.pageSize)
        })
        const response = await fetch(`/api/admin/audit-logs?${params}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          signal
        })
        if (!response.ok) {
          setErrorMessage((await readApiError(response)).message)
          return
        }
        const payload = (await response.json()) as {
          data: { events: AuditEvent[]; pagination: Pagination }
        }
        setEvents(payload.data.events)
        setPagination(payload.data.pagination)
      } catch {
        if (!signal?.aborted) setErrorMessage('无法连接服务，请检查网络后重试。')
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [pagination.pageSize]
  )

  useEffect(() => {
    const controller = new AbortController()
    void Promise.resolve().then(() => load(applied, pagination.page, controller.signal))
    return () => controller.abort()
  }, [applied, load, pagination.page])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPagination((current) => ({ ...current, page: 1 }))
    setApplied(filters)
  }

  function reset() {
    const defaults = initialFilters()
    setFilters(defaults)
    setPagination((current) => ({ ...current, page: 1 }))
    setApplied(defaults)
  }

  async function exportCsv() {
    setExporting(true)
    setErrorMessage('')
    try {
      const params = new URLSearchParams({
        from: isoDate(applied.from),
        to: isoDate(applied.to),
        eventType: applied.eventType,
        actor: applied.actor,
        target: applied.target,
        outcome: applied.outcome
      })
      const response = await fetch(`/api/admin/audit-logs/export.csv?${params}`, {
        credentials: 'same-origin'
      })
      if (!response.ok) {
        setErrorMessage((await readApiError(response)).message)
        return
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = 'audit-logs.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setErrorMessage('导出失败，请稍后重试。')
    } finally {
      setExporting(false)
    }
  }

  async function showDetails(event: AuditEvent) {
    setSelected(event)
    setDetailLoading(true)
    try {
      const response = await fetch(`/api/admin/audit-logs/${encodeURIComponent(event.id)}`, {
        cache: 'no-store',
        credentials: 'same-origin'
      })
      if (!response.ok) {
        setErrorMessage((await readApiError(response)).message)
        setSelected(null)
        return
      }
      const payload = (await response.json()) as { data: { event: AuditEvent } }
      setSelected(payload.data.event)
    } catch {
      setErrorMessage('无法读取审计详情，请重试。')
      setSelected(null)
    } finally {
      setDetailLoading(false)
    }
  }

  return (
    <PageShell
      eyebrow="管理后台"
      title="审计记录"
      description="按时间、事件、操作人、目标和结果检索安全审计事件。默认查询最近 7 天，单次范围最多 90 天。"
    >
      <section className="space-y-5">
        <form
          className="border-border grid gap-3 rounded-xl border bg-white p-4 md:grid-cols-3 xl:grid-cols-6"
          onSubmit={submit}
        >
          <label className="text-xs font-medium text-slate-600">
            开始时间
            <input
              className="border-border mt-1 h-10 w-full rounded-lg border px-2 text-sm"
              required
              type="datetime-local"
              value={filters.from}
              onChange={(event) =>
                setFilters((current) => ({ ...current, from: event.target.value }))
              }
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            结束时间
            <input
              className="border-border mt-1 h-10 w-full rounded-lg border px-2 text-sm"
              required
              type="datetime-local"
              value={filters.to}
              onChange={(event) =>
                setFilters((current) => ({ ...current, to: event.target.value }))
              }
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            事件类型
            <input
              className="border-border mt-1 h-10 w-full rounded-lg border px-2 text-sm"
              maxLength={100}
              placeholder="如 user_create"
              value={filters.eventType}
              onChange={(event) =>
                setFilters((current) => ({ ...current, eventType: event.target.value }))
              }
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            操作人账号
            <input
              className="border-border mt-1 h-10 w-full rounded-lg border px-2 text-sm"
              maxLength={200}
              value={filters.actor}
              onChange={(event) =>
                setFilters((current) => ({ ...current, actor: event.target.value }))
              }
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            目标账号 / Client ID
            <input
              className="border-border mt-1 h-10 w-full rounded-lg border px-2 text-sm"
              maxLength={200}
              value={filters.target}
              onChange={(event) =>
                setFilters((current) => ({ ...current, target: event.target.value }))
              }
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            结果
            <select
              className="border-border mt-1 h-10 w-full rounded-lg border bg-white px-2 text-sm"
              value={filters.outcome}
              onChange={(event) =>
                setFilters((current) => ({ ...current, outcome: event.target.value }))
              }
            >
              <option value="">全部</option>
              <option value="success">成功</option>
              <option value="failure">失败</option>
            </select>
          </label>
          <div className="flex flex-wrap gap-2 md:col-span-3 xl:col-span-6">
            <button
              className="bg-primary rounded-lg px-4 py-2 text-sm font-medium text-white"
              type="submit"
            >
              查询
            </button>
            <button
              className="border-border rounded-lg border px-4 py-2 text-sm"
              onClick={reset}
              type="button"
            >
              重置筛选
            </button>
            <button
              className="border-border rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
              disabled={exporting || loading}
              onClick={() => void exportCsv()}
              type="button"
            >
              {exporting ? '正在导出…' : '导出当前查询 CSV'}
            </button>
          </div>
        </form>

        {errorMessage && (
          <div
            className="flex justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            role="alert"
          >
            <span>{errorMessage}</span>
            <button
              className="underline"
              onClick={() => void load(applied, pagination.page)}
              type="button"
            >
              重试
            </button>
          </div>
        )}

        <div className="border-border overflow-x-auto rounded-xl border bg-white">
          <table aria-busy={loading} className="w-full min-w-[1100px] text-left text-sm">
            <thead className="text-muted bg-slate-50 text-xs">
              <tr>
                {['时间', '操作人', '事件', '目标', '结果', '来源 IP', '摘要', '详情'].map(
                  (item) => (
                    <th className="px-3 py-3 font-medium" key={item}>
                      {item}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {loading ? (
                <TableLoadingRows columns={8} label="正在查询审计记录…" />
              ) : events.length === 0 ? (
                <tr>
                  <td className="text-muted px-4 py-10 text-center" colSpan={8}>
                    当前筛选条件下没有审计记录。
                  </td>
                </tr>
              ) : (
                events.map((event) => (
                  <tr key={event.id}>
                    <td className="px-3 py-3 text-xs whitespace-nowrap">
                      {new Date(event.occurredAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-3">{event.actorAccount ?? '系统/匿名'}</td>
                    <td className="px-3 py-3 font-mono text-xs">{event.eventType}</td>
                    <td className="max-w-48 truncate px-3 py-3" title={event.target}>
                      {event.target}
                    </td>
                    <td className="px-3 py-3">{event.outcome === 'success' ? '成功' : '失败'}</td>
                    <td className="px-3 py-3 font-mono text-xs">{event.sourceIp ?? '—'}</td>
                    <td className="max-w-xs truncate px-3 py-3" title={event.summary}>
                      {event.summary}
                    </td>
                    <td className="px-3 py-3">
                      <button
                        className="text-primary underline"
                        onClick={() => void showDetails(event)}
                        type="button"
                      >
                        查看
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="text-muted flex items-center justify-between text-sm">
          <span>共 {pagination.total} 条</span>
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

      {selected && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/40 p-4"
          onClick={() => setSelected(null)}
        >
          <section
            aria-labelledby="audit-detail-title"
            aria-modal="true"
            className="max-h-[85vh] w-full max-w-2xl space-y-4 overflow-auto rounded-2xl bg-white p-6 shadow-xl"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="flex justify-between">
              <h2 className="text-xl font-semibold" id="audit-detail-title">
                审计详情
              </h2>
              <button aria-label="关闭" onClick={() => setSelected(null)} type="button">
                ×
              </button>
            </div>
            {detailLoading ? (
              <p className="text-muted text-sm">正在加载详情…</p>
            ) : (
              <dl className="grid gap-3 text-sm sm:grid-cols-[140px_1fr]">
                <dt className="text-muted">事件 ID</dt>
                <dd className="font-mono text-xs break-all">{selected.id}</dd>
                <dt className="text-muted">关联请求 ID</dt>
                <dd className="font-mono text-xs break-all">{selected.requestId}</dd>
                <dt className="text-muted">时间</dt>
                <dd>{new Date(selected.occurredAt).toLocaleString()}</dd>
                <dt className="text-muted">操作人</dt>
                <dd>
                  {selected.actorAccount ?? '系统/匿名'}
                  {selected.actorName ? `（${selected.actorName}）` : ''}
                </dd>
                <dt className="text-muted">目标</dt>
                <dd>
                  {selected.target} · {selected.targetType}
                </dd>
                <dt className="text-muted">结果</dt>
                <dd>{selected.outcome === 'success' ? '成功' : '失败'}</dd>
                <dt className="text-muted">来源 IP</dt>
                <dd>{selected.sourceIp ?? '—'}</dd>
                <dt className="text-muted">摘要</dt>
                <dd>{selected.summary}</dd>
                <dt className="text-muted">脱敏详情</dt>
                <dd>
                  <pre className="rounded-lg bg-slate-50 p-3 text-xs break-words whitespace-pre-wrap">
                    {JSON.stringify(selected.safeMetadata ?? {}, null, 2)}
                  </pre>
                </dd>
              </dl>
            )}
          </section>
        </div>
      )}
    </PageShell>
  )
}

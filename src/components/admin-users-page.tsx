'use client'

import Link from 'next/link'
import { FormEvent, useCallback, useEffect, useState } from 'react'

import { useConfirmation } from '@/components/confirm-dialog'
import { PageShell } from '@/components/page-shell'
import { TableLoadingRows } from '@/components/table-loading-rows'
import { useToast } from '@/components/toast'
import { fetchCsrfToken, readApiError } from '@/lib/auth-client'

type UserSummary = {
  id: string
  account: string
  name: string
  email: string | null
  isAdmin: boolean
  status: 'enabled' | 'disabled'
  mustChangePassword: boolean
  createdAt: string
  lastLoginAt: string | null
}

type Pagination = {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export default function UsersPage() {
  const [users, setUsers] = useState<UserSummary[]>([])
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 0
  })
  const [queryInput, setQueryInput] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [selectedUser, setSelectedUser] = useState<UserSummary | null>(null)
  const [editName, setEditName] = useState('')
  const [editEmail, setEditEmail] = useState('')
  const [editIsAdmin, setEditIsAdmin] = useState(false)
  const [editError, setEditError] = useState('')
  const [working, setWorking] = useState(false)
  const [credential, setCredential] = useState('')
  const [credentialUser, setCredentialUser] = useState('')
  const [copyMessage, setCopyMessage] = useState('')
  const { confirm, dialog } = useConfirmation()
  const { showToast, toastElement } = useToast()

  const loadUsers = useCallback(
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
        const response = await fetch(`/api/admin/users?${params}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          signal
        })
        if (!response.ok) {
          const apiError = await readApiError(response)
          setErrorMessage(apiError.message)
          return
        }
        const payload = (await response.json()) as {
          data: { users: UserSummary[]; pagination: Pagination }
        }
        setUsers(payload.data.users)
        setPagination(payload.data.pagination)
      } catch {
        if (!signal?.aborted) {
          setErrorMessage('无法连接服务，请检查网络后重试。')
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false)
        }
      }
    },
    [pagination.page, pagination.pageSize, query, status]
  )

  useEffect(() => {
    const controller = new AbortController()
    void Promise.resolve().then(() => loadUsers(controller.signal))
    return () => controller.abort()
  }, [loadUsers])

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPagination((current) => ({ ...current, page: 1 }))
    setQuery(queryInput.trim())
  }

  function changeStatus(value: string) {
    setPagination((current) => ({ ...current, page: 1 }))
    setStatus(value)
  }

  async function mutateUser(user: UserSummary, action: 'enable' | 'disable' | 'reset-password') {
    const confirmations = {
      enable: {
        title: '启用用户账号',
        description: `确定启用“${user.account}”吗？启用后该用户可以重新登录。`,
        confirmLabel: '启用账号'
      },
      disable: {
        title: '停用用户账号',
        description: `确定停用“${user.account}”吗？这将立即撤销其会话和未使用的授权码。`,
        confirmLabel: '停用账号',
        destructive: true
      },
      'reset-password': {
        title: '重置用户密码',
        description: `确定重置“${user.account}”的密码吗？现有会话将被撤销，并生成一次性临时密码。`,
        confirmLabel: '重置密码',
        destructive: true
      }
    }
    if (!(await confirm(confirmations[action]))) return

    setWorking(true)
    setErrorMessage('')
    setCredential('')
    setCopyMessage('')
    try {
      const csrfToken = await fetchCsrfToken()
      const response = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}/${action}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': csrfToken }
      })
      if (!response.ok) {
        setErrorMessage((await readApiError(response)).message)
        return
      }
      if (action === 'reset-password') {
        const payload = (await response.json()) as {
          data: { temporaryPassword: string }
        }
        setCredential(payload.data.temporaryPassword)
        setCredentialUser(user.account)
      }
      await loadUsers()
      if (action !== 'reset-password') {
        showToast(action === 'disable' ? '用户账号已停用。' : '用户账号已启用。')
      }
    } catch {
      setErrorMessage('操作失败，请检查网络后重试。')
    } finally {
      setWorking(false)
    }
  }

  function startEdit(user: UserSummary) {
    setSelectedUser(user)
    setEditName(user.name)
    setEditEmail(user.email ?? '')
    setEditIsAdmin(user.isAdmin)
    setEditError('')
  }

  async function cancelEdit() {
    if (!selectedUser) return
    const changed =
      editName !== selectedUser.name ||
      editEmail !== (selectedUser.email ?? '') ||
      editIsAdmin !== selectedUser.isAdmin
    if (
      !changed ||
      (await confirm({
        title: '放弃用户修改',
        description: `“${selectedUser.account}”的资料尚未保存，关闭后修改将丢失。`,
        confirmLabel: '放弃修改',
        destructive: true
      }))
    ) {
      setSelectedUser(null)
    }
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedUser || working) return
    setWorking(true)
    setEditError('')
    try {
      const csrfToken = await fetchCsrfToken()
      const response = await fetch(`/api/admin/users/${encodeURIComponent(selectedUser.id)}`, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({
          name: editName,
          email: editEmail,
          isAdmin: editIsAdmin
        })
      })
      if (!response.ok) {
        const apiError = await readApiError(response)
        setEditError(apiError.message)
        return
      }
      setSelectedUser(null)
      await loadUsers()
      showToast('用户资料已保存。')
    } catch {
      setEditError('保存失败，请检查网络后重试。')
    } finally {
      setWorking(false)
    }
  }

  async function copyCredential() {
    try {
      await navigator.clipboard.writeText(credential)
      setCopyMessage('已复制到剪贴板。')
    } catch {
      setCopyMessage('复制失败，请手动安全转交此临时密码。')
    }
  }

  return (
    <PageShell
      eyebrow="管理后台"
      title="用户管理"
      description="管理员可创建、编辑、启用或停用员工账号，并重置登录密码。"
    >
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <form className="flex flex-wrap gap-2" onSubmit={search}>
            <label className="sr-only" htmlFor="user-query">
              搜索账号或姓名
            </label>
            <input
              className="border-border h-10 w-64 rounded-lg border bg-white px-3 text-sm"
              id="user-query"
              maxLength={200}
              placeholder="搜索账号或姓名"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
            />
            <button
              className="border-border h-10 rounded-lg border bg-white px-4 text-sm hover:bg-slate-50"
              type="submit"
            >
              搜索
            </button>
            <button
              className="border-border h-10 rounded-lg border bg-white px-3 text-sm text-slate-600 hover:bg-slate-50"
              onClick={() => {
                setQueryInput('')
                setQuery('')
                setPagination((current) => ({ ...current, page: 1 }))
              }}
              type="button"
            >
              清除
            </button>
            <label className="sr-only" htmlFor="user-status">
              按状态筛选
            </label>
            <select
              className="border-border h-10 rounded-lg border bg-white px-3 text-sm"
              id="user-status"
              value={status}
              onChange={(event) => changeStatus(event.target.value)}
            >
              <option value="">全部状态</option>
              <option value="enabled">启用</option>
              <option value="disabled">停用</option>
            </select>
          </form>
          <div className="flex gap-2">
            <Link
              className="border-border rounded-lg border bg-white px-4 py-2.5 text-sm hover:bg-slate-50"
              href="/admin/users/import"
            >
              批量导入
            </Link>
            <Link
              className="bg-primary rounded-lg px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
              href="/admin/users/new"
            >
              新建用户
            </Link>
          </div>
        </div>

        {errorMessage && (
          <div
            aria-live="polite"
            className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            role="alert"
          >
            <span>{errorMessage}</span>
            <button
              className="font-medium underline"
              onClick={() => void loadUsers()}
              type="button"
            >
              重试
            </button>
          </div>
        )}

        <div className="border-border overflow-x-auto rounded-xl border bg-white">
          <table aria-busy={loading} className="w-full min-w-[980px] text-left text-sm">
            <thead className="text-muted bg-slate-50 text-xs">
              <tr>
                <th className="px-4 py-3 font-medium">账号 / 姓名</th>
                <th className="px-4 py-3 font-medium">邮箱</th>
                <th className="px-4 py-3 font-medium">状态</th>
                <th className="px-4 py-3 font-medium">权限与密码</th>
                <th className="px-4 py-3 font-medium">创建时间</th>
                <th className="px-4 py-3 font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {loading ? (
                <TableLoadingRows columns={6} label="正在加载用户…" />
              ) : users.length === 0 ? (
                <tr>
                  <td className="text-muted px-4 py-10 text-center" colSpan={6}>
                    <p>暂无用户记录。</p>
                    <Link
                      className="text-primary mt-2 inline-block underline"
                      href="/admin/users/new"
                    >
                      新建用户
                    </Link>
                  </td>
                </tr>
              ) : (
                users.map((user) => (
                  <tr key={user.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium">{user.account}</p>
                      <p className="text-muted mt-1 text-xs">{user.name}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{user.email || '—'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          user.status === 'enabled'
                            ? 'rounded-full bg-green-50 px-2.5 py-1 text-xs text-green-700'
                            : 'rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600'
                        }
                      >
                        {user.status === 'enabled' ? '启用' : '停用'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <p>{user.isAdmin ? '管理员' : '员工'}</p>
                      <p className="mt-1">
                        {user.mustChangePassword ? '需首次改密' : '密码已设置'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {new Date(user.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        <button
                          className="text-primary hover:underline"
                          onClick={() => startEdit(user)}
                          type="button"
                        >
                          编辑
                        </button>
                        <button
                          className="text-primary hover:underline disabled:opacity-50"
                          disabled={working}
                          onClick={() =>
                            void mutateUser(user, user.status === 'enabled' ? 'disable' : 'enable')
                          }
                          type="button"
                        >
                          {user.status === 'enabled' ? '停用' : '启用'}
                        </button>
                        <button
                          className="text-primary hover:underline disabled:opacity-50"
                          disabled={working}
                          onClick={() => void mutateUser(user, 'reset-password')}
                          type="button"
                        >
                          重置密码
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
          <span>共 {pagination.total} 个用户</span>
          <div className="flex items-center gap-3">
            <label htmlFor="page-size">每页</label>
            <select
              className="border-border h-9 rounded-lg border bg-white px-2"
              id="page-size"
              value={pagination.pageSize}
              onChange={(event) =>
                setPagination({
                  page: 1,
                  pageSize: Number(event.target.value),
                  total: pagination.total,
                  totalPages: pagination.totalPages
                })
              }
            >
              {[20, 50, 100].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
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

      {selectedUser && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/40 p-4">
          <form
            aria-labelledby="edit-user-title"
            className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl"
            onSubmit={saveEdit}
            role="dialog"
            aria-modal="true"
          >
            <h2 className="text-xl font-semibold" id="edit-user-title">
              编辑用户
            </h2>
            <p className="text-muted text-sm">账号：{selectedUser.account}（创建后不可修改）</p>
            <label className="block text-sm font-medium">
              姓名
              <input
                className="border-border mt-2 h-10 w-full rounded-lg border px-3"
                maxLength={100}
                required
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
              />
            </label>
            <label className="block text-sm font-medium">
              邮箱
              <input
                className="border-border mt-2 h-10 w-full rounded-lg border px-3"
                maxLength={254}
                type="email"
                value={editEmail}
                onChange={(event) => setEditEmail(event.target.value)}
              />
            </label>
            <label className="flex items-start gap-3 text-sm">
              <input
                checked={editIsAdmin}
                onChange={(event) => setEditIsAdmin(event.target.checked)}
                type="checkbox"
              />
              <span>
                <span className="font-medium">管理员</span>
                <span className="text-muted mt-1 block text-xs">
                  管理员可管理用户、OIDC 应用和审计记录。
                </span>
              </span>
            </label>
            {editError && (
              <p className="text-sm text-red-700" role="alert">
                {editError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                className="border-border rounded-lg border px-4 py-2 text-sm"
                disabled={working}
                onClick={() => void cancelEdit()}
                type="button"
              >
                取消
              </button>
              <button
                className="bg-primary rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                disabled={working}
                type="submit"
              >
                {working ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </div>
      )}

      {credential && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 p-4">
          <section
            aria-labelledby="credential-title"
            className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl"
            role="dialog"
            aria-modal="true"
          >
            <h2 className="text-xl font-semibold" id="credential-title">
              一次性临时密码
            </h2>
            <p className="text-muted text-sm">
              账号 {credentialUser}{' '}
              已要求首次登录后修改密码。请立即安全转交；关闭后此密码不会再次显示。
            </p>
            <output className="block rounded-lg bg-slate-50 p-4 font-mono text-sm break-all select-all">
              {credential}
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
                复制
              </button>
              <button
                className="bg-primary rounded-lg px-4 py-2 text-sm font-medium text-white"
                onClick={() => {
                  setCredential('')
                  setCredentialUser('')
                  setCopyMessage('')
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
      {toastElement}
    </PageShell>
  )
}

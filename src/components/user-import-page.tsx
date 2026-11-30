'use client'

import Link from 'next/link'
import { ChangeEvent, DragEvent, useEffect, useRef, useState } from 'react'

import { useConfirmation } from '@/components/confirm-dialog'
import { PageShell } from '@/components/page-shell'
import { fetchCsrfToken, readApiError } from '@/lib/auth-client'

type ImportRow = {
  line: number
  account: string
  name: string
  email: string
  isAdmin: boolean
  valid: boolean
  errors: string[]
  errorCode: string
}

type Validation = {
  batchId: string
  rows: ImportRow[]
  validCount: number
  invalidCount: number
  expiresAt: string
}

type ImportResult = {
  createdCount: number
  failedCount: number
  results: Array<{
    line: number
    account: string
    outcome: 'success' | 'failure'
    reason?: string
  }>
  credentialsDownloadToken?: string
  errorsDownloadToken?: string
  expiresAt?: string
}

const MAX_FILE_BYTES = 5 * 1024 * 1024

export default function ImportUsersPage() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [validation, setValidation] = useState<Validation | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [dragging, setDragging] = useState(false)
  const [remainingSeconds, setRemainingSeconds] = useState(0)
  const [credentialsState, setCredentialsState] = useState<'ready' | 'downloaded' | 'expired'>(
    'ready'
  )
  const [errorsState, setErrorsState] = useState<'ready' | 'downloaded' | 'expired'>('ready')
  const { confirm, dialog } = useConfirmation()

  useEffect(() => {
    if (!result?.expiresAt) return
    const updateRemaining = () => {
      const seconds = Math.max(
        0,
        Math.ceil((new Date(result.expiresAt!).getTime() - Date.now()) / 1000)
      )
      setRemainingSeconds(seconds)
      if (seconds === 0) {
        setCredentialsState((state) => (state === 'ready' ? 'expired' : state))
        setErrorsState((state) => (state === 'ready' ? 'expired' : state))
      }
    }
    updateRemaining()
    const timer = window.setInterval(updateRemaining, 1000)
    return () => window.clearInterval(timer)
  }, [result?.expiresAt])

  function chooseFile(nextFile: File | undefined) {
    setErrorMessage('')
    setValidation(null)
    setResult(null)
    setFile(null)
    if (!nextFile) return
    if (!nextFile.name.toLowerCase().endsWith('.csv')) {
      setErrorMessage('请选择 CSV 文件。')
      return
    }
    if (nextFile.size > MAX_FILE_BYTES) {
      setErrorMessage('CSV 文件不能超过 5 MiB。')
      return
    }
    setFile(nextFile)
  }

  function fileChanged(event: ChangeEvent<HTMLInputElement>) {
    chooseFile(event.target.files?.[0])
    event.target.value = ''
  }

  function dropFile(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    chooseFile(event.dataTransfer.files[0])
  }

  async function downloadTemplate() {
    setErrorMessage('')
    try {
      const response = await fetch('/api/admin/users/import/template', {
        credentials: 'same-origin'
      })
      if (!response.ok) {
        setErrorMessage((await readApiError(response)).message)
        return
      }
      const blobUrl = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = 'users-template.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
    } catch {
      setErrorMessage('模板下载失败，请稍后重试。')
    }
  }

  async function validateFile() {
    if (!file || loading) return
    setLoading(true)
    setErrorMessage('')
    try {
      const csrfToken = await fetchCsrfToken()
      const body = new FormData()
      body.append('file', file)
      const response = await fetch('/api/admin/users/import/validate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': csrfToken },
        body
      })
      if (!response.ok) {
        setErrorMessage((await readApiError(response)).message)
        return
      }
      const payload = (await response.json()) as { data: Validation }
      setValidation(payload.data)
    } catch {
      setErrorMessage('文件校验失败，请检查网络后重试。')
    } finally {
      setLoading(false)
    }
  }

  async function commitImport() {
    if (!validation || validation.validCount === 0 || loading) return
    if (
      !(await confirm({
        title: '确认导入用户',
        description: `将导入 ${validation.validCount} 条有效记录；${validation.invalidCount} 条无效记录不会创建。导入后会生成一次性临时凭证。`,
        confirmLabel: '导入有效记录'
      }))
    )
      return
    setLoading(true)
    setErrorMessage('')
    try {
      const csrfToken = await fetchCsrfToken()
      const response = await fetch('/api/admin/users/import/commit', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({ batchId: validation.batchId })
      })
      if (!response.ok) {
        setErrorMessage((await readApiError(response)).message)
        return
      }
      const payload = (await response.json()) as { data: ImportResult }
      setResult(payload.data)
      setCredentialsState(payload.data.credentialsDownloadToken ? 'ready' : 'downloaded')
      setErrorsState(payload.data.errorsDownloadToken ? 'ready' : 'downloaded')
    } catch {
      setErrorMessage('导入失败，请检查网络后重试。')
    } finally {
      setLoading(false)
    }
  }

  async function downloadArtifact(kind: 'credentials' | 'errors') {
    if (!result) return
    const token =
      kind === 'credentials' ? result.credentialsDownloadToken : result.errorsDownloadToken
    const state = kind === 'credentials' ? credentialsState : errorsState
    if (!token || state !== 'ready') return
    setErrorMessage('')
    try {
      const response = await fetch(
        `/api/admin/users/import/${encodeURIComponent(validation?.batchId ?? '')}/${kind}.csv`,
        {
          credentials: 'same-origin',
          headers: { 'X-Download-Token': token }
        }
      )
      if (!response.ok) {
        const apiError = await readApiError(response)
        setErrorMessage(
          apiError.code === 'DOWNLOAD_TOKEN_INVALID'
            ? '下载凭证已失效，请通过重置密码重新交付临时凭证。'
            : apiError.message
        )
        if (apiError.code === 'DOWNLOAD_TOKEN_INVALID') {
          if (kind === 'credentials') setCredentialsState('expired')
          else setErrorsState('expired')
        }
        return
      }
      const blobUrl = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = kind === 'credentials' ? 'user-credentials.csv' : 'user-import-errors.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
      if (kind === 'credentials') {
        setCredentialsState('downloaded')
      } else {
        setErrorsState('downloaded')
      }
    } catch {
      setErrorMessage('下载失败，请稍后重试。')
    }
  }

  const hasResult = result !== null

  return (
    <PageShell
      eyebrow="用户管理"
      title="批量导入用户"
      description="上传 UTF-8 CSV，预览逐行校验结果后再确认导入。最多 5,000 条数据，文件最大 5 MiB。"
    >
      <section className="space-y-6">
        <div className="border-border rounded-xl border bg-white p-5">
          <h2 className="font-semibold">1. 准备文件</h2>
          <p className="text-muted mt-2 text-sm">
            CSV 编码为 UTF-8，首行列名必须为 account,name,email,is_admin。管理员标记支持
            true/false、1/0、yes/no。
          </p>
          <button
            className="text-primary mt-3 text-sm font-medium underline"
            onClick={() => void downloadTemplate()}
            type="button"
          >
            下载 CSV 模板
          </button>
        </div>

        {!hasResult && (
          <div className="border-border rounded-xl border bg-white p-5">
            <h2 className="font-semibold">2. 选择文件</h2>
            <input
              accept=".csv,text/csv"
              className="sr-only"
              onChange={fileChanged}
              ref={inputRef}
              type="file"
            />
            {!file ? (
              <div
                className={`mt-4 rounded-xl border-2 border-dashed p-8 text-center ${dragging ? 'border-primary bg-blue-50' : 'border-border'}`}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={dropFile}
              >
                <p className="text-muted text-sm">将 CSV 拖放到此处，或选择文件</p>
                <button
                  className="border-border mt-3 rounded-lg border px-4 py-2 text-sm"
                  onClick={() => inputRef.current?.click()}
                  type="button"
                >
                  选择 CSV 文件
                </button>
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-4 text-sm">
                <span>
                  {file.name} · {(file.size / 1024).toFixed(1)} KiB
                </span>
                <button
                  className="text-red-700 underline"
                  onClick={() => {
                    setFile(null)
                    setValidation(null)
                  }}
                  type="button"
                >
                  移除文件
                </button>
              </div>
            )}
            {file && (
              <button
                className="bg-primary mt-4 rounded-lg px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
                disabled={loading}
                onClick={() => void validateFile()}
                type="button"
              >
                {loading ? '正在校验…' : '校验文件'}
              </button>
            )}
          </div>
        )}

        {validation && !hasResult && (
          <div className="border-border space-y-4 rounded-xl border bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold">3. 校验预览</h2>
                <p className="text-muted mt-1 text-sm">
                  有效 {validation.validCount} 条 · 无效 {validation.invalidCount} 条
                </p>
              </div>
              <button
                className="bg-primary rounded-lg px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
                disabled={loading || validation.validCount === 0}
                onClick={() => void commitImport()}
                type="button"
              >
                {loading ? '正在导入…' : '导入有效记录'}
              </button>
            </div>
            <div className="border-border max-h-[32rem] overflow-auto rounded-lg border">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead className="text-muted sticky top-0 bg-slate-50 text-xs">
                  <tr>
                    {['行号', '账号', '姓名', '邮箱', '管理员', '校验结果'].map((item) => (
                      <th className="px-3 py-2 font-medium" key={item}>
                        {item}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {validation.rows.map((row) => (
                    <tr className={row.valid ? '' : 'bg-red-50'} key={`${row.line}-${row.account}`}>
                      <td className="px-3 py-2">{row.line}</td>
                      <td className="px-3 py-2">{row.account}</td>
                      <td className="px-3 py-2">{row.name}</td>
                      <td className="px-3 py-2">{row.email || '—'}</td>
                      <td className="px-3 py-2">{row.isAdmin ? '是' : '否'}</td>
                      <td className="max-w-md px-3 py-2">
                        {row.valid ? (
                          <span className="text-green-700">有效</span>
                        ) : (
                          <span className="text-red-700">{row.errors.join(' ')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {result && (
          <div className="border-border space-y-5 rounded-xl border bg-white p-5">
            <div>
              <h2 className="font-semibold">4. 导入结果</h2>
              <p className="text-muted mt-2 text-sm">
                成功新增 {result.createdCount} 条，失败 {result.failedCount} 条。
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              {result.credentialsDownloadToken && (
                <button
                  className="bg-primary rounded-lg px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
                  disabled={credentialsState !== 'ready'}
                  onClick={() => void downloadArtifact('credentials')}
                  type="button"
                >
                  {credentialsState === 'ready'
                    ? '下载临时凭证 CSV'
                    : credentialsState === 'expired'
                      ? '凭证已过期'
                      : '已下载凭证'}
                </button>
              )}
              {result.errorsDownloadToken && (
                <button
                  className="border-border rounded-lg border px-4 py-2.5 text-sm disabled:opacity-50"
                  disabled={errorsState !== 'ready'}
                  onClick={() => void downloadArtifact('errors')}
                  type="button"
                >
                  {errorsState === 'ready'
                    ? '下载错误报告 CSV'
                    : errorsState === 'expired'
                      ? '报告已过期'
                      : '已下载报告'}
                </button>
              )}
              {(result.credentialsDownloadToken || result.errorsDownloadToken) && (
                <span className="text-muted self-center text-sm">
                  {remainingSeconds > 0
                    ? `下载凭证剩余 ${Math.floor(remainingSeconds / 60)} 分 ${remainingSeconds % 60} 秒（有效期 10 分钟）`
                    : '下载凭证已过期；临时密码请通过重置密码重新交付。'}
                </span>
              )}
            </div>
            <div className="border-border max-h-80 overflow-auto rounded-lg border">
              <table className="w-full text-left text-sm">
                <thead className="text-muted bg-slate-50 text-xs">
                  <tr>
                    <th className="px-3 py-2">行号</th>
                    <th className="px-3 py-2">账号</th>
                    <th className="px-3 py-2">结果</th>
                    <th className="px-3 py-2">说明</th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {result.results.map((row) => (
                    <tr key={`${row.line}-${row.account}`}>
                      <td className="px-3 py-2">{row.line}</td>
                      <td className="px-3 py-2">{row.account}</td>
                      <td className="px-3 py-2">{row.outcome === 'success' ? '成功' : '失败'}</td>
                      <td className="px-3 py-2">
                        {row.reason ?? '账号已创建，首次登录需修改密码。'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Link
              className="border-border inline-block rounded-lg border px-4 py-2.5 text-sm"
              href="/admin/users"
            >
              返回用户列表
            </Link>
          </div>
        )}

        {errorMessage && (
          <p
            aria-live="polite"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            role="alert"
          >
            {errorMessage}
          </p>
        )}
      </section>
      {dialog}
    </PageShell>
  )
}

'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'

import { demoApps, type DemoAppSlug } from '@/lib/demo-apps'

type Discovery = {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  userinfo_endpoint: string
  jwks_uri: string
  end_session_endpoint: string
}

type Identity = {
  sub: string
  name?: string
  preferred_username?: string
  email?: string
}

type IdClaims = {
  iss?: string
  sub?: string
  aud?: string | string[]
  exp?: number
  iat?: number
  nonce?: string
}

type TokenResponse = {
  access_token?: string
  id_token?: string
  error?: string
  error_description?: string
}

type PendingLogin = {
  state: string
  nonce: string
  verifier: string
}

type Phase = 'loading' | 'authenticating' | 'ready' | 'logged_out' | 'error'

const tokenExchanges = new Map<string, Promise<TokenResponse>>()
const loginRedirects = new Map<string, Promise<void>>()

function randomBase64Url(byteLength: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function decodeBase64Url(value: string) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  return atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
}

function decodeJson<T>(value: string): T {
  return JSON.parse(decodeBase64Url(value)) as T
}

async function verifyIdToken(token: string, discovery: Discovery, clientId: string, nonce: string) {
  const parts = token.split('.')
  if (parts.length !== 3) throw new Error('ID Token 格式无效。')
  const header = decodeJson<{ alg?: string; kid?: string }>(parts[0])
  const claims = decodeJson<IdClaims>(parts[1])
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('ID Token 签名算法或密钥标识无效。')
  }

  const jwksResponse = await fetch(discovery.jwks_uri, { cache: 'no-store' })
  if (!jwksResponse.ok) throw new Error('无法读取身份服务的公钥。')
  const jwks = (await jwksResponse.json()) as {
    keys: Array<JsonWebKey & { kid?: string }>
  }
  const jwk = jwks.keys.find((key) => key.kid === header.kid)
  if (!jwk) throw new Error('ID Token 使用了未知签名密钥。')
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  )
  const signature = Uint8Array.from(decodeBase64Url(parts[2]), (char) => char.charCodeAt(0))
  const verified = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    signature,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  )
  const audienceMatches =
    claims.aud === clientId || (Array.isArray(claims.aud) && claims.aud.includes(clientId))
  if (
    !verified ||
    claims.iss !== discovery.issuer ||
    !audienceMatches ||
    typeof claims.sub !== 'string' ||
    typeof claims.exp !== 'number' ||
    claims.exp <= Math.floor(Date.now() / 1000) ||
    claims.nonce !== nonce
  ) {
    throw new Error('ID Token 签名或声明校验失败。')
  }
  return claims
}

function exchangeCodeOnce(
  code: string,
  clientId: string,
  redirectUri: string,
  verifier: string,
  tokenEndpoint: string
) {
  const key = `${clientId}:${code}`
  const existing = tokenExchanges.get(key)
  if (existing) return existing

  const exchange = fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier
    })
  })
    .then(async (response) => ({
      ok: response.ok,
      payload: (await response.json()) as TokenResponse
    }))
    .then(({ ok, payload }) => {
      if (!ok || !payload.access_token || !payload.id_token) {
        throw new Error(payload.error_description ?? '令牌交换失败。')
      }
      return payload
    })
  tokenExchanges.set(key, exchange)
  window.setTimeout(() => tokenExchanges.delete(key), 60_000)
  return exchange
}

function startLoginOnce(slug: DemoAppSlug, application: (typeof demoApps)[DemoAppSlug]) {
  const key = `${application.clientId}:${slug}`
  const existing = loginRedirects.get(key)
  if (existing) return existing

  const login = (async () => {
    const discoveryResponse = await fetch('/.well-known/openid-configuration', {
      cache: 'no-store'
    })
    if (!discoveryResponse.ok) throw new Error('无法连接 OIDC 身份服务。')
    const discovery = (await discoveryResponse.json()) as Discovery
    const redirectUri = `${window.location.origin}/demo-apps/${slug}`
    const state = randomBase64Url(32)
    const nonce = randomBase64Url(32)
    const verifier = randomBase64Url(32)
    const challengeBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
    const challenge = btoa(String.fromCharCode(...new Uint8Array(challengeBytes)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '')
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: application.clientId,
      redirect_uri: redirectUri,
      scope: 'openid profile email',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256'
    })
    sessionStorage.setItem(
      `demo-oidc-login:${slug}`,
      JSON.stringify({ state, nonce, verifier } satisfies PendingLogin)
    )
    window.open(`${discovery.authorization_endpoint}?${params}`, '_self')
  })()
  loginRedirects.set(key, login)
  void login.catch(() => loginRedirects.delete(key))
  window.setTimeout(() => loginRedirects.delete(key), 60_000)
  return login
}

export function DemoOidcApp({ slug }: { slug: DemoAppSlug }) {
  const application = demoApps[slug]
  const [phase, setPhase] = useState<Phase>('loading')
  const [identity, setIdentity] = useState<Identity | null>(null)
  const [claims, setClaims] = useState<IdClaims | null>(null)
  const [issuer, setIssuer] = useState('')
  const [accessToken, setAccessToken] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const fetchIdentity = useCallback(async (accessToken: string) => {
    const response = await fetch('/oidc/userinfo', {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${accessToken}` }
    })
    const payload = (await response.json()) as Identity & {
      error?: string
      error_description?: string
    }
    if (!response.ok || !payload.sub) {
      throw new Error(payload.error_description ?? '读取用户资料失败。')
    }
    return payload
  }, [])

  useEffect(() => {
    let active = true
    const storageKey = `demo-oidc-login:${slug}`
    const logoutStateKey = `demo-oidc-logout:${slug}`

    async function startLogin() {
      setPhase('authenticating')
      await startLoginOnce(slug, application)
    }

    async function handleCallback() {
      const params = new URLSearchParams(window.location.search)
      if (params.get('logged_out') === '1') {
        const returnedState = params.get('state')
        const expectedState = sessionStorage.getItem(logoutStateKey)
        if (!expectedState || returnedState !== expectedState) {
          throw new Error('登出 state 校验失败。')
        }
        if (active) setPhase('logged_out')
        return
      }

      const code = params.get('code')
      const returnedState = params.get('state')
      const providerError = params.get('error')
      if (!code && !providerError) {
        await startLogin()
        return
      }

      const pendingText = sessionStorage.getItem(storageKey)
      if (!pendingText) throw new Error('登录事务已失效，请重新打开应用。')
      const pending = JSON.parse(pendingText) as PendingLogin
      if (!returnedState || returnedState !== pending.state) {
        throw new Error('OIDC state 校验失败，请重新发起登录。')
      }
      if (providerError) {
        throw new Error(params.get('error_description') ?? providerError)
      }
      if (!code) throw new Error('身份服务未返回授权码。')

      const discoveryResponse = await fetch('/.well-known/openid-configuration', {
        cache: 'no-store'
      })
      if (!discoveryResponse.ok) throw new Error('无法读取 OIDC 服务配置。')
      const discovery = (await discoveryResponse.json()) as Discovery
      const redirectUri = `${window.location.origin}/demo-apps/${slug}`
      const tokenPayload = await exchangeCodeOnce(
        code,
        application.clientId,
        redirectUri,
        pending.verifier,
        discovery.token_endpoint
      )
      if (!tokenPayload.id_token || !tokenPayload.access_token) {
        throw new Error('身份服务未返回有效令牌。')
      }
      const verifiedClaims = await verifyIdToken(
        tokenPayload.id_token,
        discovery,
        application.clientId,
        pending.nonce
      )
      const user = await fetchIdentity(tokenPayload.access_token)
      if (user.sub !== verifiedClaims.sub) {
        throw new Error('ID Token 与 UserInfo 的用户标识不一致。')
      }
      sessionStorage.removeItem(storageKey)
      if (!active) return
      setIdentity(user)
      setClaims(verifiedClaims)
      setIssuer(discovery.issuer)
      setAccessToken(tokenPayload.access_token)
      setPhase('ready')
      window.history.replaceState({}, '', window.location.pathname)
    }

    void handleCallback().catch((error: unknown) => {
      if (!active) return
      setErrorMessage(error instanceof Error ? error.message : 'OIDC 登录失败。')
      setPhase('error')
    })
    return () => {
      active = false
    }
  }, [application, fetchIdentity, slug])

  async function refreshIdentity() {
    setRefreshing(true)
    setErrorMessage('')
    try {
      if (!accessToken) throw new Error('本地演示令牌已过期，请重新登录。')
      setIdentity(await fetchIdentity(accessToken))
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '刷新身份信息失败。')
    } finally {
      setRefreshing(false)
    }
  }

  async function logout() {
    try {
      const response = await fetch('/.well-known/openid-configuration', {
        cache: 'no-store'
      })
      if (!response.ok) throw new Error('无法连接身份服务。')
      const discovery = (await response.json()) as Discovery
      const state = randomBase64Url(32)
      sessionStorage.setItem(`demo-oidc-logout:${slug}`, state)
      sessionStorage.removeItem(`demo-oidc-login:${slug}`)
      sessionStorage.removeItem(`demo-oidc-access:${slug}`)
      const redirectUri = `${window.location.origin}/demo-apps/${slug}?logged_out=1`
      const url = new URL(discovery.end_session_endpoint)
      url.searchParams.set('post_logout_redirect_uri', redirectUri)
      url.searchParams.set('state', state)
      window.location.assign(url.toString())
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '登出失败。')
    }
  }

  if (phase === 'loading' || phase === 'authenticating') {
    return (
      <main className="flex min-h-screen items-center justify-center px-6">
        <p aria-live="polite" className="text-sm text-slate-600" role="status">
          {phase === 'loading' ? '正在启动演示应用…' : '正在连接统一身份认证…'}
        </p>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <header className={`bg-gradient-to-r ${application.accent} text-white`}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-6">
          <div>
            <p className="text-xs font-medium text-white/75">本地 OIDC 演示应用</p>
            <h1 className="mt-1 text-2xl font-semibold">{application.name}</h1>
          </div>
          <Link
            className="rounded-lg border border-white/40 px-4 py-2 text-sm hover:bg-white/10"
            href="/apps"
          >
            返回应用门户
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {phase === 'logged_out' ? (
          <section className="border-border rounded-2xl border bg-white p-8">
            <h2 className="text-xl font-semibold">已从统一身份认证登出</h2>
            <p className="text-muted mt-2 text-sm">
              应用本地演示会话已清除。再次打开应用会重新发起 OIDC 登录。
            </p>
            <Link
              className="bg-primary mt-5 inline-flex rounded-lg px-4 py-2 text-sm font-medium text-white"
              href="/apps"
            >
              返回应用门户
            </Link>
          </section>
        ) : phase === 'error' ? (
          <section className="rounded-2xl border border-red-200 bg-white p-8">
            <h2 className="text-xl font-semibold">认证流程未完成</h2>
            <p className="mt-3 text-sm text-red-700" role="alert">
              {errorMessage}
            </p>
            <button
              className="bg-primary mt-5 rounded-lg px-4 py-2 text-sm font-medium text-white"
              onClick={() => window.location.reload()}
              type="button"
            >
              重新登录
            </button>
          </section>
        ) : (
          <>
            <section className="border-border flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-white p-6 shadow-sm">
              <div>
                <p className="text-muted text-sm">当前登录身份</p>
                <h2 className="mt-1 text-xl font-semibold">
                  {identity?.name ?? identity?.preferred_username}
                </h2>
                <p className="text-muted mt-1 text-sm">
                  {identity?.preferred_username}
                  {identity?.email ? ` · ${identity.email}` : ''}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  className="border-border rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
                  disabled={refreshing}
                  onClick={() => void refreshIdentity()}
                  type="button"
                >
                  {refreshing ? '刷新中…' : '刷新 UserInfo'}
                </button>
                <button
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white"
                  onClick={() => void logout()}
                  type="button"
                >
                  OIDC 登出
                </button>
              </div>
            </section>

            {errorMessage && (
              <p
                className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                role="alert"
              >
                {errorMessage}
              </p>
            )}

            <section className="grid gap-4 md:grid-cols-3">
              {application.modules.map((module, index) => (
                <article
                  className="border-border rounded-2xl border bg-white p-5 shadow-sm"
                  key={module}
                >
                  <p className="text-primary text-xs font-medium">业务模块 0{index + 1}</p>
                  <h3 className="mt-3 text-lg font-semibold">{module}</h3>
                  <p className="text-muted mt-2 text-sm leading-6">
                    {application.description}。此处为演示数据，可用于查看 SSO 跳转后的应用工作区。
                  </p>
                  <div className="mt-5 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${application.accent}`}
                      style={{ width: `${78 - index * 17}%` }}
                    />
                  </div>
                  <p className="text-muted mt-2 text-xs">演示进度 · {78 - index * 17}%</p>
                </article>
              ))}
            </section>

            <section className="border-border rounded-2xl border bg-white p-6">
              <h2 className="font-semibold">OIDC 登录信息</h2>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-[150px_1fr]">
                <dt className="text-muted">身份服务 Issuer</dt>
                <dd className="font-mono text-xs break-all">{issuer}</dd>
                <dt className="text-muted">Client ID</dt>
                <dd className="font-mono text-xs break-all">{application.clientId}</dd>
                <dt className="text-muted">Subject</dt>
                <dd className="font-mono text-xs break-all">{identity?.sub}</dd>
                <dt className="text-muted">ID Token 有效期</dt>
                <dd>{claims?.exp ? new Date(claims.exp * 1000).toLocaleString() : '—'}</dd>
                <dt className="text-muted">安全校验</dt>
                <dd className="text-green-700">
                  state、PKCE、nonce、RS256 签名及 UserInfo Subject 均已验证
                </dd>
              </dl>
            </section>
          </>
        )}
      </div>
    </main>
  )
}

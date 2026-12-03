import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    agentUpgrade: 'security'
  },
  async rewrites() {
    const apiOrigin = process.env.WEB_API_ORIGIN ?? 'http://127.0.0.1:3060'

    return [
      // 服务端（melon_sso_server）路由没有 /api 前缀，
      // 这里代理时剥掉：/api/auth/login → ${apiOrigin}/auth/login
      { source: '/api/:path*', destination: `${apiOrigin}/:path*` },
      { source: '/oidc/:path*', destination: `${apiOrigin}/oidc/:path*` },
      {
        source: '/.well-known/:path*',
        destination: `${apiOrigin}/.well-known/:path*`
      }
    ]
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css'
      }
    }
  }
}

export default nextConfig

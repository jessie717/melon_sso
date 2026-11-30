import type { ReactNode } from 'react'

export function PageShell({
  eyebrow,
  title,
  description,
  children
}: {
  eyebrow: string
  title: string
  description: string
  children?: ReactNode
}) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-6 py-10 md:px-10">
      <header className="mb-10">
        <p className="text-primary mb-3 text-sm font-semibold tracking-wide">{eyebrow}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="text-muted mt-3 max-w-2xl text-sm leading-6">{description}</p>
      </header>
      {children ?? (
        <section className="border-border bg-card rounded-2xl border p-8 shadow-sm">
          <p className="text-muted text-sm">此页面已纳入项目路由，功能将按需求文档逐步实现。</p>
        </section>
      )}
      <footer className="mt-auto pt-12 text-xs text-slate-400">云枢 IDP · 企业统一身份认证</footer>
    </main>
  )
}

import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "云枢 IDP | 企业统一身份认证",
  description: "企业统一身份认证服务与应用门户",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

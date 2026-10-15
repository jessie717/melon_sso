import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function HomePage() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-6 p-6">
      <div className="space-y-2 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Melon SSO</h1>
        <p className="text-muted-foreground">企业内部统一登录系统</p>
      </div>
      <div className="flex gap-3">
        <Button asChild>
          <Link href="/login">登录</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/apps">应用门户</Link>
        </Button>
      </div>
    </div>
  );
}

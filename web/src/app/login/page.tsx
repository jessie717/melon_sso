import { Suspense } from "react";
import LoginPage from "./login-client";

export default function Page() {
  return (
    <Suspense fallback={<div className="flex min-h-svh items-center justify-center">加载中...</div>}>
      <LoginPage />
    </Suspense>
  );
}

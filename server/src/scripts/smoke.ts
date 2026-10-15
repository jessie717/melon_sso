import { app } from "@/index";

async function request(path: string, init?: RequestInit) {
  const res = await app.handle(new Request(`http://127.0.0.1:3001${path}`, init));
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // keep text
  }
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: json ?? text };
}

async function main() {
  const live = await request("/health/live");
  console.log("LIVE", live.status, live.body);

  const ready = await request("/health/ready");
  console.log("READY", ready.status, ready.body);

  const root = await request("/");
  console.log("ROOT", root.status, root.body);

  const disc = await request("/.well-known/openid-configuration");
  console.log("DISC", disc.status, disc.body);

  const jwks = await request("/oidc/jwks");
  console.log("JWKS", jwks.status, jwks.body);

  const login = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      account: "admin",
      password: process.env.SMOKE_PASSWORD ?? "Rgx5DQppGkgS7aEd",
    }),
  });
  console.log("LOGIN", login.status, login.body);
  const setCookie = login.headers["set-cookie"] ?? "";
  const cookieMatch = /sso_session=([^;]+)/.exec(setCookie);
  const cookie = cookieMatch ? `sso_session=${cookieMatch[1]}` : "";
  console.log("COOKIE_SET", Boolean(cookie));

  const me = await request("/api/auth/me", { headers: { cookie } });
  console.log("ME", me.status, me.body);

  let finalCookie = cookie;
  if ((login.body as { data?: { mustChangePassword?: boolean } })?.data?.mustChangePassword) {
    const pw = await request("/api/auth/password/complete", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ newPassword: "Passw0rd123", confirmPassword: "Passw0rd123" }),
    });
    console.log("PW_COMPLETE", pw.status, pw.body);
    const pwCookie = /sso_session=([^;]+)/.exec(pw.headers["set-cookie"] ?? "");
    if (pwCookie) finalCookie = `sso_session=${pwCookie[1]}`;
  }

  const me2 = await request("/api/auth/me", { headers: { cookie: finalCookie } });
  console.log("ME2", me2.status, me2.body);

  const apps = await request("/api/apps/me", { headers: { cookie: finalCookie } });
  console.log("APPS", apps.status, apps.body);

  const users = await request("/api/admin/users", { headers: { cookie: finalCookie } });
  console.log("USERS", users.status, users.body);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

/**
 * End-to-end smoke via in-process backend handle + fetch to web when available.
 * Also exercises OIDC authorize flow with PKCE.
 */
import { createHash } from "node:crypto";
import { app } from "@/index";

function b64url(input: string): string {
  return createHash("sha256").update(input).digest("base64url");
}

async function req(path: string, init?: RequestInit) {
  const res = await app.handle(new Request(`http://127.0.0.1:3001${path}`, init));
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // csv or plain
  }
  return {
    status: res.status,
    setCookie: res.headers.get("set-cookie") ?? "",
    body,
    headers: Object.fromEntries(res.headers.entries()),
  };
}

async function main() {
  // 1) login
  const login = await req("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account: "admin", password: "Passw0rd123" }),
  });
  console.log("LOGIN", login.status, login.body);
  const cookie = /sso_session=([^;]+)/.exec(login.setCookie)?.[0] ?? "";
  if (!cookie) throw new Error("no session cookie");

  // 2) create OIDC client
  const client = await req("/api/admin/clients", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      name: "Demo App",
      launchUrl: "https://app.example.com",
      clientType: "confidential",
      redirectUris: ["https://app.example.com/callback"],
      postLogoutRedirectUris: ["https://app.example.com/"],
      allowedScopes: ["openid", "profile", "email"],
      enabled: true,
    }),
  });
  console.log("CREATE_CLIENT", client.status, client.body);
  const clientData = client.body as { data: { client: { clientId: string }; clientSecret: string } };
  const clientId = clientData.data.client.clientId;
  const clientSecret = clientData.data.clientSecret;

  // 3) authorize
  const verifier = "test-verifier-test-verifier-test-verifier-1234";
  const challenge = b64url(verifier);
  const authorize = await req(
    `/oidc/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
      "https://app.example.com/callback",
    )}&scope=openid%20profile&state=xyz&nonce=abc&code_challenge=${challenge}&code_challenge_method=S256`,
    { headers: { cookie } },
  );
  console.log("AUTHORIZE", authorize.status, authorize.headers.location ?? authorize.body);
  const location = authorize.headers.location ?? "";
  const code = new URL(location).searchParams.get("code");
  if (!code) throw new Error("no code issued: " + location);

  // 4) token
  const token = await req("/oidc/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: "https://app.example.com/callback",
      client_id: clientId,
      client_secret: clientSecret,
      code_verifier: verifier,
    }).toString(),
  });
  console.log("TOKEN", token.status, (token.body as { access_token?: string }).access_token ? "HAS_TOKEN" : token.body);

  // 5) userinfo
  const accessToken = (token.body as { access_token: string }).access_token;
  const userinfo = await req("/oidc/userinfo", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  console.log("USERINFO", userinfo.status, userinfo.body);

  // 6) create user
  const user = await req("/api/admin/users", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ account: "alice", name: "Alice", email: "alice@example.com", isAdmin: false }),
  });
  console.log("CREATE_USER", user.status, user.body);

  // 7) audit
  const audit = await req("/api/admin/audit-logs?pageSize=5", { headers: { cookie } });
  console.log("AUDIT", audit.status, (audit.body as { meta?: { total?: number } }).meta);

  console.log("SMOKE_OK");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("SMOKE_FAIL", err);
    process.exit(1);
  });

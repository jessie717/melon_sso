const base = process.env.TARGET ?? "http://127.0.0.1:3000";

async function main() {
  const health = await fetch(`${base}/health/live`);
  console.log("PROXY_HEALTH", health.status, await health.text());

  const policy = await fetch(`${base}/api/auth/password-policy`);
  console.log("PROXY_POLICY", policy.status, await policy.text());

  const me = await fetch(`${base}/api/auth/me`);
  console.log("PROXY_ME", me.status, await me.text());

  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account: "admin", password: "Passw0rd123" }),
  });
  console.log("PROXY_LOGIN", login.status, await login.text());
  console.log("SET_COOKIE", login.headers.get("set-cookie"));

  const direct = await fetch("http://127.0.0.1:3001/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account: "admin", password: "Passw0rd123" }),
  });
  console.log("DIRECT_LOGIN", direct.status, (await direct.text()).slice(0, 200));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

const port = Number(process.env.PORT ?? 3001);

async function main() {
  const live = await fetch(`http://127.0.0.1:${port}/health/live`);
  console.log("LIVE", live.status, await live.text());

  const root = await fetch(`http://127.0.0.1:${port}/`);
  console.log("ROOT", root.status, await root.text());

  const policy = await fetch(`http://127.0.0.1:${port}/api/auth/password-policy`);
  console.log("POLICY", policy.status, await policy.text());

  const login = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account: "admin", password: "Passw0rd123" }),
  });
  console.log("LOGIN", login.status, await login.text());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

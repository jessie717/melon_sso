function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) {
    throw new Error(`Environment variable ${name} must be an integer, got: ${raw}`);
  }
  return parsed;
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return raw === "true" || raw === "1";
}

export const config = {
  nodeEnv: env("NODE_ENV", "development"),
  isProduction: (process.env.NODE_ENV ?? "development") === "production",
  port: envInt("PORT", 3001),
  host: env("HOST", "127.0.0.1"),
  issuer: env("ISSUER", "http://127.0.0.1:3001"),

  databaseUrl: env("DATABASE_URL", "postgres://postgres:postgres@127.0.0.1:5432/melon_sso"),

  session: {
    cookieName: env("SESSION_COOKIE_NAME", "sso_session"),
    ttlSeconds: envInt("SESSION_TTL_SECONDS", 86400),
    idleTimeoutSeconds: envInt("SESSION_IDLE_TIMEOUT_SECONDS", 3600),
  },

  oidc: {
    authCodeTtlSeconds: envInt("AUTH_CODE_TTL_SECONDS", 60),
    accessTokenTtlSeconds: envInt("ACCESS_TOKEN_TTL_SECONDS", 3600),
    idTokenTtlSeconds: envInt("ID_TOKEN_TTL_SECONDS", 3600),
    jwtSigningPrivateKeyPath: env("JWT_SIGNING_PRIVATE_KEY_PATH", "./keys/rs256-private.pem"),
  },

  rateLimit: {
    perAccount: envInt("LOGIN_RATE_LIMIT_PER_ACCOUNT", 10),
    perIp: envInt("LOGIN_RATE_LIMIT_PER_IP", 30),
    windowSeconds: envInt("LOGIN_RATE_LIMIT_WINDOW_SECONDS", 300),
  },

  upload: {
    csvMaxBytes: envInt("CSV_MAX_BYTES", 5 * 1024 * 1024),
    csvMaxRows: envInt("CSV_MAX_ROWS", 5000),
    auditExportMaxRows: envInt("AUDIT_EXPORT_MAX_ROWS", 10000),
  },

  cookieSecure: envBool("COOKIE_SECURE", true),
} as const;

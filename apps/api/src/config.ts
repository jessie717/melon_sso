import { z } from "zod";

const integerSetting = (defaultValue: number, minimum = 1) =>
  z.coerce.number().int().min(minimum).default(defaultValue);

const environmentSchema = z
  .object({
    APP_ENV: z.enum(["local", "CI", "staging", "production"]).default("local"),
    PUBLIC_BASE_URL: z.string().url().default("http://localhost:3000"),
    OIDC_ISSUER: z.string().url().default("http://localhost:4000"),
    DATABASE_URL: z.string().min(1).optional(),
    TRUSTED_ORIGINS: z
      .string()
      .default("http://localhost:3000")
      .transform((value) => value.split(",").map((origin) => origin.trim())),
    TRUSTED_PROXY_CIDRS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((cidr) => cidr.trim())
          .filter(Boolean),
      ),
    API_PORT: integerSetting(4000, 1),
    PASSWORD_MIN_LENGTH: integerSetting(15),
    PASSWORD_MAX_LENGTH: integerSetting(128),
    SESSION_IDLE_TTL_SECONDS: integerSetting(1800),
    SESSION_ABSOLUTE_TTL_SECONDS: integerSetting(28800),
    TEMP_SESSION_TTL_SECONDS: integerSetting(900),
    PRE_AUTH_TTL_SECONDS: integerSetting(600),
    OIDC_AUTH_CODE_TTL_SECONDS: integerSetting(120),
    OIDC_ID_TOKEN_TTL_SECONDS: integerSetting(300),
    OIDC_ACCESS_TOKEN_TTL_SECONDS: integerSetting(300),
    LOGIN_ACCOUNT_FAILURE_LIMIT: integerSetting(5),
    LOGIN_ACCOUNT_WINDOW_SECONDS: integerSetting(900),
    LOGIN_ACCOUNT_COOLDOWN_SECONDS: integerSetting(900),
    LOGIN_IP_REQUEST_LIMIT: integerSetting(60),
    LOGIN_IP_WINDOW_SECONDS: integerSetting(60),
    LOGIN_IP_COOLDOWN_SECONDS: integerSetting(60),
    LOGIN_RATE_LIMIT_CLEANUP_INTERVAL_SECONDS: integerSetting(300),
    IMPORT_RESULT_TTL_SECONDS: integerSetting(600),
    IMPORT_RESULT_CLEANUP_INTERVAL_SECONDS: integerSetting(60),
    IMPORT_RESULT_ENCRYPTION_KEY_FILE: z.string().optional(),
    RATE_LIMIT_HMAC_KEY_FILE: z.string().optional(),
    OIDC_SIGNING_ACTIVE_KID: z.string().optional(),
    OIDC_SIGNING_PRIVATE_KEY_FILE: z.string().optional(),
    OIDC_JWKS_PUBLIC_KEYS_DIR: z.string().optional(),
    OIDC_JWKS_CACHE_MAX_AGE_SECONDS: integerSetting(300),
  })
  .superRefine((env, context) => {
    if (env.PASSWORD_MIN_LENGTH > env.PASSWORD_MAX_LENGTH) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "PASSWORD_MIN_LENGTH cannot exceed PASSWORD_MAX_LENGTH",
        path: ["PASSWORD_MIN_LENGTH"],
      });
    }

    if (
      env.APP_ENV === "production" &&
      (!env.PUBLIC_BASE_URL.startsWith("https://") ||
        !env.OIDC_ISSUER.startsWith("https://"))
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Production public URLs must use HTTPS",
        path: ["PUBLIC_BASE_URL"],
      });
    }

    if (env.APP_ENV === "production" && !env.RATE_LIMIT_HMAC_KEY_FILE) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "RATE_LIMIT_HMAC_KEY_FILE is required in production",
        path: ["RATE_LIMIT_HMAC_KEY_FILE"],
      });
    }

    if (
      env.APP_ENV === "production" &&
      (!env.DATABASE_URL ||
        !env.TRUSTED_PROXY_CIDRS.length ||
        !env.IMPORT_RESULT_ENCRYPTION_KEY_FILE ||
        !env.OIDC_SIGNING_ACTIVE_KID ||
        !env.OIDC_SIGNING_PRIVATE_KEY_FILE ||
        !env.OIDC_JWKS_PUBLIC_KEYS_DIR)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Production requires database, trusted proxy, import encryption, and OIDC signing configuration",
        path: ["APP_ENV"],
      });
    }
  });

const parsedEnvironment = environmentSchema.safeParse(process.env);

if (!parsedEnvironment.success) {
  throw new Error(
    `Invalid environment configuration: ${parsedEnvironment.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ")}`,
  );
}

export const config = parsedEnvironment.data;

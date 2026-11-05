import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    account: text("account").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    passwordHash: text("password_hash").notNull(),
    isAdmin: boolean("is_admin").notNull().default(false),
    status: text("status").notNull().default("enabled"),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("users_account_lower_unique").on(sql`lower(${table.account})`),
    index("users_status_idx").on(table.status),
  ],
);

export const oidcClients = pgTable(
  "oidc_clients",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: text("client_id").notNull(),
    clientSecretHash: text("client_secret_hash"),
    clientType: text("client_type").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    iconKey: text("icon_key"),
    launchUrl: text("launch_url").notNull(),
    redirectUris: text("redirect_uris").array().notNull().default([]),
    postLogoutRedirectUris: text("post_logout_redirect_uris")
      .array()
      .notNull()
      .default([]),
    allowedScopes: text("allowed_scopes")
      .array()
      .notNull()
      .default(["openid"]),
    status: text("status").notNull().default("enabled"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("oidc_clients_client_id_unique").on(table.clientId),
    index("oidc_clients_status_idx").on(table.status),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionTokenHash: text("session_token_hash").notNull().unique(),
    csrfToken: text("csrf_token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    absoluteExpiresAt: timestamp("absolute_expires_at", {
      withTimezone: true,
    }).notNull(),
    idleExpiresAt: timestamp("idle_expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expiry_idx").on(table.idleExpiresAt, table.absoluteExpiresAt),
  ],
);

export const authorizationCodes = pgTable(
  "authorization_codes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    codeHash: text("code_hash").notNull().unique(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => oidcClients.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    scopes: text("scopes").array().notNull(),
    nonce: text("nonce"),
    codeChallenge: text("code_challenge").notNull(),
    codeChallengeMethod: text("code_challenge_method").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
  },
  (table) => [
    index("authorization_codes_user_id_idx").on(table.userId),
    index("authorization_codes_expiry_idx").on(table.expiresAt),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    eventType: text("event_type").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    outcome: text("outcome").notNull(),
    sourceIp: text("source_ip"),
    requestId: text("request_id").notNull(),
    summary: text("summary").notNull(),
    safeMetadata: jsonb("safe_metadata").$type<Record<string, unknown>>(),
  },
  (table) => [
    index("audit_events_occurred_at_idx").on(table.occurredAt),
    index("audit_events_type_idx").on(table.eventType),
    index("audit_events_actor_idx").on(table.actorUserId),
  ],
);

export const preAuthContexts = pgTable(
  "pre_auth_contexts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    preAuthCookieHash: text("pre_auth_cookie_hash").notNull().unique(),
    csrfToken: text("csrf_token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("pre_auth_contexts_expiry_idx").on(table.expiresAt)],
);

export const loginRateLimitBuckets = pgTable(
  "login_rate_limit_buckets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    subjectType: text("subject_type").notNull(),
    subjectHash: text("subject_hash").notNull(),
    windowStartedAt: timestamp("window_started_at", {
      withTimezone: true,
    }).notNull(),
    requestCount: integer("request_count").notNull().default(0),
    failureCount: integer("failure_count").notNull().default(0),
    blockedUntil: timestamp("blocked_until", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("login_rate_limit_subject_unique").on(
      table.subjectType,
      table.subjectHash,
    ),
    index("login_rate_limit_updated_idx").on(table.updatedAt),
  ],
);

export const importArtifacts = pgTable(
  "import_artifacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    batchId: uuid("batch_id").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    artifactType: text("artifact_type").notNull(),
    encryptedPayload: text("encrypted_payload").notNull(),
    downloadTokenHash: text("download_token_hash").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
  },
  (table) => [
    index("import_artifacts_batch_idx").on(table.batchId),
    index("import_artifacts_expiry_idx").on(table.expiresAt),
  ],
);

export const pendingAuthorizations = pgTable(
  "pending_authorizations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    transactionTokenHash: text("transaction_token_hash").notNull().unique(),
    clientId: text("client_id").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    scopes: text("scopes").array().notNull(),
    state: text("state").notNull(),
    nonce: text("nonce"),
    codeChallenge: text("code_challenge").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("pending_authorizations_expiry_idx").on(table.expiresAt)],
);

export const schema = {
  users,
  oidcClients,
  sessions,
  authorizationCodes,
  auditEvents,
  preAuthContexts,
  loginRateLimitBuckets,
  importArtifacts,
  pendingAuthorizations,
};

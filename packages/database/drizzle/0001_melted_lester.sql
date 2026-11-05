CREATE TABLE "pending_authorizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_token_hash" text NOT NULL,
	"client_id" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"scopes" text[] NOT NULL,
	"state" text NOT NULL,
	"nonce" text,
	"code_challenge" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pending_authorizations_transaction_token_hash_unique" UNIQUE("transaction_token_hash")
);
--> statement-breakpoint
CREATE INDEX "pending_authorizations_expiry_idx" ON "pending_authorizations" USING btree ("expires_at");
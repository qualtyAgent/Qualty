CREATE TYPE "public"."claim_verdicts_reason_code_enum" AS ENUM('REAL_OUTPUT_OBSERVED', 'NEGATIVE_PROOF', 'MISSING_PRECONDITION', 'AUTH_REQUIRED', 'ACCESS_BLOCKED', 'RATE_LIMITED', 'TIME_BUDGET_EXHAUSTED', 'INSUFFICIENT_EVIDENCE', 'WALLET_UNAVAILABLE', 'SITE_LOAD_STALLED', 'EXTERNAL_PLATFORM', 'THIRD_PARTY_CREDENTIALS', 'WALLET_BUDGET_EXCEEDED', 'CAPTCHA_BLOCKED', 'SYSTEM_ERROR');--> statement-breakpoint
CREATE TYPE "public"."claim_verdicts_status_enum" AS ENUM('verified', 'broken', 'larp', 'untestable', 'site_not_functioning', 'inconclusive');--> statement-breakpoint
CREATE TYPE "public"."claims_platform_enum" AS ENUM('web', 'game_server', 'discord_bot', 'telegram_bot', 'telegram_mini_app', 'mobile_app', 'desktop_app', 'browser_extension', 'third_party_integration');--> statement-breakpoint
CREATE TYPE "public"."monitored_tokens_status_enum" AS ENUM('monitoring', 'in_queue', 'verifying', 'verification_complete', 'no_claims');--> statement-breakpoint
CREATE TABLE "claim_verdicts" (
	"id" serial PRIMARY KEY NOT NULL,
	"status" "claim_verdicts_status_enum" NOT NULL,
	"evidence" text NOT NULL,
	"reason_code" "claim_verdicts_reason_code_enum" NOT NULL,
	"confidence" real NOT NULL,
	"verification_id" integer NOT NULL,
	"claim_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claims" (
	"id" serial PRIMARY KEY NOT NULL,
	"position" integer NOT NULL,
	"claim" text NOT NULL,
	"pass_condition" text NOT NULL,
	"platform" "claims_platform_enum" DEFAULT 'web' NOT NULL,
	"lanes" jsonb DEFAULT '["ui"]'::jsonb NOT NULL,
	"token_address" varchar(128) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "monitor_daily_stats" (
	"date" date PRIMARY KEY NOT NULL,
	"total_launched" integer DEFAULT 0 NOT NULL,
	"utility_detected" integer DEFAULT 0 NOT NULL,
	"verified_count" integer DEFAULT 0 NOT NULL,
	"dropped_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "monitored_tokens" (
	"address" varchar PRIMARY KEY NOT NULL,
	"status" "monitored_tokens_status_enum" DEFAULT 'monitoring' NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sprints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"checks" jsonb NOT NULL,
	"pages_visited" jsonb NOT NULL,
	"site_unreachable" boolean DEFAULT false NOT NULL,
	"duration_ms" real NOT NULL,
	"error" varchar,
	"domain_check_result" jsonb,
	"token_address" varchar(128),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tokens" (
	"address" varchar(128) PRIMARY KEY NOT NULL,
	"symbol" varchar(32) NOT NULL,
	"name" varchar(255) NOT NULL,
	"image" varchar(2048),
	"market_cap" real DEFAULT 0 NOT NULL,
	"liquidity" real DEFAULT 0 NOT NULL,
	"dex_url" varchar(2048),
	"telegram" varchar(2048),
	"websites" jsonb,
	"website" varchar(2048),
	"twitter_url" varchar(2048),
	"twitter_handle" varchar(255),
	"twitter_bio" text,
	"twitter_followers" integer,
	"is_from_monitor" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"tweets_used" jsonb,
	"cost" jsonb,
	"verification_metadata" jsonb,
	"job_id" varchar(128) NOT NULL,
	"failed_at" timestamp with time zone,
	"token_address" varchar(128) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "claim_verdicts" ADD CONSTRAINT "claim_verdicts_verification_id_verifications_id_fk" FOREIGN KEY ("verification_id") REFERENCES "public"."verifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_verdicts" ADD CONSTRAINT "claim_verdicts_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_token_address_tokens_address_fk" FOREIGN KEY ("token_address") REFERENCES "public"."tokens"("address") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitored_tokens" ADD CONSTRAINT "monitored_tokens_address_tokens_address_fk" FOREIGN KEY ("address") REFERENCES "public"."tokens"("address") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sprints" ADD CONSTRAINT "sprints_token_address_tokens_address_fk" FOREIGN KEY ("token_address") REFERENCES "public"."tokens"("address") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verifications" ADD CONSTRAINT "verifications_token_address_tokens_address_fk" FOREIGN KEY ("token_address") REFERENCES "public"."tokens"("address") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "monitored_tokens_status_index" ON "monitored_tokens" USING btree ("status");--> statement-breakpoint
CREATE INDEX "IDX_tokens_is_from_monitor" ON "tokens" USING btree ("is_from_monitor") WHERE is_from_monitor = true;--> statement-breakpoint
CREATE INDEX "IDX_verifications_token_non_failed" ON "verifications" USING btree ("token_address","created_at" DESC NULLS LAST) WHERE failed_at IS NULL;

CREATE TYPE "public"."tokens_extraction_status_enum" AS ENUM('no_twitter', 'no_claims', 'extracted');--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "extraction_status" "tokens_extraction_status_enum";--> statement-breakpoint
UPDATE "tokens" SET "extraction_status" = 'extracted' WHERE "address" IN (SELECT DISTINCT "token_address" FROM "claims");

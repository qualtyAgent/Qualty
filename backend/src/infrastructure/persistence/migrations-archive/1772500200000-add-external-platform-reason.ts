import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds 'EXTERNAL_PLATFORM' to the claim_verdicts_reason_code_enum PostgreSQL enum.
 *
 * Used when the claim classifier detects a claim about an external platform
 * (Minecraft server, Discord bot, Telegram bot, mobile app) and the investigation
 * found no success evidence. The safety net in verifySingleClaim() sets this
 * reason code alongside the 'untestable' status.
 *
 * ALTER TYPE ... ADD VALUE is non-transactional in PostgreSQL (cannot be
 * rolled back), so the down() migration recreates the enum without
 * 'EXTERNAL_PLATFORM' and migrates affected rows to 'SYSTEM_ERROR'.
 */
export class AddExternalPlatformReason1772500200000 implements MigrationInterface {
  name = 'AddExternalPlatformReason1772500200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."claim_verdicts_reason_code_enum" ADD VALUE IF NOT EXISTS 'EXTERNAL_PLATFORM'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Migrate any rows using the removed enum value to a safe fallback
    await queryRunner.query(
      `UPDATE "claim_verdicts" SET "reason_code" = 'SYSTEM_ERROR' WHERE "reason_code" = 'EXTERNAL_PLATFORM'`,
    );

    // Recreate the enum without 'EXTERNAL_PLATFORM' — must detach column, drop, recreate, reattach
    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" TYPE text`);

    await queryRunner.query(`DROP TYPE "public"."claim_verdicts_reason_code_enum"`);

    await queryRunner.query(
      `CREATE TYPE "public"."claim_verdicts_reason_code_enum" AS ENUM('REAL_OUTPUT_OBSERVED', 'NEGATIVE_PROOF', 'MISSING_PRECONDITION', 'AUTH_REQUIRED', 'ACCESS_BLOCKED', 'RATE_LIMITED', 'TIME_BUDGET_EXHAUSTED', 'INSUFFICIENT_EVIDENCE', 'WALLET_UNAVAILABLE', 'SITE_LOAD_STALLED', 'SYSTEM_ERROR')`,
    );

    await queryRunner.query(
      `ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" TYPE "public"."claim_verdicts_reason_code_enum" USING "reason_code"::"public"."claim_verdicts_reason_code_enum"`,
    );
  }
}

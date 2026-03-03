import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds 'SITE_LOAD_STALLED' to the claim_verdicts_reason_code_enum PostgreSQL enum.
 *
 * Used when an SPA framework is detected but the page never renders interactive
 * content (stuck on a loading spinner). The browser agent sets this reason code
 * alongside the 'broken' status.
 *
 * ALTER TYPE ... ADD VALUE is non-transactional in PostgreSQL (cannot be
 * rolled back), so the down() migration recreates the enum without
 * 'SITE_LOAD_STALLED' and migrates affected rows to 'SYSTEM_ERROR'.
 */
export class AddSiteLoadStalledReason1740927700000 implements MigrationInterface {
  name = 'AddSiteLoadStalledReason1740927700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const enumExists = await queryRunner.query(
      `SELECT 1 FROM pg_type WHERE typname = 'claim_verdicts_reason_code_enum' LIMIT 1`,
    );
    if (enumExists.length > 0) {
      await queryRunner.query(
        `ALTER TYPE "public"."claim_verdicts_reason_code_enum" ADD VALUE IF NOT EXISTS 'SITE_LOAD_STALLED' BEFORE 'SYSTEM_ERROR'`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "claim_verdicts" SET "reason_code" = 'SYSTEM_ERROR' WHERE "reason_code" = 'SITE_LOAD_STALLED'`,
    );

    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" TYPE text`);

    await queryRunner.query(`DROP TYPE "public"."claim_verdicts_reason_code_enum"`);

    await queryRunner.query(
      `CREATE TYPE "public"."claim_verdicts_reason_code_enum" AS ENUM('REAL_OUTPUT_OBSERVED', 'NEGATIVE_PROOF', 'MISSING_PRECONDITION', 'AUTH_REQUIRED', 'ACCESS_BLOCKED', 'RATE_LIMITED', 'TIME_BUDGET_EXHAUSTED', 'INSUFFICIENT_EVIDENCE', 'WALLET_UNAVAILABLE', 'SYSTEM_ERROR')`,
    );

    await queryRunner.query(
      `ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" TYPE "public"."claim_verdicts_reason_code_enum" USING "reason_code"::"public"."claim_verdicts_reason_code_enum"`,
    );
  }
}

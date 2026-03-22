import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds 'WALLET_BUDGET_EXCEEDED' to the claim_verdicts_reason_code_enum PostgreSQL enum.
 *
 * Used when the investigator calls declare_budget_limited — the session wallet
 * doesn't have enough SOL to complete the required on-chain operation (mint fee,
 * staking deposit, etc.). The claim is marked 'untestable' with this reason code.
 *
 * ALTER TYPE ... ADD VALUE is non-transactional in PostgreSQL (cannot be
 * rolled back), so the down() migration recreates the enum without
 * 'WALLET_BUDGET_EXCEEDED' and migrates affected rows to 'SYSTEM_ERROR'.
 */
export class AddWalletBudgetExceededReason1772500400000 implements MigrationInterface {
  name = 'AddWalletBudgetExceededReason1772500400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."claim_verdicts_reason_code_enum" ADD VALUE IF NOT EXISTS 'WALLET_BUDGET_EXCEEDED'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Migrate any rows using the removed enum value to a safe fallback
    await queryRunner.query(
      `UPDATE "claim_verdicts" SET "reason_code" = 'SYSTEM_ERROR' WHERE "reason_code" = 'WALLET_BUDGET_EXCEEDED'`,
    );

    // Recreate the enum without 'WALLET_BUDGET_EXCEEDED' — must detach column, drop, recreate, reattach
    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" TYPE text`);

    await queryRunner.query(`DROP TYPE "public"."claim_verdicts_reason_code_enum"`);

    await queryRunner.query(
      `CREATE TYPE "public"."claim_verdicts_reason_code_enum" AS ENUM('REAL_OUTPUT_OBSERVED', 'NEGATIVE_PROOF', 'MISSING_PRECONDITION', 'AUTH_REQUIRED', 'ACCESS_BLOCKED', 'RATE_LIMITED', 'TIME_BUDGET_EXHAUSTED', 'INSUFFICIENT_EVIDENCE', 'WALLET_UNAVAILABLE', 'SITE_LOAD_STALLED', 'EXTERNAL_PLATFORM', 'THIRD_PARTY_CREDENTIALS', 'SYSTEM_ERROR')`,
    );

    await queryRunner.query(
      `ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" TYPE "public"."claim_verdicts_reason_code_enum" USING "reason_code"::"public"."claim_verdicts_reason_code_enum"`,
    );
  }
}

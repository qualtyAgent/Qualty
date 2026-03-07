import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds 'THIRD_PARTY_CREDENTIALS' to the claim_verdicts_reason_code_enum PostgreSQL enum.
 *
 * Used when the investigator calls declare_credential_blocked — the feature requires
 * a third-party API key or credential (e.g., Helius, Alchemy, OpenAI) that the
 * browser agent cannot provide. The claim is marked 'untestable' with this reason code.
 *
 * This enum value was added to the TypeScript type but the corresponding DB migration
 * was missed. Adding it now.
 *
 * ALTER TYPE ... ADD VALUE IF NOT EXISTS is idempotent — safe to run even if
 * the value somehow already exists.
 */
export class AddThirdPartyCredentialsReason1772500500000 implements MigrationInterface {
  name = 'AddThirdPartyCredentialsReason1772500500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."claim_verdicts_reason_code_enum" ADD VALUE IF NOT EXISTS 'THIRD_PARTY_CREDENTIALS'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "claim_verdicts" SET "reason_code" = 'SYSTEM_ERROR' WHERE "reason_code" = 'THIRD_PARTY_CREDENTIALS'`,
    );

    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" TYPE text`);
    await queryRunner.query(`DROP TYPE "public"."claim_verdicts_reason_code_enum"`);

    await queryRunner.query(
      `CREATE TYPE "public"."claim_verdicts_reason_code_enum" AS ENUM('REAL_OUTPUT_OBSERVED', 'NEGATIVE_PROOF', 'MISSING_PRECONDITION', 'AUTH_REQUIRED', 'ACCESS_BLOCKED', 'RATE_LIMITED', 'TIME_BUDGET_EXHAUSTED', 'INSUFFICIENT_EVIDENCE', 'WALLET_UNAVAILABLE', 'SITE_LOAD_STALLED', 'EXTERNAL_PLATFORM', 'WALLET_BUDGET_EXCEEDED', 'SYSTEM_ERROR')`,
    );

    await queryRunner.query(
      `ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" TYPE "public"."claim_verdicts_reason_code_enum" USING "reason_code"::"public"."claim_verdicts_reason_code_enum"`,
    );
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds two new enum values:
 * - 'third_party_integration' to claims_platform_enum (for features inside another product's UI)
 * - 'CAPTCHA_BLOCKED' to claim_verdicts_reason_code_enum (for auth gated by unpassable CAPTCHA)
 *
 * ALTER TYPE ... ADD VALUE IF NOT EXISTS is idempotent — safe to run even if
 * the value somehow already exists.
 */
export class AddThirdPartyPlatformAndCaptchaBlocked1773615145702 implements MigrationInterface {
  name = 'AddThirdPartyPlatformAndCaptchaBlocked1773615145702';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."claims_platform_enum" ADD VALUE IF NOT EXISTS 'third_party_integration'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."claim_verdicts_reason_code_enum" ADD VALUE IF NOT EXISTS 'CAPTCHA_BLOCKED'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // PostgreSQL does not support removing enum values — no-op.
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCaptchaBlockedReason1773612074910 implements MigrationInterface {
  name = 'AddCaptchaBlockedReason1773612074910';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."claim_verdicts_reason_code_enum" ADD VALUE IF NOT EXISTS 'CAPTCHA_BLOCKED'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // PostgreSQL does not support removing enum values — no-op.
  }
}

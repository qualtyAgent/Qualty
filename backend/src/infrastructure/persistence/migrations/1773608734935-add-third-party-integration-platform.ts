import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddThirdPartyIntegrationPlatform1773608734935 implements MigrationInterface {
  name = 'AddThirdPartyIntegrationPlatform1773608734935';
  transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."claims_platform_enum" ADD VALUE IF NOT EXISTS 'third_party_integration'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // PostgreSQL does not support removing enum values — no-op.
    // The value is harmless if unused.
  }
}

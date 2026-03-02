import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVerificationFailedAt1772483372995 implements MigrationInterface {
  name = 'AddVerificationFailedAt1772483372995';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "verifications" ADD "failed_at" TIMESTAMP WITH TIME ZONE`);
    // Partial index for findLatestNonFailed() — only indexes non-failed rows
    // so the WHERE failed_at IS NULL query stays fast as the table grows.
    await queryRunner.query(
      `CREATE INDEX "IDX_verifications_token_non_failed" ON "verifications" ("token_address", "created_at" DESC) WHERE "failed_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_verifications_token_non_failed"`);
    await queryRunner.query(`ALTER TABLE "verifications" DROP COLUMN "failed_at"`);
  }
}

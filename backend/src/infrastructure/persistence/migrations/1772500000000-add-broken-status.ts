import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds 'broken' to the claim_verdicts_status_enum PostgreSQL enum.
 *
 * 'broken' sits between 'verified' and 'larp' — the feature's UI/workflow
 * exists and was interacted with, but execution failed (errors, RPC failure,
 * broken API, etc.). Unlike 'larp' which means total fabrication.
 *
 * ALTER TYPE ... ADD VALUE is non-transactional in PostgreSQL (cannot be
 * rolled back), so the down() migration recreates the enum without 'broken'
 * and migrates any 'broken' rows to 'larp' as a safe fallback.
 */
export class AddBrokenStatus1772500000000 implements MigrationInterface {
  name = 'AddBrokenStatus1772500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."claim_verdicts_status_enum" ADD VALUE IF NOT EXISTS 'broken'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Downgrade any 'broken' verdicts to 'larp' before removing the enum value.
    // PostgreSQL doesn't support ALTER TYPE ... DROP VALUE, so we have to
    // recreate the enum type entirely.
    await queryRunner.query(`UPDATE "claim_verdicts" SET "status" = 'larp' WHERE "status" = 'broken'`);

    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "status" TYPE text`);

    await queryRunner.query(`DROP TYPE "public"."claim_verdicts_status_enum"`);

    await queryRunner.query(
      `CREATE TYPE "public"."claim_verdicts_status_enum" AS ENUM('verified', 'larp', 'untestable', 'site_not_functioning', 'inconclusive')`,
    );

    await queryRunner.query(
      `ALTER TABLE "claim_verdicts" ALTER COLUMN "status" TYPE "public"."claim_verdicts_status_enum" USING "status"::"public"."claim_verdicts_status_enum"`,
    );
  }
}

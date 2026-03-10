import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds a `lanes` jsonb column to the `claims` table.
 *
 * Stores LLM-classified execution lanes for each claim (e.g. `["ui", "wallet-transact"]`).
 * Nullable — old claims without LLM lanes get NULL, and the keyword-based fallback
 * in `classifyClaimTypes()` handles classification for those.
 */
export class AddClaimLanes1772500700000 implements MigrationInterface {
  name = 'AddClaimLanes1772500700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claims" ADD "lanes" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "lanes"`);
  }
}

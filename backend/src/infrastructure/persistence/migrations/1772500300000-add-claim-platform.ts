import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds a nullable `platform` varchar column to the `claims` table.
 *
 * Stores the LLM-classified platform for each claim (e.g., 'web', 'game_server',
 * 'discord_bot'). Null for claims extracted before this field existed — the
 * claim classifier falls back to keyword heuristics for those.
 *
 * Uses varchar(32) instead of a PostgreSQL enum to avoid destructive
 * drop+recreate migrations when adding new platform values later.
 */
export class AddClaimPlatform1772500300000 implements MigrationInterface {
  name = 'AddClaimPlatform1772500300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claims" ADD "platform" varchar(32)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "platform"`);
  }
}

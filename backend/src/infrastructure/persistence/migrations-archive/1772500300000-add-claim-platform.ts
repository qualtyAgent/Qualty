import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds a `platform` enum column to the `claims` table.
 *
 * Stores the LLM-classified platform for each claim (e.g., 'web', 'game_server',
 * 'discord_bot'). Defaults to 'web' — existing claims get this value automatically
 * and the claim classifier falls back to keyword heuristics for those.
 */
export class AddClaimPlatform1772500300000 implements MigrationInterface {
  name = 'AddClaimPlatform1772500300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."claims_platform_enum" AS ENUM('web', 'game_server', 'discord_bot', 'telegram_bot', 'telegram_mini_app', 'mobile_app', 'desktop_app')`,
    );

    // NOT NULL with default — existing rows get 'web' automatically
    await queryRunner.query(
      `ALTER TABLE "claims" ADD "platform" "public"."claims_platform_enum" NOT NULL DEFAULT 'web'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "platform"`);
    await queryRunner.query(`DROP TYPE "public"."claims_platform_enum"`);
  }
}

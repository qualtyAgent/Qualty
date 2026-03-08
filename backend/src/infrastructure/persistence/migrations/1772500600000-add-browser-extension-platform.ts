import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds 'browser_extension' to the claims platform enum.
 *
 * Chrome extensions, Firefox add-ons, and other browser extensions are
 * external platforms that cannot be tested via Playwright. The extraction
 * LLM can now classify these claims correctly so the browser agent skips
 * them with an 'untestable' verdict via the existing external-platform safety net.
 *
 * ALTER TYPE ... ADD VALUE IF NOT EXISTS is idempotent — safe to run even if
 * the value somehow already exists.
 */
export class AddBrowserExtensionPlatform1772500600000 implements MigrationInterface {
  name = 'AddBrowserExtensionPlatform1772500600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."claims_platform_enum" ADD VALUE IF NOT EXISTS 'browser_extension'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Migrate any rows using the removed enum value to a safe fallback before dropping.
    // Follows the same pattern as other enum value removals in this project:
    // cast column to text, drop old enum, recreate without the value, cast back.
    await queryRunner.query(`UPDATE "claims" SET "platform" = 'web' WHERE "platform" = 'browser_extension'`);

    await queryRunner.query(`ALTER TABLE "claims" ALTER COLUMN "platform" TYPE text`);
    await queryRunner.query(`DROP TYPE "public"."claims_platform_enum"`);

    await queryRunner.query(
      `CREATE TYPE "public"."claims_platform_enum" AS ENUM('web', 'game_server', 'discord_bot', 'telegram_bot', 'telegram_mini_app', 'mobile_app', 'desktop_app')`,
    );

    await queryRunner.query(
      `ALTER TABLE "claims" ALTER COLUMN "platform" TYPE "public"."claims_platform_enum" USING "platform"::"public"."claims_platform_enum"`,
    );
  }
}

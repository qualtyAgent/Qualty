import { MigrationInterface, QueryRunner } from 'typeorm';

export class MakeLanesRequired1773244059191 implements MigrationInterface {
  name = 'MakeLanesRequired1773244059191';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Backfill existing NULL rows before adding the NOT NULL constraint
    await queryRunner.query(`UPDATE "claims" SET "lanes" = '["ui"]' WHERE "lanes" IS NULL`);
    await queryRunner.query(`ALTER TABLE "claims" ALTER COLUMN "lanes" SET DEFAULT '["ui"]'`);
    await queryRunner.query(`ALTER TABLE "claims" ALTER COLUMN "lanes" SET NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claims" ALTER COLUMN "lanes" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "claims" ALTER COLUMN "lanes" DROP NOT NULL`);
  }
}

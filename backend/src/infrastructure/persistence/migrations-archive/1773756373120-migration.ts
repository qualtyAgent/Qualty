import { MigrationInterface, QueryRunner } from 'typeorm';

export class Migration1773756373120 implements MigrationInterface {
  name = 'Migration1773756373120';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "verifications" ALTER COLUMN "job_id" SET NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "verifications" ALTER COLUMN "job_id" DROP NOT NULL`);
  }
}

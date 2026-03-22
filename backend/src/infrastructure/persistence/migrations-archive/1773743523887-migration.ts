import { MigrationInterface, QueryRunner } from 'typeorm';

export class Migration1773743523887 implements MigrationInterface {
  name = 'Migration1773743523887';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "evidence" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "confidence" SET NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "confidence" DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "reason_code" DROP NOT NULL`);
    await queryRunner.query(`ALTER TABLE "claim_verdicts" ALTER COLUMN "evidence" DROP NOT NULL`);
  }
}

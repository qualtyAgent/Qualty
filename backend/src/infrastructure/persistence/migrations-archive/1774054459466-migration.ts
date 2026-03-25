import { MigrationInterface, QueryRunner } from 'typeorm';

export class Migration1774054459466 implements MigrationInterface {
  name = 'Migration1774054459466';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "monitor_daily_stats" ("date" date NOT NULL, "total_launched" integer NOT NULL DEFAULT '0', "utility_detected" integer NOT NULL DEFAULT '0', "verified_count" integer NOT NULL DEFAULT '0', "dropped_count" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_a6f6be64d04944e3979a49edc9b" PRIMARY KEY ("date"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "monitor_daily_stats"`);
  }
}

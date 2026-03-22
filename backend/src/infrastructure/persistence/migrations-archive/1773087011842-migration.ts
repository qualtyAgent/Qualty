import { MigrationInterface, QueryRunner } from 'typeorm';

export class Migration1773087011842 implements MigrationInterface {
  name = 'Migration1773087011842';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "sprints" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "checks" jsonb NOT NULL, "pages_visited" jsonb NOT NULL, "site_unreachable" boolean NOT NULL DEFAULT false, "duration_ms" real NOT NULL, "error" character varying, "domain_check_result" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "token_address" character varying(128), CONSTRAINT "PK_6800aa2e0f508561812c4b9afb4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "sprints" ADD CONSTRAINT "FK_669c1104febce8ef39d278bd1c9" FOREIGN KEY ("token_address") REFERENCES "tokens"("address") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "sprints" DROP CONSTRAINT "FK_669c1104febce8ef39d278bd1c9"`);
    await queryRunner.query(`DROP TABLE "sprints"`);
  }
}

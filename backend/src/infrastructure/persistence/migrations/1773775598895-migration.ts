import { MigrationInterface, QueryRunner } from 'typeorm';

export class Migration1773775598895 implements MigrationInterface {
  name = 'Migration1773775598895';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."monitor_token_status_status_enum" AS ENUM('monitoring', 'in_queue', 'verifying', 'verification_complete', 'no_claims')`,
    );
    await queryRunner.query(
      `CREATE TABLE "monitor_token_status" ("address" character varying NOT NULL, "status" "public"."monitor_token_status_status_enum" NOT NULL DEFAULT 'monitoring', "detected_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_4dc7cb04401f7a33790d62206c8" PRIMARY KEY ("address"))`,
    );
    await queryRunner.query(`ALTER TABLE "tokens" ADD "is_from_monitor" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(
      `ALTER TABLE "monitor_token_status" ADD CONSTRAINT "FK_4dc7cb04401f7a33790d62206c8" FOREIGN KEY ("address") REFERENCES "tokens"("address") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_monitor_token_status_status" ON "monitor_token_status" ("status")`);
    await queryRunner.query(
      `CREATE INDEX "IDX_tokens_is_from_monitor" ON "tokens" ("is_from_monitor") WHERE "is_from_monitor" = true`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_tokens_is_from_monitor"`);
    await queryRunner.query(`DROP INDEX "IDX_monitor_token_status_status"`);
    await queryRunner.query(`ALTER TABLE "monitor_token_status" DROP CONSTRAINT "FK_4dc7cb04401f7a33790d62206c8"`);
    await queryRunner.query(`ALTER TABLE "tokens" DROP COLUMN "is_from_monitor"`);
    await queryRunner.query(`DROP TABLE "monitor_token_status"`);
    await queryRunner.query(`DROP TYPE "public"."monitor_token_status_status_enum"`);
  }
}

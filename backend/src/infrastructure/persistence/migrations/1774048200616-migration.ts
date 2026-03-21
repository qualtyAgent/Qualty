import { MigrationInterface, QueryRunner } from 'typeorm';

export class Migration1774048200616 implements MigrationInterface {
  name = 'Migration1774048200616';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."monitored_tokens_status_enum" AS ENUM('monitoring', 'in_queue', 'verifying', 'verification_complete', 'no_claims')`,
    );
    await queryRunner.query(
      `CREATE TABLE "monitored_tokens" ("address" character varying NOT NULL, "status" "public"."monitored_tokens_status_enum" NOT NULL DEFAULT 'monitoring', "detected_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_c0b663cbef999ad1abe1b7bd4cc" PRIMARY KEY ("address"))`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_89d61d97c57d4b1f830cf0d43e" ON "monitored_tokens" ("status") `);
    await queryRunner.query(`ALTER TABLE "tokens" ADD "is_from_monitor" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(
      `CREATE INDEX "IDX_tokens_is_from_monitor" ON "tokens" ("is_from_monitor") WHERE "is_from_monitor" = true`,
    );
    await queryRunner.query(
      `ALTER TABLE "monitored_tokens" ADD CONSTRAINT "FK_c0b663cbef999ad1abe1b7bd4cc" FOREIGN KEY ("address") REFERENCES "tokens"("address") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "monitored_tokens" DROP CONSTRAINT "FK_c0b663cbef999ad1abe1b7bd4cc"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_tokens_is_from_monitor"`);
    await queryRunner.query(`ALTER TABLE "tokens" DROP COLUMN "is_from_monitor"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_89d61d97c57d4b1f830cf0d43e"`);
    await queryRunner.query(`DROP TABLE "monitored_tokens"`);
    await queryRunner.query(`DROP TYPE "public"."monitored_tokens_status_enum"`);
  }
}

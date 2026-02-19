import { MigrationInterface, QueryRunner } from 'typeorm';

export class Migration1771457608700 implements MigrationInterface {
  name = 'Migration1771457608700';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(
      `CREATE TABLE "learnings" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "score" real NOT NULL, "site_pattern" text NOT NULL, "obstacle" text NOT NULL, "solution" text NOT NULL, "proof_sketch" text NOT NULL, "claim_keywords" jsonb NOT NULL, "times_used" integer NOT NULL DEFAULT '0', "times_succeeded" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_636359e0c8f1933c96ac83d1188" PRIMARY KEY ("id"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "learnings"`);
  }
}

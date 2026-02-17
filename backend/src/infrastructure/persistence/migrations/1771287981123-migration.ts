import { MigrationInterface, QueryRunner } from 'typeorm';

export class Migration1771287981123 implements MigrationInterface {
  name = 'Migration1771287981123';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "tokens" ("address" character varying(128) NOT NULL, "symbol" character varying(32) NOT NULL, "name" character varying(255) NOT NULL, "twitter_url" character varying(2048), "website" character varying(2048), "tweets_used" jsonb, "cost" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_8887c0fb937bc0e9dc36cb62f35" PRIMARY KEY ("address"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "claims" ("id" SERIAL NOT NULL, "position" integer NOT NULL, "claim" text NOT NULL, "pass_condition" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "token_address" character varying(128) NOT NULL, CONSTRAINT "PK_96c91970c0dcb2f69fdccd0a698" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "claims" ADD CONSTRAINT "FK_67c7bdd4811404f540254097d01" FOREIGN KEY ("token_address") REFERENCES "tokens"("address") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claims" DROP CONSTRAINT "FK_67c7bdd4811404f540254097d01"`);
    await queryRunner.query(`DROP TABLE "claims"`);
    await queryRunner.query(`DROP TABLE "tokens"`);
  }
}

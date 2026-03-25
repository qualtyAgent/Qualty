import { MigrationInterface, QueryRunner } from 'typeorm';

export class Migration1771981452359 implements MigrationInterface {
  name = 'Migration1771981452359';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "tokens" ("address" character varying(128) NOT NULL, "symbol" character varying(32) NOT NULL, "name" character varying(255) NOT NULL, "image" character varying(2048), "market_cap" real NOT NULL DEFAULT '0', "liquidity" real NOT NULL DEFAULT '0', "dex_url" character varying(2048), "telegram" character varying(2048), "websites" jsonb, "website" character varying(2048), "twitter_url" character varying(2048), "twitter_handle" character varying(255), "twitter_bio" text, "twitter_followers" integer, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_8887c0fb937bc0e9dc36cb62f35" PRIMARY KEY ("address"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "verifications" ("id" SERIAL NOT NULL, "tweets_used" jsonb, "cost" jsonb, "verification_metadata" jsonb, "job_id" character varying(128), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "token_address" character varying(128) NOT NULL, CONSTRAINT "PK_2127ad1b143cf012280390b01d1" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claim_verdicts_status_enum" AS ENUM('verified', 'larp', 'untestable', 'site_not_functioning', 'inconclusive')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."claim_verdicts_reason_code_enum" AS ENUM('REAL_OUTPUT_OBSERVED', 'NEGATIVE_PROOF', 'MISSING_PRECONDITION', 'AUTH_REQUIRED', 'ACCESS_BLOCKED', 'RATE_LIMITED', 'TIME_BUDGET_EXHAUSTED', 'INSUFFICIENT_EVIDENCE', 'WALLET_UNAVAILABLE', 'SYSTEM_ERROR')`,
    );
    await queryRunner.query(
      `CREATE TABLE "claim_verdicts" ("id" SERIAL NOT NULL, "status" "public"."claim_verdicts_status_enum" NOT NULL, "evidence" text, "reason_code" "public"."claim_verdicts_reason_code_enum", "confidence" real, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "verification_id" integer NOT NULL, "claim_id" integer NOT NULL, CONSTRAINT "PK_ef6d2cad8c7fe8b329a19e7862a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "claims" ("id" SERIAL NOT NULL, "position" integer NOT NULL, "claim" text NOT NULL, "pass_condition" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "token_address" character varying(128) NOT NULL, CONSTRAINT "PK_96c91970c0dcb2f69fdccd0a698" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "verifications" ADD CONSTRAINT "FK_24eeeff2cd5c0ed17c6e7d40774" FOREIGN KEY ("token_address") REFERENCES "tokens"("address") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "claim_verdicts" ADD CONSTRAINT "FK_096bc41b71d3d62990c05a0e986" FOREIGN KEY ("verification_id") REFERENCES "verifications"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "claim_verdicts" ADD CONSTRAINT "FK_9b2fcfd5019a12ebe47e85a3259" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "claims" ADD CONSTRAINT "FK_67c7bdd4811404f540254097d01" FOREIGN KEY ("token_address") REFERENCES "tokens"("address") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "claims" DROP CONSTRAINT "FK_67c7bdd4811404f540254097d01"`);
    await queryRunner.query(`ALTER TABLE "claim_verdicts" DROP CONSTRAINT "FK_9b2fcfd5019a12ebe47e85a3259"`);
    await queryRunner.query(`ALTER TABLE "claim_verdicts" DROP CONSTRAINT "FK_096bc41b71d3d62990c05a0e986"`);
    await queryRunner.query(`ALTER TABLE "verifications" DROP CONSTRAINT "FK_24eeeff2cd5c0ed17c6e7d40774"`);
    await queryRunner.query(`DROP TABLE "claims"`);
    await queryRunner.query(`DROP TABLE "claim_verdicts"`);
    await queryRunner.query(`DROP TYPE "public"."claim_verdicts_reason_code_enum"`);
    await queryRunner.query(`DROP TYPE "public"."claim_verdicts_status_enum"`);
    await queryRunner.query(`DROP TABLE "verifications"`);
    await queryRunner.query(`DROP TABLE "tokens"`);
  }
}

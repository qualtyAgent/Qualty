import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Data fix: correct lanes and platform for pump.fun claims (token pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn).
 *
 * These claims were extracted on 2026-03-04 before the lanes prompt was added,
 * so they were backfilled with the default ["ui"]. The LLM now correctly assigns
 * wallet-transact lanes for coin launch claims and mobile_app platform for
 * mobile-only features.
 */
export class FixPumpfunClaimLanes1773607536000 implements MigrationInterface {
  name = 'FixPumpfunClaimLanes1773607536000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Claim 139: "One-click coin launch tool" — coin creation is an on-chain transaction
    await queryRunner.query(
      `UPDATE "claims" SET "lanes" = '["wallet-transact", "wallet-connect", "ui"]' WHERE "id" = 139`,
    );
    // Claim 140: "Multi-token mobile trading app" — lives on the native mobile app
    await queryRunner.query(`UPDATE "claims" SET "platform" = 'mobile_app' WHERE "id" = 140`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE "claims" SET "lanes" = '["ui"]' WHERE "id" = 139`);
    await queryRunner.query(`UPDATE "claims" SET "platform" = 'web' WHERE "id" = 140`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Data fix: correct platform and lanes for the Solflare wallet claim (claim 240).
 *
 * "GhostWare integration in Solflare wallet" lives inside the Solflare wallet app,
 * not on GhostWare's own website. The LLM extraction defaulted to platform: "web"
 * before the third_party_integration value existed.
 *
 * WHERE guards on both id AND claim text ensure this only touches the exact row.
 */
export class FixSolflareClaimPlatform1773608835000 implements MigrationInterface {
  name = 'FixSolflareClaimPlatform1773608835000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "claims"
         SET "platform" = 'third_party_integration',
             "lanes" = '["ui", "external-platform"]'
       WHERE "id" = 240
         AND "claim" = 'GhostWare integration in Solflare wallet'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "claims"
         SET "platform" = 'web',
             "lanes" = '["ui"]'
       WHERE "id" = 240
         AND "claim" = 'GhostWare integration in Solflare wallet'`,
    );
  }
}

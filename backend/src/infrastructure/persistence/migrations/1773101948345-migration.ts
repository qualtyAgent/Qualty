import { MigrationInterface, QueryRunner } from "typeorm";

export class Migration1773101948345 implements MigrationInterface {
    name = 'Migration1773101948345'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "claims" ADD "lanes" jsonb`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "lanes"`);
    }

}

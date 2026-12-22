import { MigrationInterface, QueryRunner } from "typeorm";

export class ProductPageContent1792200000000 implements MigrationInterface {
    name = 'ProductPageContent1792200000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "products" ADD "content" jsonb`);
        await queryRunner.query(`ALTER TABLE "products" ADD "disclosures" jsonb NOT NULL DEFAULT '[]'::jsonb`);
        await queryRunner.query(`ALTER TABLE "products" ADD "price_rule" text`);
        await queryRunner.query(`ALTER TABLE "products" ADD "price_term" text`);
        await queryRunner.query(`ALTER TABLE "products" ADD "approval_reference" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "products" DROP COLUMN "approval_reference"`);
        await queryRunner.query(`ALTER TABLE "products" DROP COLUMN "price_term"`);
        await queryRunner.query(`ALTER TABLE "products" DROP COLUMN "price_rule"`);
        await queryRunner.query(`ALTER TABLE "products" DROP COLUMN "disclosures"`);
        await queryRunner.query(`ALTER TABLE "products" DROP COLUMN "content"`);
    }
}

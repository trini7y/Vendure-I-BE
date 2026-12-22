import { MigrationInterface, QueryRunner } from "typeorm";

export class QuoteProductsNeedNoPrice1792800000000 implements MigrationInterface {
    name = 'QuoteProductsNeedNoPrice1792800000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "products" DROP CONSTRAINT "products_one_off_needs_price_check"`);
        await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "products_one_off_needs_price_check" CHECK ("fulfilment_type" <> 'one_off_policy' or "cta_type" = 'request_quote' or "price_minor" is not null)`);
    }

    // Fails if a quote product without a price exists: give it a price or archive it first.
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "products" DROP CONSTRAINT "products_one_off_needs_price_check"`);
        await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "products_one_off_needs_price_check" CHECK ("fulfilment_type" <> 'one_off_policy' or "price_minor" is not null)`);
    }
}

import { MigrationInterface, QueryRunner } from "typeorm";

const year = `to_char(now() at time zone 'Africa/Lagos', 'YYYY')`;

export class OrderInvoicesAndReceipts1792700000000 implements MigrationInterface {
    name = 'OrderInvoicesAndReceipts1792700000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE SEQUENCE "order_invoice_number_seq"`);
        await queryRunner.query(`CREATE SEQUENCE "order_receipt_number_seq"`);
        await queryRunner.query(`ALTER TABLE "orders" ADD "invoice_number" text`);
        await queryRunner.query(`ALTER TABLE "orders" ADD "receipt_number" text`);
        await queryRunner.query(`ALTER TABLE "orders" ADD "receipt_issued_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "orders" ADD "receipt_sent_at" TIMESTAMP WITH TIME ZONE`);
        // Orders placed before numbering get theirs in the order they were placed, and paid ones a receipt.
        await queryRunner.query(`UPDATE "orders" o SET "invoice_number" = 'INV-' || to_char(o."created_at" at time zone 'Africa/Lagos', 'YYYY') || '-' || lpad(n.seq::text, 6, '0') FROM (SELECT "id", nextval('order_invoice_number_seq') AS seq FROM (SELECT "id" FROM "orders" ORDER BY "created_at", "id") ordered) n WHERE n."id" = o."id"`);
        await queryRunner.query(`UPDATE "orders" o SET "receipt_number" = 'RCT-' || to_char(o."paid_at" at time zone 'Africa/Lagos', 'YYYY') || '-' || lpad(n.seq::text, 6, '0'), "receipt_issued_at" = o."paid_at" FROM (SELECT "id", nextval('order_receipt_number_seq') AS seq FROM (SELECT "id" FROM "orders" WHERE "paid_at" IS NOT NULL ORDER BY "paid_at", "id") ordered) n WHERE n."id" = o."id"`);
        await queryRunner.query(`ALTER TABLE "orders" ALTER COLUMN "invoice_number" SET DEFAULT 'INV-' || ${year} || '-' || lpad(nextval('order_invoice_number_seq')::text, 6, '0')`);
        await queryRunner.query(`ALTER TABLE "orders" ALTER COLUMN "invoice_number" SET NOT NULL`);
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "orders_invoice_number_unique" UNIQUE ("invoice_number")`);
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "orders_receipt_number_unique" UNIQUE ("receipt_number")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "orders" DROP CONSTRAINT "orders_receipt_number_unique"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP CONSTRAINT "orders_invoice_number_unique"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "receipt_sent_at"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "receipt_issued_at"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "receipt_number"`);
        await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "invoice_number"`);
        await queryRunner.query(`DROP SEQUENCE "order_receipt_number_seq"`);
        await queryRunner.query(`DROP SEQUENCE "order_invoice_number_seq"`);
    }
}

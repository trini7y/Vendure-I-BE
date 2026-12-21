import { MigrationInterface, QueryRunner } from "typeorm";

export class QuoteInsurerPrice1792500000000 implements MigrationInterface {
    name = 'QuoteInsurerPrice1792500000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "quotes" ADD "contact_email" text`);
        await queryRunner.query(`ALTER TABLE "quotes" ADD "insurer_reference" text`);
        await queryRunner.query(`ALTER TABLE "quotes" ADD "priced_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "quotes" ADD "priced_by_id" uuid`);
        await queryRunner.query(`CREATE INDEX "quotes_result_status_idx" ON "quotes" ("result", "status", "created_at")`);
        await queryRunner.query(`ALTER TABLE "quotes" ADD CONSTRAINT "FK_quotes_priced_by" FOREIGN KEY ("priced_by_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "quotes" DROP CONSTRAINT "FK_quotes_priced_by"`);
        await queryRunner.query(`DROP INDEX "public"."quotes_result_status_idx"`);
        await queryRunner.query(`ALTER TABLE "quotes" DROP COLUMN "priced_by_id"`);
        await queryRunner.query(`ALTER TABLE "quotes" DROP COLUMN "priced_at"`);
        await queryRunner.query(`ALTER TABLE "quotes" DROP COLUMN "insurer_reference"`);
        await queryRunner.query(`ALTER TABLE "quotes" DROP COLUMN "contact_email"`);
    }
}

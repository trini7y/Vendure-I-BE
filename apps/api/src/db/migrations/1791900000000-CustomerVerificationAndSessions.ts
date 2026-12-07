import { MigrationInterface, QueryRunner } from "typeorm";

export class CustomerVerificationAndSessions1791900000000 implements MigrationInterface {
    name = 'CustomerVerificationAndSessions1791900000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "customers" ADD "session_version" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`CREATE TABLE "customer_email_verifications" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "customer_id" uuid NOT NULL, "code_hash" text NOT NULL, "pending_password_hash" text, "pending_profile" jsonb NOT NULL DEFAULT '{}'::jsonb, "attempts" integer NOT NULL DEFAULT '0', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "consumed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_customer_email_verifications_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "customer_email_verifications_customer_idx" ON "customer_email_verifications" ("customer_id") `);
        await queryRunner.query(`CREATE INDEX "customer_email_verifications_expires_at_idx" ON "customer_email_verifications" ("expires_at") `);
        await queryRunner.query(`ALTER TABLE "customer_email_verifications" ADD CONSTRAINT "FK_customer_email_verifications_customer" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "customer_email_verifications" DROP CONSTRAINT "FK_customer_email_verifications_customer"`);
        await queryRunner.query(`DROP INDEX "public"."customer_email_verifications_expires_at_idx"`);
        await queryRunner.query(`DROP INDEX "public"."customer_email_verifications_customer_idx"`);
        await queryRunner.query(`DROP TABLE "customer_email_verifications"`);
        await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "session_version"`);
    }
}

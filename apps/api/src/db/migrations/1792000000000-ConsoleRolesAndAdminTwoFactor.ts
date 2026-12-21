import { MigrationInterface, QueryRunner } from "typeorm";

export class ConsoleRolesAndAdminTwoFactor1792000000000 implements MigrationInterface {
    name = 'ConsoleRolesAndAdminTwoFactor1792000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "admin_users" DROP CONSTRAINT "admin_users_role_check"`);
        await queryRunner.query(`UPDATE "admin_users" SET "role" = 'approver' WHERE "role" = 'admin'`);
        await queryRunner.query(`UPDATE "admin_users" SET "role" = 'operations', "is_active" = false WHERE "role" = 'viewer'`);
        await queryRunner.query(`UPDATE "admin_refresh_tokens" SET "revoked_at" = now() WHERE "revoked_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "admin_users" ALTER COLUMN "role" SET DEFAULT 'operations'`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD "partner_id" uuid`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD "invite_token_hash" text`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD "invite_expires_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD "two_factor_secret" text`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD "two_factor_enabled_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD "two_factor_last_step" bigint`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD "two_factor_recovery_hashes" jsonb NOT NULL DEFAULT '[]'::jsonb`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_role_check" CHECK ("role" in ('super_admin', 'approver', 'operations', 'insurer'))`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_insurer_partner_check" CHECK ("role" <> 'insurer' or "partner_id" is not null)`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD CONSTRAINT "FK_admin_users_partner" FOREIGN KEY ("partner_id") REFERENCES "insurance_partners"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "admin_users" DROP CONSTRAINT "FK_admin_users_partner"`);
        await queryRunner.query(`ALTER TABLE "admin_users" DROP CONSTRAINT "admin_users_insurer_partner_check"`);
        await queryRunner.query(`ALTER TABLE "admin_users" DROP CONSTRAINT "admin_users_role_check"`);
        await queryRunner.query(`DELETE FROM "admin_users" WHERE "role" = 'insurer'`);
        await queryRunner.query(`UPDATE "admin_users" SET "role" = 'admin' WHERE "role" = 'approver'`);
        await queryRunner.query(`ALTER TABLE "admin_users" DROP COLUMN "two_factor_recovery_hashes"`);
        await queryRunner.query(`ALTER TABLE "admin_users" DROP COLUMN "two_factor_last_step"`);
        await queryRunner.query(`ALTER TABLE "admin_users" DROP COLUMN "two_factor_enabled_at"`);
        await queryRunner.query(`ALTER TABLE "admin_users" DROP COLUMN "two_factor_secret"`);
        await queryRunner.query(`ALTER TABLE "admin_users" DROP COLUMN "invite_expires_at"`);
        await queryRunner.query(`ALTER TABLE "admin_users" DROP COLUMN "invite_token_hash"`);
        await queryRunner.query(`ALTER TABLE "admin_users" DROP COLUMN "partner_id"`);
        await queryRunner.query(`ALTER TABLE "admin_users" ALTER COLUMN "role" SET DEFAULT 'viewer'`);
        await queryRunner.query(`ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_role_check" CHECK ("role" in ('super_admin', 'admin', 'operations', 'viewer'))`);
    }
}

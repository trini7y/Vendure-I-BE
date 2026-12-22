import { MigrationInterface, QueryRunner } from "typeorm";

export class PolicyDocuments1792600000000 implements MigrationInterface {
    name = 'PolicyDocuments1792600000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "policy_documents" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "policy_id" uuid NOT NULL, "kind" text NOT NULL, "name" text NOT NULL, "storage_key" text NOT NULL, "content_type" text NOT NULL, "size_bytes" integer NOT NULL, "uploaded_by_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "policy_documents_kind_check" CHECK ("kind" in ('schedule', 'certificate', 'endorsement', 'other')), CONSTRAINT "PK_policy_documents" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "policy_documents_policy_idx" ON "policy_documents" ("policy_id", "created_at")`);
        await queryRunner.query(`ALTER TABLE "policy_documents" ADD CONSTRAINT "FK_policy_documents_policy" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "policy_documents" ADD CONSTRAINT "FK_policy_documents_uploaded_by" FOREIGN KEY ("uploaded_by_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "policy_documents" DROP CONSTRAINT "FK_policy_documents_uploaded_by"`);
        await queryRunner.query(`ALTER TABLE "policy_documents" DROP CONSTRAINT "FK_policy_documents_policy"`);
        await queryRunner.query(`DROP INDEX "public"."policy_documents_policy_idx"`);
        await queryRunner.query(`DROP TABLE "policy_documents"`);
    }
}

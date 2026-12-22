import { MigrationInterface, QueryRunner } from "typeorm";

export class ApprovalRequests1792400000000 implements MigrationInterface {
    name = 'ApprovalRequests1792400000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "approval_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "reference" text NOT NULL, "kind" text NOT NULL, "status" text NOT NULL DEFAULT 'pending', "entity_type" text NOT NULL, "entity_id" uuid NOT NULL, "object_label" text NOT NULL, "title" text NOT NULL, "before_text" text, "after_text" text, "reason" text NOT NULL, "partner_reference" text, "amount_minor" bigint, "payload" jsonb NOT NULL DEFAULT '{}'::jsonb, "requested_by_id" uuid NOT NULL, "decided_by_id" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "decision_note" text, "applied_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "approval_requests_reference_unique" UNIQUE ("reference"), CONSTRAINT "approval_requests_kind_check" CHECK ("kind" in ('order_line_refund', 'order_line_replace', 'product_update', 'product_publish', 'product_unpublish', 'product_archive')), CONSTRAINT "approval_requests_status_check" CHECK ("status" in ('pending', 'approved', 'rejected', 'cancelled')), CONSTRAINT "PK_approval_requests" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "approval_requests_status_idx" ON "approval_requests" ("status", "created_at")`);
        await queryRunner.query(`CREATE UNIQUE INDEX "approval_requests_one_pending" ON "approval_requests" ("entity_type", "entity_id") WHERE "status" = 'pending'`);
        await queryRunner.query(`ALTER TABLE "approval_requests" ADD CONSTRAINT "FK_approval_requests_requested_by" FOREIGN KEY ("requested_by_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "approval_requests" ADD CONSTRAINT "FK_approval_requests_decided_by" FOREIGN KEY ("decided_by_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "approval_requests" DROP CONSTRAINT "FK_approval_requests_decided_by"`);
        await queryRunner.query(`ALTER TABLE "approval_requests" DROP CONSTRAINT "FK_approval_requests_requested_by"`);
        await queryRunner.query(`DROP INDEX "public"."approval_requests_one_pending"`);
        await queryRunner.query(`DROP INDEX "public"."approval_requests_status_idx"`);
        await queryRunner.query(`DROP TABLE "approval_requests"`);
    }
}

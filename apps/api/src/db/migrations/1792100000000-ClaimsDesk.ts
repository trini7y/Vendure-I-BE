import { MigrationInterface, QueryRunner } from "typeorm";

export class ClaimsDesk1792100000000 implements MigrationInterface {
    name = 'ClaimsDesk1792100000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "claims" ADD "insurer_reference" text`);
        await queryRunner.query(`ALTER TABLE "claims" ADD "acknowledged_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "claims" ADD "decision_outcome" text`);
        await queryRunner.query(`ALTER TABLE "claims" ADD "decision_note" text`);
        await queryRunner.query(`ALTER TABLE "claims" ADD "decided_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "claims" ADD "escalated_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "claims" ADD CONSTRAINT "claims_decision_outcome_check" CHECK ("decision_outcome" is null or "decision_outcome" in ('approved', 'partly_approved', 'declined'))`);
        await queryRunner.query(`UPDATE "claims" SET "acknowledged_at" = "updated_at" WHERE "status" in ('in_review', 'approved', 'rejected')`);
        await queryRunner.query(`UPDATE "claims" SET "decided_at" = "updated_at", "decision_outcome" = CASE "status" WHEN 'approved' THEN 'approved' ELSE 'declined' END WHERE "status" in ('approved', 'rejected')`);

        await queryRunner.query(`CREATE TABLE "claim_messages" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "claim_id" uuid NOT NULL, "kind" text NOT NULL, "body" text NOT NULL, "author_admin_id" uuid, "author_name" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "claim_messages_kind_check" CHECK ("kind" in ('staff', 'note', 'customer', 'insurer')), CONSTRAINT "PK_claim_messages" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "claim_messages_claim_idx" ON "claim_messages" ("claim_id", "created_at")`);
        await queryRunner.query(`ALTER TABLE "claim_messages" ADD CONSTRAINT "FK_claim_messages_claim" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "claim_messages" ADD CONSTRAINT "FK_claim_messages_author" FOREIGN KEY ("author_admin_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "claim_handoff_attempts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "claim_id" uuid NOT NULL, "channel" text NOT NULL, "result" text NOT NULL, "actor_admin_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "claim_handoff_attempts_channel_check" CHECK ("channel" in ('email', 'api')), CONSTRAINT "PK_claim_handoff_attempts" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "claim_handoff_attempts_claim_idx" ON "claim_handoff_attempts" ("claim_id", "created_at")`);
        await queryRunner.query(`ALTER TABLE "claim_handoff_attempts" ADD CONSTRAINT "FK_claim_handoff_attempts_claim" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "claim_handoff_attempts" ADD CONSTRAINT "FK_claim_handoff_attempts_actor" FOREIGN KEY ("actor_admin_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "claim_evidence_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "claim_id" uuid NOT NULL, "items" jsonb NOT NULL, "due_date" date NOT NULL, "requested_by_admin_id" uuid, "fulfilled_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_claim_evidence_requests" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "claim_evidence_requests_claim_idx" ON "claim_evidence_requests" ("claim_id", "created_at")`);
        await queryRunner.query(`ALTER TABLE "claim_evidence_requests" ADD CONSTRAINT "FK_claim_evidence_requests_claim" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "claim_evidence_requests" ADD CONSTRAINT "FK_claim_evidence_requests_admin" FOREIGN KEY ("requested_by_admin_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "claim_evidence_requests"`);
        await queryRunner.query(`DROP TABLE "claim_handoff_attempts"`);
        await queryRunner.query(`DROP TABLE "claim_messages"`);
        await queryRunner.query(`ALTER TABLE "claims" DROP CONSTRAINT "claims_decision_outcome_check"`);
        await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "escalated_at"`);
        await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "decided_at"`);
        await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "decision_note"`);
        await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "decision_outcome"`);
        await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "acknowledged_at"`);
        await queryRunner.query(`ALTER TABLE "claims" DROP COLUMN "insurer_reference"`);
    }
}

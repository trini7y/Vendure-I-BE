import { MigrationInterface, QueryRunner } from "typeorm";

export class QuotesAndOrders1792300000000 implements MigrationInterface {
    name = 'QuotesAndOrders1792300000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "quotes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "reference" text NOT NULL, "product_id" uuid NOT NULL, "customer_id" uuid, "eligibility" jsonb NOT NULL, "answers" jsonb NOT NULL, "result" text NOT NULL, "reason" text, "summary" text NOT NULL, "lengths" jsonb NOT NULL DEFAULT '[]'::jsonb, "pay_plans" jsonb NOT NULL DEFAULT '[]'::jsonb, "excess_minor" bigint, "details" jsonb NOT NULL DEFAULT '[]'::jsonb, "start_date" date, "terms_version" integer NOT NULL, "held_until" TIMESTAMP WITH TIME ZONE NOT NULL, "status" text NOT NULL DEFAULT 'open', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "quotes_reference_unique" UNIQUE ("reference"), CONSTRAINT "quotes_result_check" CHECK ("result" in ('quote', 'review', 'declined')), CONSTRAINT "quotes_status_check" CHECK ("status" in ('open', 'ordered', 'superseded')), CONSTRAINT "PK_quotes" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "quotes_customer_idx" ON "quotes" ("customer_id", "created_at")`);
        await queryRunner.query(`ALTER TABLE "quotes" ADD CONSTRAINT "FK_quotes_product" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "quotes" ADD CONSTRAINT "FK_quotes_customer" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "orders" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "reference" text NOT NULL, "customer_id" uuid NOT NULL, "status" text NOT NULL DEFAULT 'pending_payment', "currency" text NOT NULL DEFAULT 'NGN', "total_today_minor" bigint NOT NULL, "contact" jsonb NOT NULL DEFAULT '{}'::jsonb, "client_reference" text, "paid_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "orders_reference_unique" UNIQUE ("reference"), CONSTRAINT "orders_status_check" CHECK ("status" in ('pending_payment', 'paid', 'payment_failed', 'cancelled')), CONSTRAINT "orders_total_non_negative_check" CHECK ("total_today_minor" >= 0), CONSTRAINT "PK_orders" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "orders_customer_idx" ON "orders" ("customer_id", "created_at")`);
        await queryRunner.query(`ALTER TABLE "orders" ADD CONSTRAINT "FK_orders_customer" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "order_lines" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "order_id" uuid NOT NULL, "kind" text NOT NULL, "product_id" uuid NOT NULL, "quote_id" uuid, "plan_id" uuid, "description" text NOT NULL, "months" integer, "pay_plan" text, "premium_minor" bigint NOT NULL, "instalment_count" integer NOT NULL DEFAULT 1, "instalment_minor" bigint NOT NULL, "total_minor" bigint NOT NULL, "today_minor" bigint NOT NULL, "start_date" date, "status" text NOT NULL DEFAULT 'pending', "policy_id" uuid, "subscription_id" uuid, "fulfilment_error" text, "insurer_reference" text, "decline_reason" text, "chased_at" TIMESTAMP WITH TIME ZONE, "decided_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "order_lines_kind_check" CHECK ("kind" in ('policy', 'subscription')), CONSTRAINT "order_lines_status_check" CHECK ("status" in ('pending', 'paid', 'awaiting_insurer', 'issued', 'declined', 'active', 'fulfilment_failed', 'refunded', 'cancelled')), CONSTRAINT "order_lines_pay_plan_check" CHECK ("pay_plan" is null or "pay_plan" in ('once', 'half', 'monthly')), CONSTRAINT "PK_order_lines" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "order_lines_order_idx" ON "order_lines" ("order_id")`);
        await queryRunner.query(`CREATE UNIQUE INDEX "order_lines_quote_unique" ON "order_lines" ("quote_id") WHERE "quote_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "order_lines" ADD CONSTRAINT "FK_order_lines_order" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_lines" ADD CONSTRAINT "FK_order_lines_product" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_lines" ADD CONSTRAINT "FK_order_lines_quote" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_lines" ADD CONSTRAINT "FK_order_lines_plan" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_lines" ADD CONSTRAINT "FK_order_lines_policy" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_lines" ADD CONSTRAINT "FK_order_lines_subscription" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "transactions" ADD "order_id" uuid`);
        await queryRunner.query(`ALTER TABLE "transactions" ADD CONSTRAINT "FK_transactions_order" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "transactions" DROP CONSTRAINT "transactions_purpose_check"`);
        await queryRunner.query(`ALTER TABLE "transactions" ADD CONSTRAINT "transactions_purpose_check" CHECK ("purpose" in ('subscription', 'policy', 'order'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "transactions" DROP CONSTRAINT "transactions_purpose_check"`);
        await queryRunner.query(`ALTER TABLE "transactions" ADD CONSTRAINT "transactions_purpose_check" CHECK ("purpose" in ('subscription', 'policy'))`);
        await queryRunner.query(`ALTER TABLE "transactions" DROP CONSTRAINT "FK_transactions_order"`);
        await queryRunner.query(`ALTER TABLE "transactions" DROP COLUMN "order_id"`);
        await queryRunner.query(`DROP TABLE "order_lines"`);
        await queryRunner.query(`DROP TABLE "orders"`);
        await queryRunner.query(`DROP TABLE "quotes"`);
    }
}

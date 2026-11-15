import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateBilling1731800000000 implements MigrationInterface {
  name = 'CreateBilling1731800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "purchase_type_enum" AS ENUM ('INITIAL_ACTIVATION', 'UPGRADE');
    `);
    await queryRunner.query(`
      CREATE TYPE "purchase_status_enum" AS ENUM (
        'PENDING', 'PAYMENT_REPORTED', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED'
      );
    `);
    await queryRunner.query(`
      CREATE TYPE "payment_attempt_status_enum" AS ENUM ('REPORTED', 'VERIFIED', 'REJECTED');
    `);

    await queryRunner.query(`
      CREATE TABLE "billing_plans" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "name" character varying(100) NOT NULL,
        "code" character varying(50) NOT NULL,
        "description" text,
        "member_limit" integer NOT NULL,
        "price" numeric(18,2) NOT NULL CHECK ("price" >= 0),
        "currency" character varying(3) NOT NULL DEFAULT 'NGN',
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_billing_plans" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_billing_plans_code" UNIQUE ("code"),
        CONSTRAINT "CHK_billing_plans_member_limit" CHECK ("member_limit" > 0)
      );
    `);

    await queryRunner.query(`
      INSERT INTO "billing_plans" ("name", "code", "description", "member_limit", "price", "is_active")
      VALUES
        ('Starter', 'STARTER', 'Up to 10 members, one-time round activation', 10, '1000.00', true),
        ('Standard', 'STANDARD', 'Up to 20 members, one-time round activation', 20, '2000.00', true),
        ('Premium', 'PREMIUM', 'Up to 50 members, one-time round activation', 50, '3500.00', true),
        ('Enterprise', 'ENTERPRISE', 'Custom member limit and price — configure before enabling', 1000, '0.00', false);
    `);

    await queryRunner.query(`
      CREATE TABLE "group_purchases" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "group_id" uuid NOT NULL,
        "group_round_id" uuid NOT NULL,
        "billing_plan_id" uuid NOT NULL,
        "previous_plan_id" uuid,
        "purchase_type" "purchase_type_enum" NOT NULL DEFAULT 'INITIAL_ACTIVATION',
        "amount_due" numeric(18,2) NOT NULL CHECK ("amount_due" >= 0),
        "amount_paid" numeric(18,2) NOT NULL DEFAULT 0 CHECK ("amount_paid" >= 0),
        "currency" character varying(3) NOT NULL DEFAULT 'NGN',
        "status" "purchase_status_enum" NOT NULL DEFAULT 'PENDING',
        "payment_reference" character varying(150),
        "paid_at" TIMESTAMPTZ,
        "verified_by" uuid,
        "verified_at" TIMESTAMPTZ,
        "idempotency_key" character varying(150) NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_group_purchases" PRIMARY KEY ("id"),
        CONSTRAINT "FK_group_purchases_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_group_purchases_group" FOREIGN KEY ("group_id")
          REFERENCES "groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_group_purchases_round" FOREIGN KEY ("group_round_id")
          REFERENCES "group_rounds"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_group_purchases_plan" FOREIGN KEY ("billing_plan_id")
          REFERENCES "billing_plans"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_group_purchases_previous_plan" FOREIGN KEY ("previous_plan_id")
          REFERENCES "billing_plans"("id") ON DELETE RESTRICT,
        CONSTRAINT "UQ_group_purchases_idempotency" UNIQUE ("user_id", "idempotency_key")
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_group_purchases_user_created" ON "group_purchases" ("user_id", "created_at" DESC);
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_group_purchases_round" ON "group_purchases" ("group_round_id");
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_group_purchases_status" ON "group_purchases" ("status");
    `);

    await queryRunner.query(`
      CREATE TABLE "group_purchase_payments" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "group_purchase_id" uuid NOT NULL,
        "amount" numeric(18,2) NOT NULL CHECK ("amount" > 0),
        "currency" character varying(3) NOT NULL DEFAULT 'NGN',
        "payment_method" character varying(50) NOT NULL,
        "payment_reference" character varying(150),
        "evidence_file_key" text,
        "status" "payment_attempt_status_enum" NOT NULL DEFAULT 'REPORTED',
        "reported_by" uuid NOT NULL,
        "verified_by" uuid,
        "verified_at" TIMESTAMPTZ,
        "rejection_reason" text,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_group_purchase_payments" PRIMARY KEY ("id"),
        CONSTRAINT "FK_group_purchase_payments_purchase" FOREIGN KEY ("group_purchase_id")
          REFERENCES "group_purchases"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_group_purchase_payments_reporter" FOREIGN KEY ("reported_by")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_group_purchase_payments_verifier" FOREIGN KEY ("verified_by")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_group_purchase_payments_reference"
        ON "group_purchase_payments" ("payment_reference")
        WHERE "payment_reference" IS NOT NULL;
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_group_purchase_payments_purchase"
        ON "group_purchase_payments" ("group_purchase_id", "created_at" DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "group_purchase_payments"`);
    await queryRunner.query(`DROP TABLE "group_purchases"`);
    await queryRunner.query(`DROP TABLE "billing_plans"`);
    await queryRunner.query(`DROP TYPE "payment_attempt_status_enum"`);
    await queryRunner.query(`DROP TYPE "purchase_status_enum"`);
    await queryRunner.query(`DROP TYPE "purchase_type_enum"`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePayoutsReceipts1732200000000 implements MigrationInterface {
  name = 'CreatePayoutsReceipts1732200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "payout_status_enum" AS ENUM (
        'PENDING', 'SENT', 'CONFIRMED_BY_MEMBER',
        'CONFIRMED_BY_ORGANISER', 'DISPUTED', 'CANCELLED'
      );
    `);
    await queryRunner.query(`
      CREATE TYPE "payout_type_enum" AS ENUM (
        'ROTATIONAL', 'TARGET_DISTRIBUTION', 'REFUND'
      );
    `);
    await queryRunner.query(`
      CREATE TYPE "receipt_generation_status_enum" AS ENUM (
        'GENERATING', 'AVAILABLE', 'FAILED', 'SUPERSEDED'
      );
    `);
    await queryRunner.query(`
      CREATE TYPE "payout_dispute_status_enum" AS ENUM (
        'OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED'
      );
    `);

    await queryRunner.query(`
      CREATE TABLE "payouts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "group_id" uuid NOT NULL,
        "group_round_id" uuid NOT NULL,
        "membership_id" uuid NOT NULL,
        "cycle_id" uuid,
        "distribution_id" uuid,
        "payout_type" "payout_type_enum" NOT NULL DEFAULT 'ROTATIONAL',
        "amount_expected" numeric(18,2) NOT NULL CHECK ("amount_expected" >= 0),
        "amount_sent" numeric(18,2) CHECK ("amount_sent" >= 0),
        "currency" character varying(3) NOT NULL DEFAULT 'NGN',
        "status" "payout_status_enum" NOT NULL DEFAULT 'PENDING',
        "sent_by" uuid,
        "sent_at" TIMESTAMPTZ,
        "payment_reference" character varying(150),
        "payment_method" character varying(50),
        "payment_date" TIMESTAMPTZ,
        "note" text,
        "confirmation_deadline" TIMESTAMPTZ,
        "member_confirmed_at" TIMESTAMPTZ,
        "member_confirmed_by" uuid,
        "organiser_confirmed_at" TIMESTAMPTZ,
        "organiser_confirmed_by" uuid,
        "organiser_confirmation_reason" text,
        "cancelled_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payouts" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payouts_group" FOREIGN KEY ("group_id")
          REFERENCES "groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_payouts_round" FOREIGN KEY ("group_round_id")
          REFERENCES "group_rounds"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_payouts_membership" FOREIGN KEY ("membership_id")
          REFERENCES "memberships"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_payouts_cycle" FOREIGN KEY ("cycle_id")
          REFERENCES "contribution_cycles"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_payouts_sent_by" FOREIGN KEY ("sent_by")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_payouts_member_confirmed_by" FOREIGN KEY ("member_confirmed_by")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_payouts_organiser_confirmed_by" FOREIGN KEY ("organiser_confirmed_by")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_payouts_cycle"
        ON "payouts" ("cycle_id") WHERE "cycle_id" IS NOT NULL;
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_payouts_round_status" ON "payouts" ("group_round_id", "status");
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_payouts_membership" ON "payouts" ("membership_id", "created_at" DESC);
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_payouts_confirmation_deadline"
        ON "payouts" ("confirmation_deadline") WHERE "status" = 'SENT';
    `);

    await queryRunner.query(`
      CREATE TABLE "payout_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "payout_id" uuid NOT NULL,
        "actor_user_id" uuid,
        "action" character varying(50) NOT NULL,
        "previous_status" character varying(40),
        "new_status" character varying(40) NOT NULL,
        "reason" text,
        "evidence_file_key" text,
        "metadata" jsonb,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payout_events" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payout_events_payout" FOREIGN KEY ("payout_id")
          REFERENCES "payouts"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_payout_events_actor" FOREIGN KEY ("actor_user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_payout_events_payout"
        ON "payout_events" ("payout_id", "created_at");
    `);

    await queryRunner.query(`
      CREATE TABLE "payout_disputes" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "payout_id" uuid NOT NULL,
        "raised_by" uuid NOT NULL,
        "reason" text NOT NULL,
        "status" "payout_dispute_status_enum" NOT NULL DEFAULT 'OPEN',
        "resolution" text,
        "resolved_by" uuid,
        "resolved_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payout_disputes" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payout_disputes_payout" FOREIGN KEY ("payout_id")
          REFERENCES "payouts"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_payout_disputes_raised_by" FOREIGN KEY ("raised_by")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_payout_disputes_resolved_by" FOREIGN KEY ("resolved_by")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_payout_disputes_status" ON "payout_disputes" ("status", "created_at");
    `);

    await queryRunner.query(`
      CREATE TABLE "payout_receipts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "payout_id" uuid NOT NULL,
        "receipt_number" character varying(100) NOT NULL,
        "generation_status" "receipt_generation_status_enum" NOT NULL DEFAULT 'GENERATING',
        "file_key" text,
        "version" integer NOT NULL DEFAULT 1,
        "generated_at" TIMESTAMPTZ,
        "failure_reason" text,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payout_receipts" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_payout_receipt_payout" UNIQUE ("payout_id"),
        CONSTRAINT "UQ_payout_receipt_number" UNIQUE ("receipt_number"),
        CONSTRAINT "FK_payout_receipts_payout" FOREIGN KEY ("payout_id")
          REFERENCES "payouts"("id") ON DELETE RESTRICT
      );
    `);

    await queryRunner.query(`
      CREATE SEQUENCE IF NOT EXISTS "receipt_number_seq" START WITH 1;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP SEQUENCE "receipt_number_seq"`);
    await queryRunner.query(`DROP TABLE "payout_receipts"`);
    await queryRunner.query(`DROP TABLE "payout_disputes"`);
    await queryRunner.query(`DROP TABLE "payout_events"`);
    await queryRunner.query(`DROP TABLE "payouts"`);
    await queryRunner.query(`DROP TYPE "payout_dispute_status_enum"`);
    await queryRunner.query(`DROP TYPE "receipt_generation_status_enum"`);
    await queryRunner.query(`DROP TYPE "payout_type_enum"`);
    await queryRunner.query(`DROP TYPE "payout_status_enum"`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateContributionsAndCycles1732100000000
  implements MigrationInterface
{
  name = 'CreateContributionsAndCycles1732100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "contribution_status_enum" AS ENUM (
        'EXPECTED', 'REPORTED', 'VERIFIED', 'REJECTED', 'OVERDUE', 'REVERSED'
      );
    `);
    await queryRunner.query(`
      CREATE TYPE "contribution_type_enum" AS ENUM ('ROTATIONAL', 'TARGET_BASED');
    `);
    await queryRunner.query(`
      CREATE TYPE "cycle_status_enum" AS ENUM ('UPCOMING', 'OPEN', 'CLOSED', 'CANCELLED');
    `);

    await queryRunner.query(`
      CREATE TABLE "contribution_cycles" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "group_round_id" uuid NOT NULL,
        "cycle_number" integer NOT NULL CHECK ("cycle_number" > 0),
        "beneficiary_membership_id" uuid,
        "due_date" date NOT NULL,
        "cycle_start_date" date NOT NULL,
        "cycle_end_date" date NOT NULL,
        "status" "cycle_status_enum" NOT NULL DEFAULT 'UPCOMING',
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_contribution_cycles" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_contribution_cycles_round_number"
          UNIQUE ("group_round_id", "cycle_number"),
        CONSTRAINT "FK_contribution_cycles_round" FOREIGN KEY ("group_round_id")
          REFERENCES "group_rounds"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_contribution_cycles_beneficiary" FOREIGN KEY ("beneficiary_membership_id")
          REFERENCES "memberships"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_contribution_cycles_due"
        ON "contribution_cycles" ("group_round_id", "due_date");
    `);

    await queryRunner.query(`
      CREATE TABLE "contributions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "group_id" uuid NOT NULL,
        "group_round_id" uuid NOT NULL,
        "membership_id" uuid NOT NULL,
        "cycle_id" uuid,
        "contribution_type" "contribution_type_enum" NOT NULL,
        "amount_expected" numeric(18,2) NOT NULL CHECK ("amount_expected" >= 0),
        "amount_reported" numeric(18,2) CHECK ("amount_reported" >= 0),
        "amount_verified" numeric(18,2) CHECK ("amount_verified" >= 0),
        "currency" character varying(3) NOT NULL DEFAULT 'NGN',
        "status" "contribution_status_enum" NOT NULL DEFAULT 'EXPECTED',
        "due_at" TIMESTAMPTZ,
        "payment_method" character varying(50),
        "payment_channel" character varying(50),
        "payment_date" TIMESTAMPTZ,
        "payment_reference" character varying(150),
        "note" text,
        "reported_at" TIMESTAMPTZ,
        "verified_at" TIMESTAMPTZ,
        "verified_by" uuid,
        "rejected_at" TIMESTAMPTZ,
        "rejection_reason" text,
        "reversed_at" TIMESTAMPTZ,
        "reversal_reason" text,
        "recorded_by" uuid,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_contributions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_contributions_group" FOREIGN KEY ("group_id")
          REFERENCES "groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_contributions_round" FOREIGN KEY ("group_round_id")
          REFERENCES "group_rounds"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_contributions_membership" FOREIGN KEY ("membership_id")
          REFERENCES "memberships"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_contributions_cycle" FOREIGN KEY ("cycle_id")
          REFERENCES "contribution_cycles"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_contributions_verifier" FOREIGN KEY ("verified_by")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_contributions_recorder" FOREIGN KEY ("recorded_by")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_contributions_round_status"
        ON "contributions" ("group_round_id", "status");
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_contributions_membership"
        ON "contributions" ("membership_id", "created_at" DESC);
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_contributions_membership_cycle"
        ON "contributions" ("membership_id", "cycle_id")
        WHERE "cycle_id" IS NOT NULL;
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_contributions_membership_round_nocycle"
        ON "contributions" ("membership_id", "group_round_id")
        WHERE "cycle_id" IS NULL;
    `);

    await queryRunner.query(`
      CREATE TABLE "contribution_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "contribution_id" uuid NOT NULL,
        "actor_user_id" uuid,
        "previous_status" character varying(30),
        "new_status" character varying(30) NOT NULL,
        "action" character varying(50) NOT NULL,
        "reason" text,
        "metadata" jsonb,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_contribution_events" PRIMARY KEY ("id"),
        CONSTRAINT "FK_contribution_events_contribution" FOREIGN KEY ("contribution_id")
          REFERENCES "contributions"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_contribution_events_actor" FOREIGN KEY ("actor_user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_contribution_events_contribution"
        ON "contribution_events" ("contribution_id", "created_at");
    `);

    await queryRunner.query(`
      CREATE TABLE "contribution_evidence" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "contribution_id" uuid NOT NULL,
        "uploaded_by" uuid NOT NULL,
        "file_key" text NOT NULL,
        "original_filename" character varying(255) NOT NULL,
        "mime_type" character varying(100) NOT NULL,
        "file_size" bigint NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_contribution_evidence" PRIMARY KEY ("id"),
        CONSTRAINT "FK_contribution_evidence_contribution" FOREIGN KEY ("contribution_id")
          REFERENCES "contributions"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_contribution_evidence_uploader" FOREIGN KEY ("uploaded_by")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "contribution_evidence"`);
    await queryRunner.query(`DROP TABLE "contribution_events"`);
    await queryRunner.query(`DROP TABLE "contributions"`);
    await queryRunner.query(`DROP TABLE "contribution_cycles"`);
    await queryRunner.query(`DROP TYPE "cycle_status_enum"`);
    await queryRunner.query(`DROP TYPE "contribution_type_enum"`);
    await queryRunner.query(`DROP TYPE "contribution_status_enum"`);
  }
}

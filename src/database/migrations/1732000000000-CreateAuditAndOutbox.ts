import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAuditAndOutbox1732000000000 implements MigrationInterface {
  name = 'CreateAuditAndOutbox1732000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "audit_logs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid,
        "group_id" uuid,
        "group_round_id" uuid,
        "action" character varying(150) NOT NULL,
        "entity_type" character varying(100) NOT NULL,
        "entity_id" uuid,
        "old_values" jsonb,
        "new_values" jsonb,
        "ip_address" inet,
        "user_agent" text,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_audit_logs" PRIMARY KEY ("id"),
        CONSTRAINT "FK_audit_logs_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_audit_logs_group" FOREIGN KEY ("group_id")
          REFERENCES "groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_audit_logs_round" FOREIGN KEY ("group_round_id")
          REFERENCES "group_rounds"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_audit_logs_entity" ON "audit_logs" ("entity_type", "entity_id");
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_audit_logs_user_created" ON "audit_logs" ("user_id", "created_at" DESC);
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_audit_logs_group_created" ON "audit_logs" ("group_id", "created_at" DESC);
    `);

    await queryRunner.query(`
      CREATE TABLE "financial_audit_logs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "actor_user_id" uuid,
        "group_id" uuid,
        "group_round_id" uuid,
        "entity_type" character varying(80) NOT NULL,
        "entity_id" uuid NOT NULL,
        "action" character varying(100) NOT NULL,
        "previous_state" jsonb,
        "new_state" jsonb,
        "reason" text,
        "request_id" character varying(150),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_financial_audit_logs" PRIMARY KEY ("id"),
        CONSTRAINT "FK_financial_audit_actor" FOREIGN KEY ("actor_user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_financial_audit_group" FOREIGN KEY ("group_id")
          REFERENCES "groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_financial_audit_round" FOREIGN KEY ("group_round_id")
          REFERENCES "group_rounds"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_financial_audit_entity"
        ON "financial_audit_logs" ("entity_type", "entity_id", "created_at" DESC);
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_financial_audit_group"
        ON "financial_audit_logs" ("group_id", "created_at" DESC);
    `);

    await queryRunner.query(`
      CREATE TYPE "outbox_status_enum" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED');
    `);
    await queryRunner.query(`
      CREATE TABLE "outbox_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "event_type" character varying(100) NOT NULL,
        "aggregate_type" character varying(80) NOT NULL,
        "aggregate_id" uuid NOT NULL,
        "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "status" "outbox_status_enum" NOT NULL DEFAULT 'PENDING',
        "attempts" integer NOT NULL DEFAULT 0,
        "available_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "processed_at" TIMESTAMPTZ,
        "last_error" text,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_outbox_events" PRIMARY KEY ("id")
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_outbox_events_status_available"
        ON "outbox_events" ("status", "available_at");
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_outbox_events_aggregate"
        ON "outbox_events" ("aggregate_type", "aggregate_id", "created_at" DESC);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "outbox_events"`);
    await queryRunner.query(`DROP TYPE "outbox_status_enum"`);
    await queryRunner.query(`DROP TABLE "financial_audit_logs"`);
    await queryRunner.query(`DROP TABLE "audit_logs"`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateEntitlements1731900000000 implements MigrationInterface {
  name = 'CreateEntitlements1731900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "entitlement_type_enum" AS ENUM ('FREE_STARTER');
    `);
    await queryRunner.query(`
      CREATE TYPE "entitlement_status_enum" AS ENUM ('AVAILABLE', 'RESERVED', 'USED', 'REVOKED');
    `);
    await queryRunner.query(`
      CREATE TYPE "entitlement_event_type_enum" AS ENUM (
        'RESERVED', 'RELEASED', 'CONSUMED', 'ACTIVATION_FAILED', 'ADMIN_CORRECTION'
      );
    `);

    await queryRunner.query(`
      CREATE TABLE "free_entitlements" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "entitlement_type" "entitlement_type_enum" NOT NULL DEFAULT 'FREE_STARTER',
        "status" "entitlement_status_enum" NOT NULL DEFAULT 'AVAILABLE',
        "reserved_group_id" uuid,
        "reserved_round_id" uuid,
        "used_group_round_id" uuid,
        "reserved_at" TIMESTAMPTZ,
        "reservation_expires_at" TIMESTAMPTZ,
        "used_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_free_entitlements" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_free_entitlement_user_type" UNIQUE ("user_id", "entitlement_type"),
        CONSTRAINT "FK_free_entitlements_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_free_entitlements_reserved_group" FOREIGN KEY ("reserved_group_id")
          REFERENCES "groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_free_entitlements_reserved_round" FOREIGN KEY ("reserved_round_id")
          REFERENCES "group_rounds"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_free_entitlements_used_round" FOREIGN KEY ("used_group_round_id")
          REFERENCES "group_rounds"("id") ON DELETE RESTRICT
      );
    `);

    await queryRunner.query(`
      CREATE TABLE "free_entitlement_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "entitlement_id" uuid NOT NULL,
        "event_type" "entitlement_event_type_enum" NOT NULL,
        "actor_user_id" uuid,
        "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_free_entitlement_events" PRIMARY KEY ("id"),
        CONSTRAINT "FK_free_entitlement_events_entitlement" FOREIGN KEY ("entitlement_id")
          REFERENCES "free_entitlements"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_free_entitlement_events_actor" FOREIGN KEY ("actor_user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_free_entitlement_events_entitlement"
        ON "free_entitlement_events" ("entitlement_id", "created_at");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "free_entitlement_events"`);
    await queryRunner.query(`DROP TABLE "free_entitlements"`);
    await queryRunner.query(`DROP TYPE "entitlement_event_type_enum"`);
    await queryRunner.query(`DROP TYPE "entitlement_status_enum"`);
    await queryRunner.query(`DROP TYPE "entitlement_type_enum"`);
  }
}

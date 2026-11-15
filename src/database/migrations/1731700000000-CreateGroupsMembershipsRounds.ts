import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateGroupsMembershipsRounds1731700000000
  implements MigrationInterface
{
  name = 'CreateGroupsMembershipsRounds1731700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "group_type_enum" AS ENUM ('ROTATIONAL', 'TARGET_BASED');
    `);
    await queryRunner.query(`
      CREATE TYPE "collection_method_enum" AS ENUM (
        'ORGANISER_COLLECTION', 'DIRECT_BENEFICIARY_COLLECTION'
      );
    `);
    await queryRunner.query(`
      CREATE TYPE "group_status_enum" AS ENUM ('ACTIVE', 'SUSPENDED', 'CLOSED');
    `);
    await queryRunner.query(`
      CREATE TYPE "membership_status_enum" AS ENUM (
        'INVITED', 'PENDING', 'ACTIVE', 'WITHDRAWAL_PENDING', 'WITHDRAWN', 'REMOVED'
      );
    `);
    await queryRunner.query(`
      CREATE TYPE "membership_role_enum" AS ENUM ('ORGANISER', 'MEMBER');
    `);
    await queryRunner.query(`
      CREATE TYPE "invitation_status_enum" AS ENUM (
        'PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED'
      );
    `);
    await queryRunner.query(`
      CREATE TYPE "round_status_enum" AS ENUM (
        'DRAFT', 'PENDING_PAYMENT', 'ACTIVE', 'IN_PROGRESS',
        'AWAITING_DISTRIBUTION', 'COMPLETED', 'CANCELLED'
      );
    `);

    await queryRunner.query(`
      CREATE TABLE "groups" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "owner_id" uuid NOT NULL,
        "name" character varying(100) NOT NULL,
        "description" text,
        "group_type" "group_type_enum" NOT NULL,
        "collection_method" "collection_method_enum" NOT NULL,
        "currency" character varying(3) NOT NULL DEFAULT 'NGN',
        "status" "group_status_enum" NOT NULL DEFAULT 'ACTIVE',
        "settings" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_groups" PRIMARY KEY ("id"),
        CONSTRAINT "FK_groups_owner" FOREIGN KEY ("owner_id")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_groups_owner" ON "groups" ("owner_id");
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_groups_status" ON "groups" ("status");
    `);

    await queryRunner.query(`
      CREATE TABLE "memberships" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "group_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "status" "membership_status_enum" NOT NULL DEFAULT 'ACTIVE',
        "role" "membership_role_enum" NOT NULL DEFAULT 'MEMBER',
        "beneficiary_order" integer,
        "joined_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_memberships" PRIMARY KEY ("id"),
        CONSTRAINT "FK_memberships_group" FOREIGN KEY ("group_id")
          REFERENCES "groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_memberships_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT
      );
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_memberships_group_user"
      ON "memberships" ("group_id", "user_id");
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_memberships_user" ON "memberships" ("user_id");
    `);

    await queryRunner.query(`
      CREATE TABLE "invitations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "group_id" uuid NOT NULL,
        "invited_by" uuid NOT NULL,
        "invitee_user_id" uuid,
        "email" character varying(255),
        "phone_number" character varying(30),
        "message" text,
        "status" "invitation_status_enum" NOT NULL DEFAULT 'PENDING',
        "expires_at" TIMESTAMPTZ NOT NULL,
        "accepted_at" TIMESTAMPTZ,
        "rejected_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_invitations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_invitations_group" FOREIGN KEY ("group_id")
          REFERENCES "groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_invitations_invited_by" FOREIGN KEY ("invited_by")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_invitations_invitee" FOREIGN KEY ("invitee_user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_invitations_target"
          CHECK ("email" IS NOT NULL OR "phone_number" IS NOT NULL OR "invitee_user_id" IS NOT NULL)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_invitations_group_status"
      ON "invitations" ("group_id", "status");
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_invitations_invitee"
      ON "invitations" ("invitee_user_id");
    `);

    await queryRunner.query(`
      CREATE TABLE "group_rounds" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "group_id" uuid NOT NULL,
        "round_number" integer NOT NULL,
        "status" "round_status_enum" NOT NULL DEFAULT 'DRAFT',
        "created_by" uuid NOT NULL,
        "activated_at" TIMESTAMPTZ,
        "completed_at" TIMESTAMPTZ,
        "cancelled_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_group_rounds" PRIMARY KEY ("id"),
        CONSTRAINT "FK_group_rounds_group" FOREIGN KEY ("group_id")
          REFERENCES "groups"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_group_rounds_creator" FOREIGN KEY ("created_by")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_round_number_positive" CHECK ("round_number" > 0)
      );
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_group_rounds_group_number"
      ON "group_rounds" ("group_id", "round_number");
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_group_rounds_status"
      ON "group_rounds" ("group_id", "status");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "group_rounds"`);
    await queryRunner.query(`DROP TABLE "invitations"`);
    await queryRunner.query(`DROP TABLE "memberships"`);
    await queryRunner.query(`DROP TABLE "groups"`);
    await queryRunner.query(`DROP TYPE "round_status_enum"`);
    await queryRunner.query(`DROP TYPE "invitation_status_enum"`);
    await queryRunner.query(`DROP TYPE "membership_role_enum"`);
    await queryRunner.query(`DROP TYPE "membership_status_enum"`);
    await queryRunner.query(`DROP TYPE "group_status_enum"`);
    await queryRunner.query(`DROP TYPE "collection_method_enum"`);
    await queryRunner.query(`DROP TYPE "group_type_enum"`);
  }
}

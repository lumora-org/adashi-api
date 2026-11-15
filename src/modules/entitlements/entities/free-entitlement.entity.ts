import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Group } from '../../groups/entities/group.entity';
import { GroupRound } from '../../groups/entities/group-round.entity';
import { User } from '../../users/entities/user.entity';
import { EntitlementStatus, EntitlementType } from '../enums/entitlement.enums';

@Entity('free_entitlements')
@Index('uq_free_entitlement_user', ['userId', 'entitlementType'], {
  unique: true,
})
export class FreeEntitlement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({
    name: 'entitlement_type',
    type: 'varchar',
    length: 30,
    default: EntitlementType.FREE_STARTER,
  })
  entitlementType: EntitlementType;

  @Column({ type: 'varchar', length: 20, default: EntitlementStatus.AVAILABLE })
  status: EntitlementStatus;

  @Column({ name: 'reserved_group_id', type: 'uuid', nullable: true })
  reservedGroupId: string | null;

  @ManyToOne(() => Group, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'reserved_group_id' })
  reservedGroup: Group | null;

  @Column({ name: 'reserved_round_id', type: 'uuid', nullable: true })
  reservedRoundId: string | null;

  @ManyToOne(() => GroupRound, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'reserved_round_id' })
  reservedRound: GroupRound | null;

  @Column({ name: 'used_group_round_id', type: 'uuid', nullable: true })
  usedGroupRoundId: string | null;

  @Column({ name: 'reserved_at', type: 'timestamptz', nullable: true })
  reservedAt: Date | null;

  @Column({ name: 'reservation_expires_at', type: 'timestamptz', nullable: true })
  reservationExpiresAt: Date | null;

  @Column({ name: 'used_at', type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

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
import { Membership } from '../../groups/entities/membership.entity';
import { User } from '../../users/entities/user.entity';
import {
  ContributionStatus,
  ContributionType,
} from '../enums/contribution.enums';
import { ContributionCycle } from './contribution-cycle.entity';

@Entity('contributions')
@Index('IDX_contributions_round_status', ['groupRoundId', 'status'])
@Index('IDX_contributions_membership', ['membershipId', 'createdAt'])
export class Contribution {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'group_id', type: 'uuid' })
  groupId: string;

  @ManyToOne(() => Group, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'group_id' })
  group: Group;

  @Column({ name: 'group_round_id', type: 'uuid' })
  groupRoundId: string;

  @ManyToOne(() => GroupRound, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'group_round_id' })
  round: GroupRound;

  @Column({ name: 'membership_id', type: 'uuid' })
  membershipId: string;

  @ManyToOne(() => Membership, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'membership_id' })
  membership: Membership;

  @Column({ name: 'cycle_id', type: 'uuid', nullable: true })
  cycleId: string | null;

  @ManyToOne(() => ContributionCycle, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'cycle_id' })
  cycle: ContributionCycle | null;

  @Column({
    name: 'contribution_type',
    type: 'varchar',
    length: 20,
  })
  contributionType: ContributionType;

  @Column({ name: 'amount_expected', type: 'numeric', precision: 18, scale: 2 })
  amountExpected: string;

  @Column({
    name: 'amount_reported',
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
  })
  amountReported: string | null;

  @Column({
    name: 'amount_verified',
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
  })
  amountVerified: string | null;

  @Column({ type: 'varchar', length: 3, default: 'NGN' })
  currency: string;

  @Column({ type: 'varchar', length: 30, default: ContributionStatus.EXPECTED })
  status: ContributionStatus;

  @Column({ name: 'due_at', type: 'timestamptz', nullable: true })
  dueAt: Date | null;

  @Column({ name: 'payment_method', type: 'varchar', length: 50, nullable: true })
  paymentMethod: string | null;

  @Column({ name: 'payment_channel', type: 'varchar', length: 50, nullable: true })
  paymentChannel: string | null;

  @Column({ name: 'payment_date', type: 'timestamptz', nullable: true })
  paymentDate: Date | null;

  @Column({
    name: 'payment_reference',
    type: 'varchar',
    length: 150,
    nullable: true,
  })
  paymentReference: string | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ name: 'reported_at', type: 'timestamptz', nullable: true })
  reportedAt: Date | null;

  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true })
  verifiedAt: Date | null;

  @Column({ name: 'verified_by', type: 'uuid', nullable: true })
  verifiedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'verified_by' })
  verifier: User | null;

  @Column({ name: 'rejected_at', type: 'timestamptz', nullable: true })
  rejectedAt: Date | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({ name: 'reversed_at', type: 'timestamptz', nullable: true })
  reversedAt: Date | null;

  @Column({ name: 'reversal_reason', type: 'text', nullable: true })
  reversalReason: string | null;

  @Column({ name: 'recorded_by', type: 'uuid', nullable: true })
  recordedBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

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
import { ContributionCycle } from '../../contributions/entities/contribution-cycle.entity';
import { Group } from '../../groups/entities/group.entity';
import { GroupRound } from '../../groups/entities/group-round.entity';
import { Membership } from '../../groups/entities/membership.entity';
import { User } from '../../users/entities/user.entity';
import { PayoutStatus, PayoutType } from '../enums/payout.enums';

@Entity('payouts')
@Index('IDX_payouts_round_status', ['groupRoundId', 'status'])
@Index('IDX_payouts_membership', ['membershipId', 'createdAt'])
export class Payout {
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

  @Column({ name: 'distribution_id', type: 'uuid', nullable: true })
  distributionId: string | null;

  @Column({
    name: 'payout_type',
    type: 'varchar',
    length: 30,
    default: PayoutType.ROTATIONAL,
  })
  payoutType: PayoutType;

  @Column({ name: 'amount_expected', type: 'numeric', precision: 18, scale: 2 })
  amountExpected: string;

  @Column({
    name: 'amount_sent',
    type: 'numeric',
    precision: 18,
    scale: 2,
    nullable: true,
  })
  amountSent: string | null;

  @Column({ type: 'varchar', length: 3, default: 'NGN' })
  currency: string;

  @Index('IDX_payouts_status')
  @Column({ type: 'varchar', length: 40, default: PayoutStatus.PENDING })
  status: PayoutStatus;

  @Column({ name: 'sent_by', type: 'uuid', nullable: true })
  sentBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'sent_by' })
  sender: User | null;

  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt: Date | null;

  @Column({
    name: 'payment_reference',
    type: 'varchar',
    length: 150,
    nullable: true,
  })
  paymentReference: string | null;

  @Column({ name: 'payment_method', type: 'varchar', length: 50, nullable: true })
  paymentMethod: string | null;

  @Column({ name: 'payment_date', type: 'timestamptz', nullable: true })
  paymentDate: Date | null;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Index('IDX_payouts_confirmation_deadline', ['confirmationDeadline'], {
    where: `status = 'SENT'`,
  })
  @Column({ name: 'confirmation_deadline', type: 'timestamptz', nullable: true })
  confirmationDeadline: Date | null;

  @Column({ name: 'member_confirmed_at', type: 'timestamptz', nullable: true })
  memberConfirmedAt: Date | null;

  @Column({ name: 'member_confirmed_by', type: 'uuid', nullable: true })
  memberConfirmedBy: string | null;

  @Column({
    name: 'organiser_confirmed_at',
    type: 'timestamptz',
    nullable: true,
  })
  organiserConfirmedAt: Date | null;

  @Column({ name: 'organiser_confirmed_by', type: 'uuid', nullable: true })
  organiserConfirmedBy: string | null;

  @Column({
    name: 'organiser_confirmation_reason',
    type: 'text',
    nullable: true,
  })
  organiserConfirmationReason: string | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

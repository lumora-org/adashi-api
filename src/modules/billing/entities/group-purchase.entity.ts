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
import { PurchaseStatus, PurchaseType } from '../enums/billing.enums';
import { BillingPlan } from './billing-plan.entity';

@Entity('group_purchases')
@Index('IDX_group_purchases_user_created', ['userId', 'createdAt'])
@Index('IDX_group_purchases_round', ['groupRoundId'])
export class GroupPurchase {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id' })
  user: User;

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

  @Column({ name: 'billing_plan_id', type: 'uuid' })
  billingPlanId: string;

  @ManyToOne(() => BillingPlan, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'billing_plan_id' })
  plan: BillingPlan;

  @Column({ name: 'previous_plan_id', type: 'uuid', nullable: true })
  previousPlanId: string | null;

  @ManyToOne(() => BillingPlan, {
    onDelete: 'RESTRICT',
    nullable: true,
  })
  @JoinColumn({ name: 'previous_plan_id' })
  previousPlan: BillingPlan | null;

  @Column({
    name: 'purchase_type',
    type: 'varchar',
    length: 30,
    default: PurchaseType.INITIAL_ACTIVATION,
  })
  purchaseType: PurchaseType;

  @Column({ name: 'amount_due', type: 'numeric', precision: 18, scale: 2 })
  amountDue: string;

  @Column({
    name: 'amount_paid',
    type: 'numeric',
    precision: 18,
    scale: 2,
    default: '0.00',
  })
  amountPaid: string;

  @Column({ type: 'varchar', length: 3, default: 'NGN' })
  currency: string;

  @Index('IDX_group_purchases_status')
  @Column({
    type: 'varchar',
    length: 30,
    default: PurchaseStatus.PENDING,
  })
  status: PurchaseStatus;

  @Column({ name: 'payment_reference', type: 'varchar', length: 150, nullable: true })
  paymentReference: string | null;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  @Column({ name: 'verified_by', type: 'uuid', nullable: true })
  verifiedBy: string | null;

  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true })
  verifiedAt: Date | null;

  @Index('IDX_group_purchases_idempotency', ['userId', 'idempotencyKey'], {
    unique: true,
  })
  @Column({ name: 'idempotency_key', type: 'varchar', length: 150 })
  idempotencyKey: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

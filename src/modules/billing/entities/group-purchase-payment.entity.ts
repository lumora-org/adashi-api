import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { PaymentAttemptStatus } from '../enums/billing.enums';
import { GroupPurchase } from './group-purchase.entity';

@Entity('group_purchase_payments')
export class GroupPurchasePayment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'group_purchase_id', type: 'uuid' })
  groupPurchaseId: string;

  @ManyToOne(() => GroupPurchase, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'group_purchase_id' })
  purchase: GroupPurchase;

  @Column({ type: 'numeric', precision: 18, scale: 2 })
  amount: string;

  @Column({ type: 'varchar', length: 3, default: 'NGN' })
  currency: string;

  @Column({ name: 'payment_method', type: 'varchar', length: 50 })
  paymentMethod: string;

  @Index('IDX_group_purchase_payments_reference', {
    unique: true,
    where: '"payment_reference" IS NOT NULL',
  })
  @Column({ name: 'payment_reference', type: 'varchar', length: 150, nullable: true })
  paymentReference: string | null;

  @Column({ name: 'evidence_file_key', type: 'text', nullable: true })
  evidenceFileKey: string | null;

  @Column({
    type: 'varchar',
    length: 20,
    default: PaymentAttemptStatus.REPORTED,
  })
  status: PaymentAttemptStatus;

  @Column({ name: 'reported_by', type: 'uuid' })
  reportedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'reported_by' })
  reporter: User;

  @Column({ name: 'verified_by', type: 'uuid', nullable: true })
  verifiedBy: string | null;

  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true })
  verifiedAt: Date | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

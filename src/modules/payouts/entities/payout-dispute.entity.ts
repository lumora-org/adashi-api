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
import { PayoutDisputeStatus } from '../enums/payout.enums';
import { Payout } from './payout.entity';

@Entity('payout_disputes')
@Index('IDX_payout_disputes_status', ['status', 'createdAt'])
export class PayoutDispute {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payout_id', type: 'uuid' })
  payoutId: string;

  @ManyToOne(() => Payout, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'payout_id' })
  payout: Payout;

  @Column({ name: 'raised_by', type: 'uuid' })
  raisedBy: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'raised_by' })
  raiser: User;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'varchar', length: 20, default: PayoutDisputeStatus.OPEN })
  status: PayoutDisputeStatus;

  @Column({ type: 'text', nullable: true })
  resolution: string | null;

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'resolved_by' })
  resolver: User | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

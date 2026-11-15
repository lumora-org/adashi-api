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
import { ReceiptGenerationStatus } from '../enums/payout.enums';
import { Payout } from './payout.entity';

@Entity('payout_receipts')
@Index('UQ_payout_receipt_number', ['receiptNumber'], { unique: true })
@Index('UQ_payout_receipt_payout', ['payoutId'], { unique: true })
export class PayoutReceipt {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payout_id', type: 'uuid' })
  payoutId: string;

  @ManyToOne(() => Payout, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'payout_id' })
  payout: Payout;

  @Column({ name: 'receipt_number', type: 'varchar', length: 100 })
  receiptNumber: string;

  @Column({
    name: 'generation_status',
    type: 'varchar',
    length: 20,
    default: ReceiptGenerationStatus.GENERATING,
  })
  generationStatus: ReceiptGenerationStatus;

  @Column({ name: 'file_key', type: 'text', nullable: true })
  fileKey: string | null;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ name: 'generated_at', type: 'timestamptz', nullable: true })
  generatedAt: Date | null;

  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

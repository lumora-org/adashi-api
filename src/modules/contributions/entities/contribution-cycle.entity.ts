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
import { GroupRound } from '../../groups/entities/group-round.entity';
import { Membership } from '../../groups/entities/membership.entity';
import { CycleStatus } from '../enums/contribution.enums';

@Entity('contribution_cycles')
@Index('IDX_contribution_cycles_due', ['groupRoundId', 'dueDate'])
export class ContributionCycle {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'group_round_id', type: 'uuid' })
  groupRoundId: string;

  @ManyToOne(() => GroupRound, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'group_round_id' })
  round: GroupRound;

  @Column({ name: 'cycle_number', type: 'int' })
  cycleNumber: number;

  @Column({ name: 'beneficiary_membership_id', type: 'uuid', nullable: true })
  beneficiaryMembershipId: string | null;

  @ManyToOne(() => Membership, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'beneficiary_membership_id' })
  beneficiary: Membership | null;

  @Column({ name: 'due_date', type: 'date' })
  dueDate: string;

  @Column({ name: 'cycle_start_date', type: 'date' })
  cycleStartDate: string;

  @Column({ name: 'cycle_end_date', type: 'date' })
  cycleEndDate: string;

  @Column({ type: 'varchar', length: 20, default: CycleStatus.UPCOMING })
  status: CycleStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

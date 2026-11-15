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
import { EntitlementEventType } from '../enums/entitlement.enums';
import { FreeEntitlement } from './free-entitlement.entity';

@Entity('free_entitlement_events')
@Index('IDX_free_entitlement_events_entitlement', [
  'entitlementId',
  'createdAt',
])
export class FreeEntitlementEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'entitlement_id', type: 'uuid' })
  entitlementId: string;

  @ManyToOne(() => FreeEntitlement, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'entitlement_id' })
  entitlement: FreeEntitlement;

  @Column({
    name: 'event_type',
    type: 'varchar',
    length: 30,
  })
  eventType: EntitlementEventType;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'actor_user_id' })
  actor: User | null;

  @Column({ type: 'jsonb', default: {} })
  details: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

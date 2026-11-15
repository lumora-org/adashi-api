import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { AuditLog } from './entities/audit-log.entity';
import { FinancialAuditLog } from './entities/financial-audit-log.entity';
import { OutboxEvent } from './entities/outbox-event.entity';

export interface AuditEntry {
  userId?: string | null;
  groupId?: string | null;
  groupRoundId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface FinancialAuditEntry {
  actorUserId?: string | null;
  groupId?: string | null;
  groupRoundId?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  reason?: string | null;
  requestId?: string | null;
}

export interface OutboxEntry {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload?: Record<string, unknown>;
}

/**
 * All writes accept an EntityManager so they commit atomically
 * with the caller's financial transaction (spec 09 §12, doc 05 §7.2).
 */
@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditLog)
    private readonly auditRepo: Repository<AuditLog>,
    @InjectRepository(FinancialAuditLog)
    private readonly financialRepo: Repository<FinancialAuditLog>,
    @InjectRepository(OutboxEvent)
    private readonly outboxRepo: Repository<OutboxEvent>,
  ) {}

  async record(
    manager: EntityManager,
    entry: AuditEntry,
  ): Promise<AuditLog> {
    return manager.save(
      manager.create(AuditLog, {
        userId: entry.userId ?? null,
        groupId: entry.groupId ?? null,
        groupRoundId: entry.groupRoundId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        oldValues: entry.oldValues ?? null,
        newValues: entry.newValues ?? null,
        ipAddress: entry.ipAddress ?? null,
        userAgent: entry.userAgent ?? null,
      }),
    );
  }

  async recordFinancial(
    manager: EntityManager,
    entry: FinancialAuditEntry,
  ): Promise<FinancialAuditLog> {
    return manager.save(
      manager.create(FinancialAuditLog, {
        actorUserId: entry.actorUserId ?? null,
        groupId: entry.groupId ?? null,
        groupRoundId: entry.groupRoundId ?? null,
        entityType: entry.entityType,
        entityId: entry.entityId,
        action: entry.action,
        previousState: entry.previousState ?? null,
        newState: entry.newState ?? null,
        reason: entry.reason ?? null,
        requestId: entry.requestId ?? null,
      }),
    );
  }

  async enqueue(
    manager: EntityManager,
    entry: OutboxEntry,
  ): Promise<OutboxEvent> {
    return manager.save(
      manager.create(OutboxEvent, {
        eventType: entry.eventType,
        aggregateType: entry.aggregateType,
        aggregateId: entry.aggregateId,
        payload: entry.payload ?? {},
      }),
    );
  }

  /** Convenience: audit + financial audit + outbox in one call. */
  async recordFinancialWithOutbox(
    manager: EntityManager,
    audit: FinancialAuditEntry,
    outbox: OutboxEntry,
  ): Promise<void> {
    await this.recordFinancial(manager, audit);
    await this.enqueue(manager, outbox);
  }
}

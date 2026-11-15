import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { ClockService } from '../../common/services/clock.service';
import {
  CONFIRMATION_WINDOW_HOURS,
  PayoutDisputeStatus,
  PayoutStatus,
  ReceiptGenerationStatus,
} from './enums/payout.enums';
import { PayoutDispute } from './entities/payout-dispute.entity';
import { PayoutEvent } from './entities/payout-event.entity';
import { PayoutReceipt } from './entities/payout-receipt.entity';
import { Payout } from './entities/payout.entity';
import {
  ConfirmPayoutDto,
  ConfirmPayoutOnBehalfDto,
  DisputePayoutDto,
  MarkPayoutSentDto,
  ResolveDisputeDto,
} from './dto/payout.dto';
import { GroupsService } from '../groups/groups.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

const MONEY_RE = /^\d+(\.\d{1,2})?$/;

@Injectable()
export class PayoutsService {
  constructor(
    @InjectRepository(Payout) private readonly payoutRepo: Repository<Payout>,
    @InjectRepository(PayoutEvent)
    private readonly eventRepo: Repository<PayoutEvent>,
    @InjectRepository(PayoutDispute)
    private readonly disputeRepo: Repository<PayoutDispute>,
    @InjectRepository(PayoutReceipt)
    private readonly receiptRepo: Repository<PayoutReceipt>,
    private readonly groupsService: GroupsService,
    private readonly auditService: AuditService,
    private readonly clock: ClockService,
    private readonly dataSource: DataSource,
  ) {}

  async listForRound(roundId: string, user: AuthUser) {
    const [payout] = await this.payoutRepo.find({
      where: { groupRoundId: roundId },
      relations: { membership: true },
      take: 1,
    });
    if (payout) {
      await this.requireReadAccess(payout, user);
    } else {
      await this.groupsService.requireActiveMembershipByRound(roundId, user.userId);
    }
    const payouts = await this.payoutRepo.find({
      where: { groupRoundId: roundId },
      relations: { membership: { user: true } },
      order: { createdAt: 'DESC' },
    });
    return payouts.map((p) => this.present(p));
  }

  async getOne(payoutId: string, user: AuthUser) {
    const payout = await this.requirePayoutWithRelations(payoutId);
    await this.requireReadAccess(payout, user);
    const receipt = await this.receiptRepo.findOne({
      where: { payoutId: payout.id },
    });
    return { ...this.present(payout), receipt: receipt ? this.presentReceipt(receipt) : null };
  }

  async listEvents(payoutId: string, user: AuthUser) {
    const payout = await this.requirePayoutWithRelations(payoutId);
    await this.requireReadAccess(payout, user);
    const events = await this.eventRepo.find({
      where: { payoutId },
      relations: { actor: true },
      order: { createdAt: 'ASC' },
    });
    return events.map((e) => ({
      id: e.id,
      action: e.action,
      previousStatus: e.previousStatus,
      newStatus: e.newStatus,
      reason: e.reason,
      actorUserId: e.actorUserId,
      actorName: e.actor ? `${e.actor.fullName}` : null,
      metadata: e.metadata,
      createdAt: e.createdAt,
    }));
  }

  async markSent(
    payoutId: string,
    user: AuthUser,
    dto: MarkPayoutSentDto,
    evidenceFileKey?: string,
  ) {
    const payout = await this.requirePayoutWithRelations(payoutId);
    await this.groupsService.requireOrganiser(payout.groupId, user.userId);

    if (!MONEY_RE.test(dto.amountSent)) {
      throw new BadRequestException('amountSent must be a valid money string');
    }

    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockPayout(manager, payoutId);
      if (locked.status !== PayoutStatus.PENDING) {
        throw new BadRequestException({
          error: 'PAYOUT_NOT_PENDING',
          message: `Payout is ${locked.status}; it can only be marked sent once`,
        });
      }
      if (Number(locked.amountExpected) !== Number(dto.amountSent)) {
        throw new BadRequestException({
          error: 'PAYOUT_AMOUNT_MISMATCH',
          message: 'amountSent must match the expected obligation exactly',
        });
      }

      const now = this.clock.now();
      const confirmationDeadline = this.clock.addHours(
        now,
        CONFIRMATION_WINDOW_HOURS,
      );

      locked.status = PayoutStatus.SENT;
      locked.amountSent = dto.amountSent;
      locked.sentBy = user.userId;
      locked.sentAt = now;
      locked.paymentDate = new Date(dto.paymentDate);
      locked.paymentReference = dto.paymentReference ?? null;
      locked.paymentMethod = dto.paymentMethod ?? null;
      locked.note = dto.note ?? null;
      locked.confirmationDeadline = confirmationDeadline;
      await manager.save(locked);

      const seqResult = await manager.query(
        `SELECT nextval('receipt_number_seq') AS nextval`,
      );
      const nextval = Number(seqResult[0].nextval);
      const year = now.getUTCFullYear();
      const receiptNumber = `ADS-PAYOUT-${year}-${String(nextval).padStart(6, '0')}`;

      const receipt = manager.create(PayoutReceipt, {
        payoutId: locked.id,
        receiptNumber,
        generationStatus: ReceiptGenerationStatus.GENERATING,
        version: 1,
      });
      await manager.save(receipt);

      await manager.save(
        manager.create(PayoutEvent, {
          payoutId: locked.id,
          actorUserId: user.userId,
          action: 'MARK_SENT',
          previousStatus: PayoutStatus.PENDING,
          newStatus: PayoutStatus.SENT,
          evidenceFileKey: evidenceFileKey ?? null,
          metadata: {
            receiptNumber,
            confirmationDeadline: confirmationDeadline.toISOString(),
            amountSent: dto.amountSent,
            paymentReference: dto.paymentReference ?? null,
          },
        }),
      );

      await this.auditService.recordFinancial(manager, {
        action: 'payout.marked_sent',
        groupId: locked.groupId,
        groupRoundId: locked.groupRoundId,
        entityType: 'payout',
        entityId: locked.id,
        actorUserId: user.userId,
        previousState: { status: PayoutStatus.PENDING },
        newState: {
          status: PayoutStatus.SENT,
          amountSent: dto.amountSent,
          confirmationDeadline: confirmationDeadline.toISOString(),
          receiptNumber,
        },
      });
      await this.auditService.enqueue(manager, {
        eventType: 'payout.marked_sent',
        aggregateType: 'payout',
        aggregateId: locked.id,
        payload: {
          payoutId: locked.id,
          receiptId: receipt.id,
          confirmationDeadline: confirmationDeadline.toISOString(),
        },
      });
      await this.auditService.enqueue(manager, {
        eventType: 'receipt.generate',
        aggregateType: 'payout_receipt',
        aggregateId: receipt.id,
        payload: { receiptId: receipt.id, version: receipt.version },
      });

      return {
        ...this.present(locked),
        receipt: this.presentReceipt(receipt),
      };
    });
  }

  async confirmReceived(payoutId: string, user: AuthUser, dto: ConfirmPayoutDto) {
    const payout = await this.requirePayoutWithRelations(payoutId);
    this.requireBeneficiary(payout, user.userId);

    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockPayout(manager, payoutId);
      if (locked.status === PayoutStatus.CONFIRMED_BY_MEMBER) {
        return this.present(locked);
      }
      if (locked.status !== PayoutStatus.SENT) {
        throw new BadRequestException({
          error: 'PAYOUT_NOT_SENT',
          message: `Payout is ${locked.status}; only a SENT payout can be confirmed by the beneficiary`,
        });
      }

      const now = this.clock.now();
      locked.status = PayoutStatus.CONFIRMED_BY_MEMBER;
      locked.memberConfirmedAt = now;
      locked.memberConfirmedBy = user.userId;
      await manager.save(locked);

      await manager.save(
        manager.create(PayoutEvent, {
          payoutId: locked.id,
          actorUserId: user.userId,
          action: 'CONFIRM_RECEIVED',
          previousStatus: PayoutStatus.SENT,
          newStatus: PayoutStatus.CONFIRMED_BY_MEMBER,
          reason: dto.note ?? null,
        }),
      );
      await this.auditService.recordFinancial(manager, {
        action: 'payout.confirmed_by_member',
        groupId: locked.groupId,
        groupRoundId: locked.groupRoundId,
        entityType: 'payout',
        entityId: locked.id,
        actorUserId: user.userId,
        previousState: { status: PayoutStatus.SENT },
        newState: { status: PayoutStatus.CONFIRMED_BY_MEMBER, confirmedAt: now.toISOString() },
      });
      await this.auditService.enqueue(manager, {
        eventType: 'payout.confirmed_by_member',
        aggregateType: 'payout',
        aggregateId: locked.id,
        payload: { payoutId: locked.id, memberUserId: user.userId },
      });
      await this.enqueueReceiptRegeneration(manager, locked.id);

      return this.present(locked);
    });
  }

  async confirmOnBehalf(
    payoutId: string,
    user: AuthUser,
    dto: ConfirmPayoutOnBehalfDto,
  ) {
    const payout = await this.requirePayoutWithRelations(payoutId);
    await this.groupsService.requireOrganiser(payout.groupId, user.userId);
    if (payout.membership.userId === user.userId) {
      throw new ForbiddenException({
        error: 'SELF_OVERRIDE_FORBIDDEN',
        message: 'An organiser cannot override confirmation for their own payout',
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockPayout(manager, payoutId);
      if (locked.status === PayoutStatus.CONFIRMED_BY_ORGANISER) {
        return this.present(locked);
      }
      if (locked.status === PayoutStatus.DISPUTED) {
        throw new BadRequestException({
          error: 'DISPUTE_ACTIVE',
          message: 'A disputed payout cannot be confirmed on behalf',
        });
      }
      if (locked.status !== PayoutStatus.SENT) {
        throw new BadRequestException({
          error: 'PAYOUT_NOT_SENT',
          message: `Payout is ${locked.status}; only a SENT payout can be confirmed`,
        });
      }

      const now = this.clock.now();
      if (!locked.confirmationDeadline || now < locked.confirmationDeadline) {
        throw new BadRequestException({
          error: 'OVERRIDE_NOT_ALLOWED',
          message: `Organiser confirmation is only allowed after the 48-hour confirmation window (deadline: ${
            locked.confirmationDeadline?.toISOString() ?? 'unknown'
          })`,
        });
      }

      locked.status = PayoutStatus.CONFIRMED_BY_ORGANISER;
      locked.organiserConfirmedAt = now;
      locked.organiserConfirmedBy = user.userId;
      locked.organiserConfirmationReason = dto.reason;
      if (dto.paymentReference) {
        locked.paymentReference = dto.paymentReference;
      }
      await manager.save(locked);

      await manager.save(
        manager.create(PayoutEvent, {
          payoutId: locked.id,
          actorUserId: user.userId,
          action: 'CONFIRM_ON_BEHALF',
          previousStatus: PayoutStatus.SENT,
          newStatus: PayoutStatus.CONFIRMED_BY_ORGANISER,
          reason: dto.reason,
        }),
      );
      await this.auditService.recordFinancial(manager, {
        action: 'payout.confirmed_by_organiser',
        groupId: locked.groupId,
        groupRoundId: locked.groupRoundId,
        entityType: 'payout',
        entityId: locked.id,
        actorUserId: user.userId,
        previousState: { status: PayoutStatus.SENT },
        newState: {
          status: PayoutStatus.CONFIRMED_BY_ORGANISER,
          reason: dto.reason,
          confirmedAt: now.toISOString(),
        },
      });
      await this.auditService.enqueue(manager, {
        eventType: 'payout.confirmed_by_organiser',
        aggregateType: 'payout',
        aggregateId: locked.id,
        payload: {
          payoutId: locked.id,
          beneficiaryUserId: payout.membership.userId,
          organiserUserId: user.userId,
          reason: dto.reason,
        },
      });
      await this.enqueueReceiptRegeneration(manager, locked.id);

      return this.present(locked);
    });
  }

  async dispute(payoutId: string, user: AuthUser, dto: DisputePayoutDto) {
    const payout = await this.requirePayoutWithRelations(payoutId);
    this.requireBeneficiary(payout, user.userId);

    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockPayout(manager, payoutId);
      if (locked.status === PayoutStatus.DISPUTED) {
        throw new BadRequestException({
          error: 'ALREADY_DISPUTED',
          message: 'This payout already has an open dispute',
        });
      }
      const allowed: PayoutStatus[] = [
        PayoutStatus.SENT,
        PayoutStatus.CONFIRMED_BY_ORGANISER,
        PayoutStatus.CONFIRMED_BY_MEMBER,
      ];
      if (!allowed.includes(locked.status)) {
        throw new BadRequestException({
          error: 'PAYOUT_NOT_DISPUTABLE',
          message: `Payout is ${locked.status}; disputes are only allowed after the payout is marked sent`,
        });
      }

      const previousStatus = locked.status;
      locked.status = PayoutStatus.DISPUTED;
      await manager.save(locked);

      const dispute = manager.create(PayoutDispute, {
        payoutId: locked.id,
        raisedBy: user.userId,
        reason: dto.reason,
        status: PayoutDisputeStatus.OPEN,
      });
      await manager.save(dispute);

      await manager.save(
        manager.create(PayoutEvent, {
          payoutId: locked.id,
          actorUserId: user.userId,
          action: 'DISPUTE',
          previousStatus,
          newStatus: PayoutStatus.DISPUTED,
          reason: dto.reason,
          metadata: { disputeId: dispute.id },
        }),
      );
      await this.auditService.recordFinancial(manager, {
        action: 'payout.disputed',
        groupId: locked.groupId,
        groupRoundId: locked.groupRoundId,
        entityType: 'payout',
        entityId: locked.id,
        actorUserId: user.userId,
        previousState: { status: previousStatus },
        newState: { status: PayoutStatus.DISPUTED, disputeId: dispute.id },
      });
      await this.auditService.enqueue(manager, {
        eventType: 'payout.disputed',
        aggregateType: 'payout',
        aggregateId: locked.id,
        payload: { payoutId: locked.id, disputeId: dispute.id },
      });

      return {
        ...this.present(locked),
        dispute: { id: dispute.id, reason: dispute.reason, status: dispute.status },
      };
    });
  }

  async resolveDispute(payoutId: string, user: AuthUser, dto: ResolveDisputeDto) {
    const payout = await this.requirePayoutWithRelations(payoutId);
    await this.groupsService.requireOrganiser(payout.groupId, user.userId);

    return this.dataSource.transaction(async (manager) => {
      const locked = await this.lockPayout(manager, payoutId);
      if (locked.status !== PayoutStatus.DISPUTED) {
        throw new BadRequestException({
          error: 'PAYOUT_NOT_DISPUTED',
          message: 'This payout has no open dispute',
        });
      }

      const dispute = await manager.findOne(PayoutDispute, {
        where: { payoutId: locked.id, status: PayoutDisputeStatus.OPEN },
        order: { createdAt: 'DESC' },
      });
      if (!dispute) {
        throw new NotFoundException({
          error: 'DISPUTE_NOT_FOUND',
          message: 'No open dispute found for this payout',
        });
      }

      const disputeEvent = await manager.findOne(PayoutEvent, {
        where: { payoutId: locked.id, action: 'DISPUTE' },
        order: { createdAt: 'DESC' },
      });
      const restoredStatus = (disputeEvent?.previousStatus as PayoutStatus) ?? PayoutStatus.SENT;

      const now = this.clock.now();
      dispute.status =
        dto.decision === 'RESOLVED' ? PayoutDisputeStatus.RESOLVED : PayoutDisputeStatus.REJECTED;
      dispute.resolution = dto.resolution;
      dispute.resolvedBy = user.userId;
      dispute.resolvedAt = now;
      await manager.save(dispute);

      locked.status = restoredStatus;
      await manager.save(locked);

      await manager.save(
        manager.create(PayoutEvent, {
          payoutId: locked.id,
          actorUserId: user.userId,
          action: 'RESOLVE_DISPUTE',
          previousStatus: PayoutStatus.DISPUTED,
          newStatus: restoredStatus,
          reason: dto.resolution,
          metadata: { disputeId: dispute.id, decision: dto.decision },
        }),
      );
      await this.auditService.recordFinancial(manager, {
        action: 'payout.dispute_resolved',
        groupId: locked.groupId,
        groupRoundId: locked.groupRoundId,
        entityType: 'payout',
        entityId: locked.id,
        actorUserId: user.userId,
        previousState: { status: PayoutStatus.DISPUTED, disputeStatus: PayoutDisputeStatus.OPEN },
        newState: { status: restoredStatus, disputeStatus: dispute.status, resolution: dto.resolution },
      });
      await this.auditService.enqueue(manager, {
        eventType: 'payout.dispute_resolved',
        aggregateType: 'payout',
        aggregateId: locked.id,
        payload: {
          payoutId: locked.id,
          disputeId: dispute.id,
          decision: dto.decision,
          restoredStatus,
        },
      });

      return {
        ...this.present(locked),
        dispute: {
          id: dispute.id,
          status: dispute.status,
          resolution: dispute.resolution,
        },
      };
    });
  }

  async payoutReport(roundId: string, user: AuthUser) {
    const [sample] = await this.payoutRepo.find({
      where: { groupRoundId: roundId },
      take: 1,
    });
    if (!sample) {
      throw new NotFoundException({
        error: 'ROUND_HAS_NO_PAYOUTS',
        message: 'No payouts found for this round',
      });
    }
    await this.groupsService.requireOrganiser(sample.groupId, user.userId);

    const rows: Array<{ status: PayoutStatus; count: string; total: string }> =
      await this.payoutRepo
        .createQueryBuilder('p')
        .select('p.status', 'status')
        .addSelect('COUNT(*)::text', 'count')
        .addSelect(`COALESCE(SUM(p.amount_expected), 0)::text`, 'total')
        .where('p.group_round_id = :roundId', { roundId })
        .groupBy('p.status')
        .getRawMany();

    const byStatus: Record<string, { count: number; totalExpected: string }> = {};
    for (const row of rows) {
      byStatus[row.status] = { count: Number(row.count), totalExpected: row.total };
    }
    return { roundId, byStatus };
  }

  // ---------- helpers ----------

  private async requirePayoutWithRelations(payoutId: string): Promise<Payout> {
    const payout = await this.payoutRepo.findOne({
      where: { id: payoutId },
      relations: {
        membership: { user: true },
        group: { owner: true },
        round: true,
      },
    });
    if (!payout) {
      throw new NotFoundException({ error: 'PAYOUT_NOT_FOUND', message: 'Payout not found' });
    }
    return payout;
  }

  private async lockPayout(manager: EntityManager, payoutId: string): Promise<Payout> {
    const locked = await manager.findOne(Payout, {
      where: { id: payoutId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!locked) {
      throw new NotFoundException({ error: 'PAYOUT_NOT_FOUND', message: 'Payout not found' });
    }
    return locked;
  }

  private requireBeneficiary(payout: Payout, userId: string): void {
    if (payout.membership.userId !== userId) {
      throw new ForbiddenException({
        error: 'NOT_BENEFICIARY',
        message: 'Only the payout beneficiary may perform this action',
      });
    }
  }

  private async requireReadAccess(payout: Payout, user: AuthUser): Promise<void> {
    if (payout.membership.userId === user.userId) return;
    const isOrganiser = await this.groupsService
      .isOrganiser(payout.groupId, user.userId)
      .catch(() => false);
    if (isOrganiser) return;
    const platformRoles = [
      'SUPER_ADMIN',
      'PLATFORM_ADMIN',
      'PLATFORM_FINANCE',
      'PLATFORM_AUDITOR',
    ];
    if (platformRoles.includes(user.platformRole)) return;
    throw new ForbiddenException({
      error: 'PAYOUT_ACCESS_DENIED',
      message: 'You may only view payouts you benefit from or organise',
    });
  }

  private async enqueueReceiptRegeneration(
    manager: EntityManager,
    payoutId: string,
  ): Promise<void> {
    const receipt = await manager.findOne(PayoutReceipt, {
      where: { payoutId },
    });
    if (!receipt) return;
    await this.auditService.enqueue(manager, {
      eventType: 'receipt.generate',
      aggregateType: 'payout_receipt',
      aggregateId: receipt.id,
      payload: { receiptId: receipt.id, version: receipt.version },
    });
  }

  present(payout: Payout) {
    return {
      id: payout.id,
      groupId: payout.groupId,
      groupRoundId: payout.groupRoundId,
      membershipId: payout.membershipId,
      cycleId: payout.cycleId,
      payoutType: payout.payoutType,
      amountExpected: payout.amountExpected,
      amountSent: payout.amountSent,
      currency: payout.currency,
      status: payout.status,
      sentAt: payout.sentAt,
      paymentReference: payout.paymentReference,
      paymentMethod: payout.paymentMethod,
      paymentDate: payout.paymentDate,
      confirmationDeadline: payout.confirmationDeadline,
      memberConfirmedAt: payout.memberConfirmedAt,
      organiserConfirmedAt: payout.organiserConfirmedAt,
      organiserConfirmationReason: payout.organiserConfirmationReason,
      cancelledAt: payout.cancelledAt,
      beneficiary:
        payout.membership?.user
          ? {
              userId: payout.membership.userId,
              name: `${payout.membership.user.fullName}`,
            }
          : null,
      createdAt: payout.createdAt,
    };
  }

  presentReceipt(receipt: PayoutReceipt) {
    return {
      receiptId: receipt.id,
      receiptNumber: receipt.receiptNumber,
      generationStatus: receipt.generationStatus,
      version: receipt.version,
      generatedAt: receipt.generatedAt,
      failureReason: receipt.failureReason,
    };
  }
}

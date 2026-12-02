import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { mkdirSync, existsSync, writeFileSync } from 'fs';
import { join } from 'path';
import { DataSource, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { ClockService } from '../../common/services/clock.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { GroupsService } from '../groups/groups.service';
import {
  PayoutDisputeStatus,
  PayoutStatus,
  ReceiptGenerationStatus,
} from './enums/payout.enums';
import { PayoutDispute } from './entities/payout-dispute.entity';
import { PayoutEvent } from './entities/payout-event.entity';
import { PayoutReceipt } from './entities/payout-receipt.entity';
import { Payout } from './entities/payout.entity';
import { buildPayoutReceiptPdf, PayoutReceiptData } from './receipt-pdf';

const RECEIPT_DIR = process.env.RECEIPT_DIR ?? join(process.cwd(), 'storage', 'receipts');

const PLATFORM_ROLES = [
  'SUPER_ADMIN',
  'PLATFORM_ADMIN',
  'PLATFORM_FINANCE',
  'PLATFORM_AUDITOR',
];

@Injectable()
export class ReceiptsService {
  constructor(
    @InjectRepository(PayoutReceipt)
    private readonly receiptRepo: Repository<PayoutReceipt>,
    @InjectRepository(Payout) private readonly payoutRepo: Repository<Payout>,
    @InjectRepository(PayoutEvent)
    private readonly eventRepo: Repository<PayoutEvent>,
    @InjectRepository(PayoutDispute)
    private readonly disputeRepo: Repository<PayoutDispute>,
    private readonly groupsService: GroupsService,
    private readonly auditService: AuditService,
    private readonly clock: ClockService,
    private readonly dataSource: DataSource,
  ) {}

  async getDetails(receiptId: string, user: AuthUser) {
    const receipt = await this.loadWithRelations(receiptId);
    await this.requireAccess(receipt, user);
    return this.present(receipt);
  }

  async download(
    receiptId: string,
    user: AuthUser,
  ): Promise<{ filePath: string; filename: string }> {
    const receipt = await this.loadWithRelations(receiptId);
    await this.requireAccess(receipt, user);
    if (receipt.generationStatus !== ReceiptGenerationStatus.AVAILABLE) {
      throw new ConflictException({
        error: 'RECEIPT_NOT_AVAILABLE',
        message: `Receipt is ${receipt.generationStatus}; download is only allowed once AVAILABLE`,
      });
    }
    if (!receipt.fileKey) {
      throw new NotFoundException({
        error: 'RECEIPT_FILE_MISSING',
        message: 'Receipt file is not present on disk',
      });
    }
    const filePath = join(RECEIPT_DIR, receipt.fileKey);
    if (!existsSync(filePath)) {
      throw new NotFoundException({
        error: 'RECEIPT_FILE_MISSING',
        message: 'Receipt file is not present on disk',
      });
    }
    return { filePath, filename: `${receipt.receiptNumber}.pdf` };
  }

  /** Authorised regeneration: same receipt row, bumped version, requeued. */
  async regenerate(receiptId: string, user: AuthUser) {
    const receipt = await this.loadWithRelations(receiptId);
    await this.requireOrganiserOrPlatform(receipt, user);

    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOne(PayoutReceipt, {
        where: { id: receiptId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) {
        throw new NotFoundException({ error: 'RECEIPT_NOT_FOUND', message: 'Receipt not found' });
      }
      if (locked.generationStatus === ReceiptGenerationStatus.GENERATING) {
        throw new ConflictException({
          error: 'RECEIPT_ALREADY_GENERATING',
          message: 'A generation is already in progress for this receipt',
        });
      }
      locked.version += 1;
      locked.generationStatus = ReceiptGenerationStatus.GENERATING;
      locked.failureReason = null;
      await manager.save(locked);

      await this.auditService.record(manager, {
        userId: user.userId,
        groupId: receipt.payout.groupId,
        action: 'payout.receipt_regenerated',
        entityType: 'payout_receipt',
        entityId: locked.id,
        oldValues: { version: locked.version - 1 },
        newValues: { version: locked.version },
      });
      await this.auditService.enqueue(manager, {
        eventType: 'receipt.generate',
        aggregateType: 'payout_receipt',
        aggregateId: locked.id,
        payload: { receiptId: locked.id, version: locked.version },
      });

      return {
        receiptId: locked.id,
        receiptNumber: locked.receiptNumber,
        generationStatus: locked.generationStatus,
        version: locked.version,
      };
    });
  }

  /**
   * Idempotent PDF generation keyed on (receiptId, version); a stale job for an
   * older version is skipped so retries can never produce a second receipt record.
   */
  async generateForWorker(payload: {
    receiptId: string;
    version: number;
  }): Promise<'ok' | 'stale' | 'missing'> {
    const receipt = await this.receiptRepo.findOne({
      where: { id: payload.receiptId },
      relations: {
        payout: {
          membership: { user: true },
          group: { owner: true },
          round: true,
        },
      },
    });
    if (!receipt) return 'missing';
    if (receipt.version !== payload.version) return 'stale';
    if (
      receipt.generationStatus === ReceiptGenerationStatus.AVAILABLE &&
      receipt.fileKey &&
      existsSync(join(RECEIPT_DIR, receipt.fileKey))
    ) {
      return 'ok';
    }

    try {
      const data = await this.buildReceiptData(receipt);
      const pdf = await buildPayoutReceiptPdf(data);
      mkdirSync(RECEIPT_DIR, { recursive: true });
      const fileKey = `${receipt.receiptNumber}-v${receipt.version}.pdf`;
      writeFileSync(join(RECEIPT_DIR, fileKey), pdf);

      receipt.fileKey = fileKey;
      receipt.generationStatus = ReceiptGenerationStatus.AVAILABLE;
      receipt.generatedAt = this.clock.now();
      receipt.failureReason = null;
      await this.receiptRepo.save(receipt);
      return 'ok';
    } catch (err) {
      receipt.generationStatus = ReceiptGenerationStatus.FAILED;
      receipt.failureReason = err instanceof Error ? err.message : String(err);
      await this.receiptRepo.save(receipt);
      throw err;
    }
  }

  private async buildReceiptData(receipt: PayoutReceipt): Promise<PayoutReceiptData> {
    const payout = receipt.payout;
    const dispute = await this.disputeRepo.findOne({
      where: { payoutId: payout.id },
      order: { createdAt: 'DESC' },
    });

    const confirmationStatus = this.confirmationStatus(payout);
    let confirmationMethod: string | null = null;
    let confirmationTimestamp: Date | null = null;
    if (payout.status === PayoutStatus.CONFIRMED_BY_MEMBER) {
      confirmationMethod = 'Beneficiary confirmation';
      confirmationTimestamp = payout.memberConfirmedAt;
    } else if (payout.status === PayoutStatus.CONFIRMED_BY_ORGANISER) {
      confirmationMethod = 'Organiser confirmation on behalf (after 48h window)';
      confirmationTimestamp = payout.organiserConfirmedAt;
    } else if (payout.status === PayoutStatus.DISPUTED) {
      confirmationMethod = 'Disputed by beneficiary';
      confirmationTimestamp = payout.sentAt;
    }

    return {
      receiptNumber: receipt.receiptNumber,
      version: receipt.version,
      platformName: 'Adashi',
      groupName: payout.group?.name ?? '—',
      roundName: payout.round ? `Round ${payout.round.roundNumber}` : '—',
      beneficiaryName: payout.membership?.user
        ? `${payout.membership.user.fullName}`
        : '—',
      organiserName: payout.group?.owner
        ? `${payout.group.owner.fullName}`
        : '—',
      amount: payout.amountSent ?? payout.amountExpected,
      currency: payout.currency,
      sentAt: payout.sentAt,
      paymentReference: payout.paymentReference,
      paymentMethod: payout.paymentMethod,
      confirmationStatus,
      confirmationMethod,
      confirmationTimestamp,
      disputeStatus:
        dispute && dispute.status !== PayoutDisputeStatus.OPEN
          ? dispute.status
          : dispute
            ? 'Open'
            : null,
    };
  }

  private confirmationStatus(payout: Payout): string {
    switch (payout.status) {
      case PayoutStatus.CONFIRMED_BY_MEMBER:
        return 'Confirmed by beneficiary';
      case PayoutStatus.CONFIRMED_BY_ORGANISER:
        return 'Confirmed by organiser on behalf of beneficiary';
      case PayoutStatus.DISPUTED:
        return 'Disputed — under review';
      case PayoutStatus.CANCELLED:
        return 'Cancelled';
      case PayoutStatus.SENT:
        return 'Reported sent — awaiting beneficiary confirmation';
      default:
        return 'Pending';
    }
  }

  private async loadWithRelations(receiptId: string): Promise<PayoutReceipt> {
    const receipt = await this.receiptRepo.findOne({
      where: { id: receiptId },
      relations: {
        payout: {
          membership: { user: true },
          group: { owner: true },
          round: true,
        },
      },
    });
    if (!receipt) {
      throw new NotFoundException({ error: 'RECEIPT_NOT_FOUND', message: 'Receipt not found' });
    }
    return receipt;
  }

  private async requireAccess(receipt: PayoutReceipt, user: AuthUser): Promise<void> {
    const payout = receipt.payout;
    if (payout.membership.userId === user.userId) return;
    const isOrganiser = await this.groupsService
      .isOrganiser(payout.groupId, user.userId)
      .catch(() => false);
    if (isOrganiser) return;
    if (PLATFORM_ROLES.includes(user.platformRole)) return;
    throw new ForbiddenException({
      error: 'RECEIPT_ACCESS_DENIED',
      message: 'You may only access receipts for payouts you benefit from or organise',
    });
  }

  private async requireOrganiserOrPlatform(
    receipt: PayoutReceipt,
    user: AuthUser,
  ): Promise<void> {
    const payout = receipt.payout;
    if (['SUPER_ADMIN', 'PLATFORM_ADMIN', 'PLATFORM_FINANCE'].includes(user.platformRole)) {
      return;
    }
    await this.groupsService.requireOrganiser(payout.groupId, user.userId);
  }

  present(receipt: PayoutReceipt) {
    const payout = receipt.payout;
    return {
      receiptId: receipt.id,
      receiptNumber: receipt.receiptNumber,
      generationStatus: receipt.generationStatus,
      version: receipt.version,
      generatedAt: receipt.generatedAt,
      failureReason: receipt.failureReason,
      payout: {
        id: payout.id,
        status: payout.status,
        amountExpected: payout.amountExpected,
        amountSent: payout.amountSent,
        currency: payout.currency,
        sentAt: payout.sentAt,
        paymentReference: payout.paymentReference,
        paymentMethod: payout.paymentMethod,
        confirmationDeadline: payout.confirmationDeadline,
        organiserConfirmationReason: payout.organiserConfirmationReason,
      },
    };
  }
}

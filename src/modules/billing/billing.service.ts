import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { compareMoney, subtractMoney } from '../../common/utils/money';
import { GroupRound } from '../groups/entities/group-round.entity';
import { GroupsService } from '../groups/groups.service';
import { RoundStatus } from '../groups/enums/group.enums';
import { RoundActivationService } from '../rounds/round-activation.service';
import { BillingPlan } from './entities/billing-plan.entity';
import { GroupPurchasePayment } from './entities/group-purchase-payment.entity';
import { GroupPurchase } from './entities/group-purchase.entity';
import {
  PaymentAttemptStatus,
  PurchaseStatus,
  PurchaseType,
} from './enums/billing.enums';
import {
  CreatePurchaseDto,
  RejectPurchaseDto,
  ReportPaymentDto,
  UpgradePurchaseDto,
} from './dto/billing.dto';

@Injectable()
export class BillingService {
  constructor(
    @InjectRepository(BillingPlan)
    private readonly plansRepo: Repository<BillingPlan>,
    @InjectRepository(GroupPurchase)
    private readonly purchasesRepo: Repository<GroupPurchase>,
    @InjectRepository(GroupPurchasePayment)
    private readonly paymentsRepo: Repository<GroupPurchasePayment>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly groupsService: GroupsService,
    private readonly roundActivation: RoundActivationService,
  ) {}

  async listPlans(): Promise<BillingPlan[]> {
    return this.plansRepo.find({
      where: { isActive: true },
      order: { price: 'ASC' },
    });
  }

  async getPlan(planId: string): Promise<BillingPlan> {
    const plan = await this.plansRepo.findOne({ where: { id: planId } });
    if (!plan) {
      throw new NotFoundException({
        message: 'Plan not found',
        error: 'PLAN_NOT_FOUND',
      });
    }
    return plan;
  }

  private async findPlanByCode(planCode: string): Promise<BillingPlan> {
    const plan = await this.plansRepo.findOne({
      where: { code: planCode.toUpperCase() },
    });
    if (!plan) {
      throw new NotFoundException({
        message: 'Plan not found',
        error: 'PLAN_NOT_FOUND',
      });
    }
    if (!plan.isActive) {
      throw new ConflictException({
        message: 'Plan is not available for purchase',
        error: 'PLAN_INACTIVE',
      });
    }
    return plan;
  }

  async createPurchase(
    user: AuthUser,
    dto: CreatePurchaseDto,
    idempotencyKey?: string,
  ): Promise<GroupPurchase> {
    await this.groupsService.requireOrganiser(dto.groupId, user.userId);
    const plan = await this.findPlanByCode(dto.planCode);

    const existingForKey = idempotencyKey
      ? await this.purchasesRepo.findOne({
          where: { userId: user.userId, idempotencyKey },
        })
      : null;
    if (existingForKey) {
      return existingForKey;
    }

    const round = await this.resolveRound(
      dto.groupId,
      dto.roundId,
      user.userId,
    );

    const openPurchase = await this.purchasesRepo.findOne({
      where: {
        groupRoundId: round.id,
        status: PurchaseStatus.PENDING,
      },
    });
    const reportedPurchase = await this.purchasesRepo.findOne({
      where: {
        groupRoundId: round.id,
        status: PurchaseStatus.PAYMENT_REPORTED,
      },
    });
    if (openPurchase || reportedPurchase) {
      throw new ConflictException({
        message: 'A purchase is already in progress for this round',
        error: 'PURCHASE_ALREADY_PENDING',
      });
    }

    const paidForRound = await this.purchasesRepo.findOne({
      where: { groupRoundId: round.id, status: PurchaseStatus.PAID },
    });
    if (paidForRound) {
      throw new ConflictException({
        message: 'This round is already paid for; use upgrade instead',
        error: 'ROUND_ALREADY_PAID',
      });
    }

    return this.purchasesRepo.save(
      this.purchasesRepo.create({
        userId: user.userId,
        groupId: dto.groupId,
        groupRoundId: round.id,
        billingPlanId: plan.id,
        purchaseType: PurchaseType.INITIAL_ACTIVATION,
        amountDue: plan.price,
        amountPaid: '0.00',
        currency: plan.currency,
        status: PurchaseStatus.PENDING,
        idempotencyKey:
          idempotencyKey ?? `auto-${crypto.randomUUID()}`,
      }),
    );
  }

  async listPurchases(user: AuthUser): Promise<GroupPurchase[]> {
    return this.purchasesRepo.find({
      where: { userId: user.userId },
      relations: { plan: true, round: true, group: true },
      order: { createdAt: 'DESC' },
    });
  }

  async getPurchase(
    purchaseId: string,
    user: AuthUser,
  ): Promise<GroupPurchase> {
    const purchase = await this.purchasesRepo.findOne({
      where: { id: purchaseId },
      relations: { plan: true, previousPlan: true, round: true, group: true },
    });
    if (!purchase) {
      throw new NotFoundException({
        message: 'Purchase not found',
        error: 'PURCHASE_NOT_FOUND',
      });
    }
    if (purchase.userId !== user.userId) {
      throw new ForbiddenException({
        message: 'You do not own this purchase',
        error: 'FORBIDDEN',
      });
    }
    return purchase;
  }

  async reportPayment(
    purchaseId: string,
    user: AuthUser,
    dto: ReportPaymentDto,
    evidenceFileKey?: string,
  ): Promise<{ purchase: GroupPurchase; payment: GroupPurchasePayment }> {
    const purchase = await this.getPurchase(purchaseId, user);

    if (
      purchase.status !== PurchaseStatus.PENDING &&
      purchase.status !== PurchaseStatus.PAYMENT_REPORTED
    ) {
      throw new ConflictException({
        message: `Purchase is ${purchase.status} and cannot accept new payments`,
        error: 'PURCHASE_NOT_PENDING',
      });
    }
    if (compareMoney(dto.amount, purchase.amountDue) !== 0) {
      throw new ConflictException({
        message: 'Reported amount does not match amount due',
        error: 'PAYMENT_AMOUNT_MISMATCH',
      });
    }

    const payment = await this.paymentsRepo.save(
      this.paymentsRepo.create({
        groupPurchaseId: purchase.id,
        amount: dto.amount,
        currency: purchase.currency,
        paymentMethod: dto.paymentMethod,
        paymentReference: dto.paymentReference ?? null,
        evidenceFileKey: evidenceFileKey ?? null,
        status: PaymentAttemptStatus.REPORTED,
        reportedBy: user.userId,
      }),
    );

    purchase.status = PurchaseStatus.PAYMENT_REPORTED;
    if (dto.paymentReference) {
      purchase.paymentReference = dto.paymentReference;
    }
    const saved = await this.purchasesRepo.save(purchase);
    return { purchase: saved, payment };
  }

  async upgrade(
    purchaseId: string,
    user: AuthUser,
    dto: UpgradePurchaseDto,
    idempotencyKey?: string,
  ): Promise<GroupPurchase> {
    const original = await this.getPurchase(purchaseId, user);
    if (original.status !== PurchaseStatus.PAID) {
      throw new ConflictException({
        message: 'Only a paid purchase can be upgraded',
        error: 'PURCHASE_NOT_PAID',
      });
    }

    if (idempotencyKey) {
      const existing = await this.purchasesRepo.findOne({
        where: { userId: user.userId, idempotencyKey },
      });
      if (existing) return existing;
    }

    const targetPlan = await this.findPlanByCode(dto.targetPlanCode);
    if (targetPlan.id === original.billingPlanId) {
      throw new ConflictException({
        message: 'Target plan is the same as the current plan',
        error: 'UPGRADE_SAME_PLAN',
      });
    }

    const originalPlan = await this.getPlan(original.billingPlanId);
    if (targetPlan.memberLimit <= originalPlan.memberLimit) {
      throw new ConflictException({
        message: 'Target plan must allow more members than the current plan',
        error: 'UPGRADE_NOT_HIGHER',
      });
    }

    const difference = subtractMoney(targetPlan.price, original.amountDue);
    if (compareMoney(difference, '0.00') <= 0) {
      throw new ConflictException({
        message: 'Target plan is not more expensive than the amount already paid',
        error: 'UPGRADE_NO_DIFFERENCE',
      });
    }

    const openUpgrade = await this.purchasesRepo.findOne({
      where: {
        groupRoundId: original.groupRoundId,
        purchaseType: PurchaseType.UPGRADE,
        status: PurchaseStatus.PAYMENT_REPORTED,
      },
    });
    const openPending = await this.purchasesRepo.findOne({
      where: {
        groupRoundId: original.groupRoundId,
        purchaseType: PurchaseType.UPGRADE,
        status: PurchaseStatus.PENDING,
      },
    });
    if (openUpgrade || openPending) {
      throw new ConflictException({
        message: 'An upgrade purchase is already in progress',
        error: 'UPGRADE_ALREADY_PENDING',
      });
    }

    return this.purchasesRepo.save(
      this.purchasesRepo.create({
        userId: user.userId,
        groupId: original.groupId,
        groupRoundId: original.groupRoundId,
        billingPlanId: targetPlan.id,
        previousPlanId: originalPlan.id,
        purchaseType: PurchaseType.UPGRADE,
        amountDue: difference,
        amountPaid: '0.00',
        currency: targetPlan.currency,
        status: PurchaseStatus.PENDING,
        idempotencyKey: idempotencyKey ?? `upgrade-${crypto.randomUUID()}`,
      }),
    );
  }

  /**
   * Manual payment verification (PLATFORM_FINANCE / admin).
   * Marks purchase PAID and activates the linked round in one transaction.
   */
  async verifyPurchase(
    purchaseId: string,
    admin: AuthUser,
  ): Promise<GroupPurchase> {
    return this.dataSource.transaction(async (manager) => {
      const purchase = await manager.findOne(GroupPurchase, {
        where: { id: purchaseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!purchase) {
        throw new NotFoundException({
          message: 'Purchase not found',
          error: 'PURCHASE_NOT_FOUND',
        });
      }
      if (purchase.status === PurchaseStatus.PAID) {
        return (await manager.findOne(GroupPurchase, {
          where: { id: purchaseId },
          relations: { plan: true, round: true, group: true },
        }))!;
      }
      if (purchase.status !== PurchaseStatus.PAYMENT_REPORTED) {
        throw new ConflictException({
          message: 'Purchase has no reported payment to verify',
          error: 'PURCHASE_NOT_REPORTED',
        });
      }

      const payments = await manager.find(GroupPurchasePayment, {
        where: {
          groupPurchaseId: purchase.id,
          status: PaymentAttemptStatus.REPORTED,
        },
      });
      if (payments.length === 0) {
        throw new ConflictException({
          message: 'No reported payment attempt found',
          error: 'PAYMENT_NOT_FOUND',
        });
      }

      const now = new Date();
      for (const payment of payments) {
        payment.status = PaymentAttemptStatus.VERIFIED;
        payment.verifiedBy = admin.userId;
        payment.verifiedAt = now;
        await manager.save(payment);
      }

      purchase.status = PurchaseStatus.PAID;
      purchase.amountPaid = purchase.amountDue;
      purchase.verifiedBy = admin.userId;
      purchase.verifiedAt = now;
      purchase.paidAt = now;
      await manager.save(purchase);

      await this.roundActivation.activateDraftRound(
        manager,
        purchase.groupRoundId,
      );

      return (await manager.findOne(GroupPurchase, {
        where: { id: purchaseId },
        relations: { plan: true, round: true, group: true },
      }))!;
    });
  }

  async rejectPurchase(
    purchaseId: string,
    admin: AuthUser,
    dto: RejectPurchaseDto,
  ): Promise<GroupPurchase> {
    return this.dataSource.transaction(async (manager) => {
      const purchase = await manager.findOne(GroupPurchase, {
        where: { id: purchaseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!purchase) {
        throw new NotFoundException({
          message: 'Purchase not found',
          error: 'PURCHASE_NOT_FOUND',
        });
      }
      if (
        purchase.status === PurchaseStatus.PAID ||
        purchase.status === PurchaseStatus.FAILED
      ) {
        throw new ConflictException({
          message: `Purchase is already ${purchase.status}`,
          error: 'PURCHASE_NOT_REJECTABLE',
        });
      }

      const payments = await manager.find(GroupPurchasePayment, {
        where: {
          groupPurchaseId: purchase.id,
          status: PaymentAttemptStatus.REPORTED,
        },
      });
      for (const payment of payments) {
        payment.status = PaymentAttemptStatus.REJECTED;
        payment.verifiedBy = admin.userId;
        payment.verifiedAt = new Date();
        payment.rejectionReason = dto.reason;
        await manager.save(payment);
      }

      purchase.status = PurchaseStatus.FAILED;
      await manager.save(purchase);
      return purchase;
    });
  }

  async listAllPurchases(): Promise<GroupPurchase[]> {
    return this.purchasesRepo.find({
      relations: { plan: true, round: true, group: true, user: true },
      order: { createdAt: 'DESC' },
    });
  }

  async getAnyPurchase(purchaseId: string): Promise<GroupPurchase> {
    const purchase = await this.purchasesRepo.findOne({
      where: { id: purchaseId },
      relations: { plan: true, previousPlan: true, round: true, group: true, user: true },
    });
    if (!purchase) {
      throw new NotFoundException({
        message: 'Purchase not found',
        error: 'PURCHASE_NOT_FOUND',
      });
    }
    return purchase;
  }

  async listPayments(purchaseId: string): Promise<GroupPurchasePayment[]> {
    return this.paymentsRepo.find({
      where: { groupPurchaseId: purchaseId },
      order: { createdAt: 'DESC' },
    });
  }

  private async resolveRound(
    groupId: string,
    roundId: string | undefined,
    userId: string,
  ): Promise<GroupRound> {
    if (roundId) {
      const found = await this.dataSource
        .getRepository(GroupRound)
        .findOne({ where: { id: roundId, groupId } });
      if (!found) {
        throw new NotFoundException({
          message: 'Round not found',
          error: 'ROUND_NOT_FOUND',
        });
      }
      await this.groupsService.getRound(found.id, userId);
      return found;
    }
    const draft = await this.dataSource.getRepository(GroupRound).findOne({
      where: { groupId, status: RoundStatus.DRAFT },
      order: { roundNumber: 'DESC' },
    });
    if (!draft) {
      throw new ConflictException({
        message: 'No draft round available for activation',
        error: 'NO_DRAFT_ROUND',
      });
    }
    return draft;
  }
}

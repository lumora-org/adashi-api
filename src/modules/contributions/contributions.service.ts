import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { GroupRound } from '../groups/entities/group-round.entity';
import { Membership } from '../groups/entities/membership.entity';
import { GroupsService } from '../groups/groups.service';
import {
  MembershipRole,
  MembershipStatus,
} from '../groups/enums/group.enums';
import {
  DecideContributionDto,
  ReportContributionDto,
  ReverseContributionDto,
} from './dto/contribution.dto';
import { ContributionEvent } from './entities/contribution-event.entity';
import { ContributionEvidence } from './entities/contribution-evidence.entity';
import { Contribution } from './entities/contribution.entity';
import { ContributionStatus } from './enums/contribution.enums';

const REPORTABLE_STATUSES: ContributionStatus[] = [
  ContributionStatus.EXPECTED,
  ContributionStatus.OVERDUE,
  ContributionStatus.REJECTED,
];

@Injectable()
export class ContributionsService {
  constructor(
    @InjectRepository(Contribution)
    private readonly contributionsRepo: Repository<Contribution>,
    @InjectRepository(ContributionEvent)
    private readonly eventsRepo: Repository<ContributionEvent>,
    @InjectRepository(ContributionEvidence)
    private readonly evidenceRepo: Repository<ContributionEvidence>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly groupsService: GroupsService,
    private readonly auditService: AuditService,
  ) {}

  async listForRound(roundId: string, user: AuthUser): Promise<Contribution[]> {
    const round = await this.requireRound(roundId);
    await this.groupsService.requireActiveMembership(round.groupId, user.userId);
    return this.contributionsRepo.find({
      where: { groupRoundId: roundId },
      relations: { membership: { user: true }, cycle: true },
      order: { dueAt: 'ASC', createdAt: 'ASC' },
    });
  }

  async getOne(contributionId: string, user: AuthUser): Promise<Contribution> {
    const { contribution, isOrganiser, isOwner } =
      await this.loadForUser(contributionId, user);
    if (!isOrganiser && !isOwner) {
      throw new ForbiddenException({
        message: 'You do not have access to this contribution',
        error: 'FORBIDDEN',
      });
    }
    return contribution;
  }

  async listForMembership(
    membershipId: string,
    user: AuthUser,
  ): Promise<Contribution[]> {
    const membership = await this.requireMembership(membershipId);
    const actorMembership = await this.groupsService.getMembership(
      membership.groupId,
      user.userId,
    );
    const isSelf = membership.userId === user.userId;
    const isOrganiser =
      actorMembership?.role === MembershipRole.ORGANISER &&
      actorMembership.status === MembershipStatus.ACTIVE;
    if (!isSelf && !isOrganiser) {
      throw new ForbiddenException({
        message: 'You do not have access to this contribution history',
        error: 'FORBIDDEN',
      });
    }
    return this.contributionsRepo.find({
      where: { membershipId },
      relations: { cycle: true },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Member reports a payment for their own contribution.
   * Reported ≠ verified (doc 08 §7.4).
   */
  async report(
    contributionId: string,
    user: AuthUser,
    dto: ReportContributionDto,
  ): Promise<Contribution> {
    const { contribution, membership, isOwner } =
      await this.loadForUser(contributionId, user);
    if (!isOwner) {
      throw new ForbiddenException({
        message: 'Only the contributing member can report a payment',
        error: 'FORBIDDEN',
      });
    }
    return this.performReport(contribution, membership, user, dto);
  }

  /** Alias: report against the member's earliest reportable contribution in a group. */
  async reportForGroup(
    groupId: string,
    user: AuthUser,
    dto: ReportContributionDto,
  ): Promise<Contribution> {
    const membership = await this.groupsService.requireActiveMembership(
      groupId,
      user.userId,
    );
    const target = await this.contributionsRepo.findOne({
      where: {
        membershipId: membership.id,
        status: In(REPORTABLE_STATUSES),
      },
      order: { dueAt: 'ASC', createdAt: 'ASC' },
    });
    if (!target) {
      throw new NotFoundException({
        message: 'No reportable contribution found for you in this group',
        error: 'CONTRIBUTION_NOT_FOUND',
      });
    }
    return this.performReport(target, membership, user, dto);
  }

  private async performReport(
    contribution: Contribution,
    membership: Membership,
    user: AuthUser,
    dto: ReportContributionDto,
  ): Promise<Contribution> {
    const group = await this.groupsService.getEntity(contribution.groupId);
    const settings = (group.settings ?? {}) as {
      allowVariableAmounts?: boolean;
    };

    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOne(Contribution, {
        where: { id: contribution.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) {
        throw new NotFoundException({
          message: 'Contribution not found',
          error: 'CONTRIBUTION_NOT_FOUND',
        });
      }
      if (!REPORTABLE_STATUSES.includes(locked.status)) {
        throw new ConflictException({
          message: `Contribution is ${locked.status} and cannot be reported`,
          error: 'CONTRIBUTION_NOT_REPORTABLE',
        });
      }
      if (
        settings.allowVariableAmounts !== true &&
        dto.amount !== locked.amountExpected
      ) {
        throw new ConflictException({
          message: 'Reported amount must equal the expected contribution',
          error: 'CONTRIBUTION_AMOUNT_MISMATCH',
        });
      }

      const previousStatus = locked.status;
      locked.amountReported = dto.amount;
      locked.paymentDate = new Date(dto.paymentDate);
      locked.paymentReference = dto.paymentReference ?? null;
      locked.paymentChannel = dto.paymentChannel ?? null;
      locked.paymentMethod = dto.paymentMethod ?? null;
      locked.note = dto.note ?? null;
      locked.reportedAt = new Date();
      locked.status = ContributionStatus.REPORTED;
      await manager.save(locked);

      await this.recordEvent(
        manager,
        locked.id,
        user.userId,
        previousStatus,
        ContributionStatus.REPORTED,
        'REPORT',
        null,
        { amountReported: dto.amount },
      );

      await this.auditService.recordFinancialWithOutbox(
        manager,
        {
          actorUserId: user.userId,
          groupId: locked.groupId,
          groupRoundId: locked.groupRoundId,
          entityType: 'contribution',
          entityId: locked.id,
          action: 'contribution.reported',
          previousState: { status: previousStatus },
          newState: { status: locked.status, amountReported: dto.amount },
        },
        {
          eventType: 'contribution.reported',
          aggregateType: 'contribution',
          aggregateId: locked.id,
          payload: {
            groupId: locked.groupId,
            groupRoundId: locked.groupRoundId,
            membershipId: membership.id,
            amount: dto.amount,
          },
        },
      );

      return locked;
    });
  }

  async attachEvidence(
    contributionId: string,
    user: AuthUser,
    file: { filename: string; originalname: string; mimetype: string; size: number },
  ): Promise<ContributionEvidence> {
    const { contribution, isOrganiser, isOwner } =
      await this.loadForUser(contributionId, user);
    if (!isOrganiser && !isOwner) {
      throw new ForbiddenException({
        message: 'You do not have access to this contribution',
        error: 'FORBIDDEN',
      });
    }
    const evidence = await this.evidenceRepo.save(
      this.evidenceRepo.create({
        contributionId: contribution.id,
        uploadedBy: user.userId,
        fileKey: file.filename,
        originalFilename: file.originalname,
        mimeType: file.mimetype,
        fileSize: file.size,
      }),
    );
    return evidence;
  }

  async listEvidence(
    contributionId: string,
    user: AuthUser,
  ): Promise<ContributionEvidence[]> {
    const { isOrganiser, isOwner } = await this.loadForUser(
      contributionId,
      user,
    );
    if (!isOrganiser && !isOwner) {
      throw new ForbiddenException({
        message: 'You do not have access to this contribution',
        error: 'FORBIDDEN',
      });
    }
    return this.evidenceRepo.find({
      where: { contributionId },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Organiser verifies or rejects a reported contribution.
   * Never self-verify; verify is idempotent, never a second effect.
   */
  async decide(
    contributionId: string,
    user: AuthUser,
    dto: DecideContributionDto,
  ): Promise<Contribution> {
    const { contribution, isOrganiser, isOwner } =
      await this.loadForUser(contributionId, user);
    if (!isOrganiser) {
      throw new ForbiddenException({
        message: 'Only the organiser can verify contributions',
        error: 'FORBIDDEN',
      });
    }
    if (isOwner) {
      throw new ForbiddenException({
        message: 'You cannot verify your own contribution report',
        error: 'SELF_VERIFY_FORBIDDEN',
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOne(Contribution, {
        where: { id: contribution.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) {
        throw new NotFoundException({
          message: 'Contribution not found',
          error: 'CONTRIBUTION_NOT_FOUND',
        });
      }

      if (dto.decision === 'VERIFY') {
        if (locked.status === ContributionStatus.VERIFIED) {
          return locked;
        }
        if (locked.status !== ContributionStatus.REPORTED) {
          throw new ConflictException({
            message: `Contribution is ${locked.status} and cannot be verified`,
            error: 'CONTRIBUTION_NOT_REPORTED',
          });
        }
        const previousStatus = locked.status;
        const now = new Date();
        locked.status = ContributionStatus.VERIFIED;
        locked.amountVerified = locked.amountReported;
        locked.verifiedBy = user.userId;
        locked.verifiedAt = now;
        await manager.save(locked);

        await this.recordEvent(
          manager,
          locked.id,
          user.userId,
          previousStatus,
          ContributionStatus.VERIFIED,
          'VERIFY',
          null,
          { amountVerified: locked.amountVerified },
        );
        await this.auditService.recordFinancialWithOutbox(
          manager,
          {
            actorUserId: user.userId,
            groupId: locked.groupId,
            groupRoundId: locked.groupRoundId,
            entityType: 'contribution',
            entityId: locked.id,
            action: 'contribution.verified',
            previousState: { status: previousStatus },
            newState: {
              status: locked.status,
              amountVerified: locked.amountVerified,
            },
          },
          {
            eventType: 'contribution.verified',
            aggregateType: 'contribution',
            aggregateId: locked.id,
            payload: {
              groupId: locked.groupId,
              groupRoundId: locked.groupRoundId,
              amount: locked.amountVerified,
            },
          },
        );
        return locked;
      }

      // REJECT
      if (!dto.reason) {
        throw new ConflictException({
          message: 'A reason is required to reject a contribution',
          error: 'REASON_REQUIRED',
        });
      }
      if (locked.status !== ContributionStatus.REPORTED) {
        throw new ConflictException({
          message: `Contribution is ${locked.status} and cannot be rejected`,
          error: 'CONTRIBUTION_NOT_REPORTED',
        });
      }
      const previousStatus = locked.status;
      locked.status = ContributionStatus.REJECTED;
      locked.rejectedAt = new Date();
      locked.rejectionReason = dto.reason;
      await manager.save(locked);

      await this.recordEvent(
        manager,
        locked.id,
        user.userId,
        previousStatus,
        ContributionStatus.REJECTED,
        'REJECT',
        dto.reason,
        null,
      );
      await this.auditService.recordFinancialWithOutbox(
        manager,
        {
          actorUserId: user.userId,
          groupId: locked.groupId,
          groupRoundId: locked.groupRoundId,
          entityType: 'contribution',
          entityId: locked.id,
          action: 'contribution.rejected',
          previousState: { status: previousStatus },
          newState: { status: locked.status },
          reason: dto.reason,
        },
        {
          eventType: 'contribution.rejected',
          aggregateType: 'contribution',
          aggregateId: locked.id,
          payload: { groupId: locked.groupId, reason: dto.reason },
        },
      );
      return locked;
    });
  }

  /**
   * Reverses a verified contribution. The original record stays visible
   * with its amounts; totals use valid (non-reversed) records only.
   */
  async reverse(
    contributionId: string,
    user: AuthUser,
    dto: ReverseContributionDto,
  ): Promise<Contribution> {
    const { contribution, isOrganiser } = await this.loadForUser(
      contributionId,
      user,
    );
    if (!isOrganiser) {
      throw new ForbiddenException({
        message: 'Only the organiser can reverse contributions',
        error: 'FORBIDDEN',
      });
    }

    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOne(Contribution, {
        where: { id: contribution.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) {
        throw new NotFoundException({
          message: 'Contribution not found',
          error: 'CONTRIBUTION_NOT_FOUND',
        });
      }
      if (locked.status === ContributionStatus.REVERSED) {
        return locked;
      }
      if (locked.status !== ContributionStatus.VERIFIED) {
        throw new ConflictException({
          message: `Contribution is ${locked.status} and can only be reversed from VERIFIED`,
          error: 'CONTRIBUTION_NOT_VERIFIED',
        });
      }

      const previousStatus = locked.status;
      locked.status = ContributionStatus.REVERSED;
      locked.reversedAt = new Date();
      locked.reversalReason = dto.reason;
      await manager.save(locked);

      await this.recordEvent(
        manager,
        locked.id,
        user.userId,
        previousStatus,
        ContributionStatus.REVERSED,
        'REVERSE',
        dto.reason,
        { amountVerified: locked.amountVerified },
      );
      await this.auditService.recordFinancialWithOutbox(
        manager,
        {
          actorUserId: user.userId,
          groupId: locked.groupId,
          groupRoundId: locked.groupRoundId,
          entityType: 'contribution',
          entityId: locked.id,
          action: 'contribution.reversed',
          previousState: {
            status: previousStatus,
            amountVerified: locked.amountVerified,
          },
          newState: { status: locked.status },
          reason: dto.reason,
        },
        {
          eventType: 'contribution.reversed',
          aggregateType: 'contribution',
          aggregateId: locked.id,
          payload: { groupId: locked.groupId, reason: dto.reason },
        },
      );
      return locked;
    });
  }

  async getRoundReport(roundId: string, user: AuthUser) {
    const round = await this.requireRound(roundId);
    await this.groupsService.requireOrganiser(round.groupId, user.userId);

    const rows = await this.contributionsRepo
      .createQueryBuilder('c')
      .select('c.status', 'status')
      .addSelect('COUNT(*)::int', 'count')
      .addSelect('COALESCE(SUM(c.amount_expected), 0)', 'expectedTotal')
      .addSelect('COALESCE(SUM(c.amount_reported), 0)', 'reportedTotal')
      .addSelect('COALESCE(SUM(c.amount_verified), 0)', 'verifiedTotal')
      .where('c.group_round_id = :roundId', { roundId })
      .groupBy('c.status')
      .getRawMany();

    const byStatus: Record<
      string,
      { count: number; expectedTotal: string; reportedTotal: string; verifiedTotal: string }
    > = {};
    let verifiedTotal = '0.00';
    for (const row of rows) {
      byStatus[row.status] = {
        count: row.count,
        expectedTotal: Number(row.expectedTotal).toFixed(2),
        reportedTotal: Number(row.reportedTotal).toFixed(2),
        verifiedTotal: Number(row.verifiedTotal).toFixed(2),
      };
      if (row.status === ContributionStatus.VERIFIED) {
        verifiedTotal = Number(row.verifiedTotal).toFixed(2);
      }
    }

    return {
      roundId,
      byStatus,
      validVerifiedTotal: verifiedTotal,
      note: 'validVerifiedTotal excludes REVERSED contributions',
    };
  }

  async listEvents(contributionId: string, user: AuthUser) {
    await this.getOne(contributionId, user);
    return this.eventsRepo.find({
      where: { contributionId },
      order: { createdAt: 'ASC' },
    });
  }

  private async requireRound(roundId: string): Promise<GroupRound> {
    const round = await this.dataSource
      .getRepository(GroupRound)
      .findOne({ where: { id: roundId } });
    if (!round) {
      throw new NotFoundException({
        message: 'Round not found',
        error: 'ROUND_NOT_FOUND',
      });
    }
    return round;
  }

  private async requireMembership(membershipId: string): Promise<Membership> {
    const membership = await this.dataSource
      .getRepository(Membership)
      .findOne({ where: { id: membershipId } });
    if (!membership) {
      throw new NotFoundException({
        message: 'Membership not found',
        error: 'MEMBERSHIP_NOT_FOUND',
      });
    }
    return membership;
  }

  private async loadForUser(contributionId: string, user: AuthUser) {
    const contribution = await this.contributionsRepo.findOne({
      where: { id: contributionId },
      relations: { membership: true, cycle: true },
    });
    if (!contribution) {
      throw new NotFoundException({
        message: 'Contribution not found',
        error: 'CONTRIBUTION_NOT_FOUND',
      });
    }
    const actorMembership = await this.groupsService.getMembership(
      contribution.groupId,
      user.userId,
    );
    const active =
      actorMembership?.status === MembershipStatus.ACTIVE ||
      actorMembership?.status === MembershipStatus.WITHDRAWAL_PENDING;
    if (!actorMembership || !active) {
      throw new ForbiddenException({
        message: 'You do not have access to this group',
        error: 'FORBIDDEN',
      });
    }
    return {
      contribution,
      membership: contribution.membership,
      isOrganiser: actorMembership.role === MembershipRole.ORGANISER,
      isOwner: contribution.membership.userId === user.userId,
      actorMembership,
    };
  }

  private async recordEvent(
    manager: EntityManager,
    contributionId: string,
    actorUserId: string,
    previousStatus: string | null,
    newStatus: string,
    action: string,
    reason: string | null,
    metadata: Record<string, unknown> | null,
  ): Promise<void> {
    await manager.save(
      manager.create(ContributionEvent, {
        contributionId,
        actorUserId,
        previousStatus,
        newStatus,
        action,
        reason,
        metadata,
      }),
    );
  }
}

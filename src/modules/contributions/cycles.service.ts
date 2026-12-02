import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  addDays,
  addMonths,
  endOfDayUtc,
} from '../../common/utils/date';
import { AuditService } from '../audit/audit.service';
import { GroupRound } from '../groups/entities/group-round.entity';
import { Membership } from '../groups/entities/membership.entity';
import { GroupsService } from '../groups/groups.service';
import {
  MembershipStatus,
  RoundStatus,
} from '../groups/enums/group.enums';
import {
  ContributionType,
  CycleStatus,
  ScheduleFrequency,
  SCHEDULE_INTERVAL_DAYS,
} from './enums/contribution.enums';
import { Contribution } from './entities/contribution.entity';
import { ContributionCycle } from './entities/contribution-cycle.entity';
import { Payout } from '../payouts/entities/payout.entity';
import { PayoutEvent } from '../payouts/entities/payout-event.entity';
import { PayoutStatus, PayoutType } from '../payouts/enums/payout.enums';

interface GroupScheduleSettings {
  scheduleFrequency?: string;
  contributionAmount?: string;
  startDate?: string;
}

@Injectable()
export class CyclesService {
  constructor(
    @InjectRepository(ContributionCycle)
    private readonly cyclesRepo: Repository<ContributionCycle>,
    @InjectRepository(Contribution)
    private readonly contributionsRepo: Repository<Contribution>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly groupsService: GroupsService,
    private readonly auditService: AuditService,
  ) {}

  async list(roundId: string, user: AuthUser): Promise<ContributionCycle[]> {
    const round = await this.requireRound(roundId);
    await this.groupsService.requireActiveMembership(round.groupId, user.userId);
    return this.cyclesRepo.find({
      where: { groupRoundId: roundId },
      relations: { beneficiary: { user: true } },
      order: { cycleNumber: 'ASC' },
    });
  }

  async get(cycleId: string, user: AuthUser): Promise<ContributionCycle> {
    const cycle = await this.requireCycle(cycleId);
    await this.groupsService.requireActiveMembership(
      cycle.round.groupId,
      user.userId,
    );
    return cycle;
  }

  async listContributions(
    cycleId: string,
    user: AuthUser,
  ): Promise<Contribution[]> {
    const cycle = await this.get(cycleId, user);
    return this.contributionsRepo.find({
      where: { cycleId: cycle.id },
      relations: { membership: { user: true } },
      order: { dueAt: 'ASC', createdAt: 'ASC' },
    });
  }

  /**
   * Generates one cycle per eligible member (rotational beneficiary order)
   * plus EXPECTED contributions per (cycle, membership).
   * Idempotent: retrying returns existing cycles without duplicates.
   */
  async generate(roundId: string, user: AuthUser) {
    const round = await this.requireRound(roundId);
    await this.groupsService.requireOrganiser(round.groupId, user.userId);

    const existing = await this.cyclesRepo.find({
      where: { groupRoundId: roundId },
      order: { cycleNumber: 'ASC' },
    });
    if (existing.length > 0) {
      return { cycles: existing, created: false };
    }

    const group = await this.groupsService.getEntity(round.groupId);
    const settings = (group.settings ?? {}) as GroupScheduleSettings;
    if (!settings.startDate) {
      throw new ConflictException({
        message: 'Group settings must include a startDate before generating cycles',
        error: 'SCHEDULE_START_DATE_MISSING',
      });
    }
    const frequency = settings.scheduleFrequency as ScheduleFrequency;
    if (!Object.values(ScheduleFrequency).includes(frequency)) {
      throw new ConflictException({
        message: `Unsupported scheduleFrequency: ${String(settings.scheduleFrequency)}`,
        error: 'SCHEDULE_FREQUENCY_UNSUPPORTED',
      });
    }
    const amount = settings.contributionAmount ?? '0.00';

    return this.dataSource.transaction(async (manager) => {
      const lockedRound = await manager.findOne(GroupRound, {
        where: { id: roundId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedRound) {
        throw new NotFoundException({
          message: 'Round not found',
          error: 'ROUND_NOT_FOUND',
        });
      }
      if (lockedRound.status !== RoundStatus.ACTIVE) {
        throw new ConflictException({
          message: 'Cycles can only be generated for an active round',
          error: 'ROUND_NOT_ACTIVE',
        });
      }

      const duplicate = await manager.count(ContributionCycle, {
        where: { groupRoundId: roundId },
      });
      if (duplicate > 0) {
        const cycles = await manager.find(ContributionCycle, {
          where: { groupRoundId: roundId },
          order: { cycleNumber: 'ASC' },
        });
        return { cycles, created: false };
      }

      const members = await manager.find(Membership, {
        where: { groupId: round.groupId, status: MembershipStatus.ACTIVE },
        order: { createdAt: 'ASC' },
      });
      if (members.length === 0) {
        throw new ConflictException({
          message: 'Group has no active members to schedule',
          error: 'NO_ACTIVE_MEMBERS',
        });
      }

      const startDate = settings.startDate!;
      const cycleCount = members.length;
      const contributionType =
        group.groupType === 'TARGET_BASED'
          ? ContributionType.TARGET_BASED
          : ContributionType.ROTATIONAL;

      const cycles: ContributionCycle[] = [];
      const contributions: Contribution[] = [];

      for (let i = 0; i < cycleCount; i += 1) {
        const start =
          frequency === ScheduleFrequency.MONTHLY
            ? addMonths(startDate, i)
            : addDays(startDate, i * SCHEDULE_INTERVAL_DAYS[frequency]);
        const endExclusive =
          frequency === ScheduleFrequency.MONTHLY
            ? addMonths(startDate, i + 1)
            : addDays(startDate, (i + 1) * SCHEDULE_INTERVAL_DAYS[frequency]);
        const end = addDays(endExclusive, -1);
        const beneficiary = members[i];

        const cycle = manager.create(ContributionCycle, {
          groupRoundId: roundId,
          cycleNumber: i + 1,
          beneficiaryMembershipId: beneficiary.id,
          cycleStartDate: start,
          cycleEndDate: end,
          dueDate: end,
          status:
            i === 0 ? CycleStatus.OPEN : CycleStatus.UPCOMING,
        });
        const savedCycle = await manager.save(cycle);
        cycles.push(savedCycle);

        for (const member of members) {
          contributions.push(
            manager.create(Contribution, {
              groupId: round.groupId,
              groupRoundId: roundId,
              membershipId: member.id,
              cycleId: savedCycle.id,
              contributionType,
              amountExpected: amount,
              currency: 'NGN',
              dueAt: endOfDayUtc(end),
              recordedBy: user.userId,
            }),
          );
        }
      }

      await manager.save(contributions);

      await this.auditService.recordFinancialWithOutbox(
        manager,
        {
          actorUserId: user.userId,
          groupId: round.groupId,
          groupRoundId: roundId,
          entityType: 'contribution_cycle',
          entityId: cycles[0].id,
          action: 'cycles.generated',
          newState: {
            cycleCount: cycles.length,
            contributionCount: contributions.length,
            scheduleFrequency: frequency,
            startDate,
          },
        },
        {
          eventType: 'cycles.generated',
          aggregateType: 'group_round',
          aggregateId: roundId,
          payload: {
            groupId: round.groupId,
            cycleCount: cycles.length,
            contributionCount: contributions.length,
          },
        },
      );

      return { cycles, created: true };
    });
  }

  /**
   * Completes a cycle once every contribution in it reached a terminal
   * status (VERIFIED / REJECTED / REVERSED), and opens the next cycle.
   */
  async complete(cycleId: string, user: AuthUser) {
    const cycle = await this.requireCycle(cycleId);
    await this.groupsService.requireOrganiser(cycle.round.groupId, user.userId);

    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOne(ContributionCycle, {
        where: { id: cycleId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) {
        throw new NotFoundException({
          message: 'Cycle not found',
          error: 'CYCLE_NOT_FOUND',
        });
      }
      if (locked.status === CycleStatus.CLOSED) {
        return { cycle: locked, nextCycle: null };
      }
      if (locked.status !== CycleStatus.OPEN) {
        throw new ConflictException({
          message: `Cycle is ${locked.status} and cannot be completed`,
          error: 'CYCLE_NOT_OPEN',
        });
      }

      const openCounts = await manager
        .createQueryBuilder(Contribution, 'c')
        .select('c.status', 'status')
        .addSelect('COUNT(*)::int', 'count')
        .where('c.cycle_id = :cycleId', { cycleId })
        .groupBy('c.status')
        .getRawMany();
      const pending = openCounts.filter((row) =>
        ['EXPECTED', 'REPORTED', 'OVERDUE'].includes(row.status),
      );
      if (pending.length > 0) {
        throw new ConflictException({
          message: 'Cycle still has contributions awaiting completion',
          error: 'CYCLE_NOT_READY',
          details: Object.fromEntries(
            pending.map((row) => [row.status, row.count]),
          ),
        });
      }

      locked.status = CycleStatus.CLOSED;
      await manager.save(locked);

      const nextCycle = await manager.findOne(ContributionCycle, {
        where: {
          groupRoundId: locked.groupRoundId,
          cycleNumber: locked.cycleNumber + 1,
        },
      });
      if (nextCycle && nextCycle.status === CycleStatus.UPCOMING) {
        nextCycle.status = CycleStatus.OPEN;
        await manager.save(nextCycle);
      }

      // Rotational payout obligation: created atomically when the cycle closes.
      const payout = await this.createPayoutObligation(
        manager,
        locked,
        cycle.round.groupId,
        user.userId,
      );

      await this.auditService.recordFinancialWithOutbox(
        manager,
        {
          actorUserId: user.userId,
          groupId: cycle.round.groupId,
          groupRoundId: locked.groupRoundId,
          entityType: 'contribution_cycle',
          entityId: locked.id,
          action: 'cycle.completed',
          previousState: { status: CycleStatus.OPEN },
          newState: { status: CycleStatus.CLOSED },
        },
        {
          eventType: 'cycle.completed',
          aggregateType: 'contribution_cycle',
          aggregateId: locked.id,
          payload: {
            groupId: cycle.round.groupId,
            groupRoundId: locked.groupRoundId,
            cycleNumber: locked.cycleNumber,
            payoutId: payout?.id ?? null,
          },
        },
      );

      return { cycle: locked, nextCycle, payout };
    });
  }

  /**
   * Creates the beneficiary's ROTATIONAL payout obligation in the caller's
   * transaction. Amount = sum of VERIFIED contributions in the cycle.
   * Idempotent via the partial unique index on cycle_id.
   */
  private async createPayoutObligation(
    manager: DataSource['manager'],
    cycle: ContributionCycle,
    groupId: string,
    actorUserId: string,
  ): Promise<Payout | null> {
    if (!cycle.beneficiaryMembershipId) return null;

    const existing = await manager.findOne(Payout, {
      where: { cycleId: cycle.id },
    });
    if (existing) return existing;

    const rows = (await manager.query(
      `SELECT COALESCE(SUM(amount_verified), 0)::text AS total
       FROM contributions WHERE cycle_id = $1 AND status = 'VERIFIED'`,
      [cycle.id],
    )) as Array<{ total: string }>;
    const amountExpected = Number(rows[0]?.total ?? 0).toFixed(2);

    const payout = await manager.save(
      manager.create(Payout, {
        groupId,
        groupRoundId: cycle.groupRoundId,
        membershipId: cycle.beneficiaryMembershipId,
        cycleId: cycle.id,
        payoutType: PayoutType.ROTATIONAL,
        amountExpected,
        currency: 'NGN',
        status: PayoutStatus.PENDING,
      }),
    );

    await manager.save(
      manager.create(PayoutEvent, {
        payoutId: payout.id,
        actorUserId,
        action: 'CREATED',
        previousStatus: null,
        newStatus: PayoutStatus.PENDING,
        metadata: { cycleId: cycle.id, amountExpected },
      }),
    );

    await this.auditService.recordFinancialWithOutbox(
      manager,
      {
        actorUserId,
        groupId,
        groupRoundId: cycle.groupRoundId,
        entityType: 'payout',
        entityId: payout.id,
        action: 'payout.created',
        newState: {
          status: PayoutStatus.PENDING,
          amountExpected,
          cycleId: cycle.id,
        },
      },
      {
        eventType: 'payout.created',
        aggregateType: 'payout',
        aggregateId: payout.id,
        payload: {
          payoutId: payout.id,
          groupId,
          cycleId: cycle.id,
          beneficiaryMembershipId: cycle.beneficiaryMembershipId,
          amountExpected,
        },
      },
    );

    return payout;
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

  private async requireCycle(cycleId: string): Promise<ContributionCycle> {
    const cycle = await this.cyclesRepo.findOne({
      where: { id: cycleId },
      relations: { round: true },
    });
    if (!cycle) {
      throw new NotFoundException({
        message: 'Cycle not found',
        error: 'CYCLE_NOT_FOUND',
      });
    }
    return cycle;
  }
}

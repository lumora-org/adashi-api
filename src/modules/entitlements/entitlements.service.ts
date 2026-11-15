import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { GroupRound } from '../groups/entities/group-round.entity';
import { GroupsService } from '../groups/groups.service';
import { RoundStatus } from '../groups/enums/group.enums';
import { RoundActivationService } from '../rounds/round-activation.service';
import { FreeEntitlementEvent } from './entities/free-entitlement-event.entity';
import { FreeEntitlement } from './entities/free-entitlement.entity';
import {
  EntitlementEventType,
  EntitlementStatus,
  EntitlementType,
} from './enums/entitlement.enums';
import {
  EntitlementReservationRefDto,
  ReserveEntitlementDto,
} from './dto/entitlement.dto';

const RESERVATION_TTL_MS = 15 * 60 * 1000;

@Injectable()
export class EntitlementsService {
  constructor(
    @InjectRepository(FreeEntitlement)
    private readonly entitlementsRepo: Repository<FreeEntitlement>,
    @InjectRepository(FreeEntitlementEvent)
    private readonly eventsRepo: Repository<FreeEntitlementEvent>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly groupsService: GroupsService,
    private readonly roundActivation: RoundActivationService,
  ) {}

  async getOrCreate(userId: string): Promise<FreeEntitlement> {
    const existing = await this.entitlementsRepo.findOne({
      where: { userId, entitlementType: EntitlementType.FREE_STARTER },
    });
    if (existing) return existing;
    try {
      return await this.entitlementsRepo.save(
        this.entitlementsRepo.create({
          userId,
          entitlementType: EntitlementType.FREE_STARTER,
          status: EntitlementStatus.AVAILABLE,
        }),
      );
    } catch {
      const again = await this.entitlementsRepo.findOne({
        where: { userId, entitlementType: EntitlementType.FREE_STARTER },
      });
      if (again) return again;
      throw new ConflictException({
        message: 'Could not create free entitlement',
        error: 'ENTITLEMENT_CREATE_FAILED',
      });
    }
  }

  async me(user: AuthUser): Promise<FreeEntitlement> {
    return this.getOrCreate(user.userId);
  }

  async reserve(
    user: AuthUser,
    dto: ReserveEntitlementDto,
  ): Promise<FreeEntitlement> {
    if ((dto.planCode ?? '').toUpperCase() !== 'STARTER') {
      throw new ConflictException({
        message: 'Free entitlement only applies to the STARTER plan',
        error: 'ENTITLEMENT_WRONG_PLAN',
      });
    }
    await this.groupsService.requireOrganiser(dto.groupId, user.userId);

    return this.dataSource.transaction(async (manager) => {
      const entitlement = await this.lockEntitlement(manager, user.userId);

      if (entitlement.status === EntitlementStatus.USED) {
        throw new ConflictException({
          message: 'Free entitlement has already been used',
          error: 'FREE_ENTITLEMENT_ALREADY_USED',
        });
      }
      if (entitlement.status === EntitlementStatus.REVOKED) {
        throw new ForbiddenException({
          message: 'Free entitlement has been revoked',
          error: 'FREE_ENTITLEMENT_REVOKED',
        });
      }

      const now = new Date();
      if (entitlement.status === EntitlementStatus.RESERVED) {
        const notExpired =
          entitlement.reservationExpiresAt !== null &&
          entitlement.reservationExpiresAt.getTime() > now.getTime();
        if (notExpired && entitlement.reservedGroupId !== dto.groupId) {
          throw new ConflictException({
            message: 'Free entitlement is reserved for another group',
            error: 'FREE_ENTITLEMENT_RESERVED',
          });
        }
        if (notExpired && entitlement.reservedGroupId === dto.groupId) {
          return entitlement;
        }
      }

      const draftRound = await this.roundActivation.findDraftRoundForGroup(
        manager,
        dto.groupId,
      );
      if (!draftRound) {
        throw new ConflictException({
          message: 'Group has no draft round to activate',
          error: 'NO_DRAFT_ROUND',
        });
      }

      entitlement.status = EntitlementStatus.RESERVED;
      entitlement.reservedGroupId = dto.groupId;
      entitlement.reservedRoundId = draftRound.id;
      entitlement.reservedAt = now;
      entitlement.reservationExpiresAt = new Date(
        now.getTime() + RESERVATION_TTL_MS,
      );
      await manager.save(entitlement);

      await this.recordEvent(manager, entitlement.id, EntitlementEventType.RESERVED, user.userId, {
        groupId: dto.groupId,
        roundId: draftRound.id,
      });

      return entitlement;
    });
  }

  async activate(
    user: AuthUser,
    dto: EntitlementReservationRefDto,
  ): Promise<{ entitlement: FreeEntitlement; roundId: string }> {
    return this.dataSource.transaction(async (manager) => {
      const entitlement = await this.lockEntitlement(manager, user.userId);

      if (entitlement.id !== dto.reservationId) {
        throw new NotFoundException({
          message: 'Reservation not found',
          error: 'RESERVATION_NOT_FOUND',
        });
      }
      if (entitlement.status === EntitlementStatus.USED) {
        throw new ConflictException({
          message: 'Free entitlement has already been used',
          error: 'FREE_ENTITLEMENT_ALREADY_USED',
        });
      }
      if (entitlement.status !== EntitlementStatus.RESERVED) {
        throw new ConflictException({
          message: 'No active reservation to activate',
          error: 'RESERVATION_NOT_ACTIVE',
        });
      }

      const now = new Date();
      if (
        entitlement.reservationExpiresAt === null ||
        entitlement.reservationExpiresAt.getTime() <= now.getTime()
      ) {
        throw new ConflictException({
          message: 'Reservation has expired',
          error: 'RESERVATION_EXPIRED',
        });
      }

      const groupId = entitlement.reservedGroupId;
      const roundId = entitlement.reservedRoundId;
      if (!groupId || !roundId) {
        throw new ConflictException({
          message: 'Reservation is incomplete',
          error: 'RESERVATION_INVALID',
        });
      }

      await this.groupsService.requireOrganiser(groupId, user.userId);

      try {
        const round = await this.roundActivation.activateDraftRound(
          manager,
          roundId,
        );

        entitlement.status = EntitlementStatus.USED;
        entitlement.usedAt = now;
        entitlement.usedGroupRoundId = round.id;
        await manager.save(entitlement);

        await this.recordEvent(
          manager,
          entitlement.id,
          EntitlementEventType.CONSUMED,
          user.userId,
          { groupId, roundId: round.id },
        );

        return { entitlement, roundId: round.id };
      } catch (error) {
        await this.recordEvent(
          manager,
          entitlement.id,
          EntitlementEventType.ACTIVATION_FAILED,
          user.userId,
          {
            groupId,
            roundId,
            reason: error instanceof Error ? error.message : 'unknown',
          },
        );
        throw error;
      }
    });
  }

  async release(
    user: AuthUser,
    dto: EntitlementReservationRefDto,
  ): Promise<FreeEntitlement> {
    return this.dataSource.transaction(async (manager) => {
      const entitlement = await this.lockEntitlement(manager, user.userId);

      if (entitlement.id !== dto.reservationId) {
        throw new NotFoundException({
          message: 'Reservation not found',
          error: 'RESERVATION_NOT_FOUND',
        });
      }
      if (entitlement.status !== EntitlementStatus.RESERVED) {
        throw new ConflictException({
          message: 'Only a reserved entitlement can be released',
          error: 'RESERVATION_NOT_ACTIVE',
        });
      }

      const now = new Date();
      const expired =
        entitlement.reservationExpiresAt !== null &&
        entitlement.reservationExpiresAt.getTime() <= now.getTime();

      if (!expired) {
        const round = entitlement.reservedRoundId
          ? await manager.findOne(GroupRound, {
              where: { id: entitlement.reservedRoundId },
            })
          : null;
        const stillDraft = round?.status === RoundStatus.DRAFT;
        if (stillDraft) {
          throw new ConflictException({
            message: 'Reservation is still valid; only expired or failed reservations can be released',
            error: 'RESERVATION_STILL_VALID',
          });
        }
      }

      entitlement.status = EntitlementStatus.AVAILABLE;
      entitlement.reservedGroupId = null;
      entitlement.reservedRoundId = null;
      entitlement.reservedAt = null;
      entitlement.reservationExpiresAt = null;
      await manager.save(entitlement);

      await this.recordEvent(
        manager,
        entitlement.id,
        EntitlementEventType.RELEASED,
        user.userId,
        { expired },
      );

      return entitlement;
    });
  }

  private async lockEntitlement(
    manager: EntityManager,
    userId: string,
  ): Promise<FreeEntitlement> {
    let entitlement = await manager.findOne(FreeEntitlement, {
      where: { userId, entitlementType: EntitlementType.FREE_STARTER },
      lock: { mode: 'pessimistic_write' },
    });
    if (!entitlement) {
      entitlement = await manager.save(
        manager.create(FreeEntitlement, {
          userId,
          entitlementType: EntitlementType.FREE_STARTER,
          status: EntitlementStatus.AVAILABLE,
        }),
      );
      entitlement = await manager.findOne(FreeEntitlement, {
        where: { userId, entitlementType: EntitlementType.FREE_STARTER },
        lock: { mode: 'pessimistic_write' },
      });
    }
    if (!entitlement) {
      throw new ConflictException({
        message: 'Free entitlement unavailable',
        error: 'ENTITLEMENT_UNAVAILABLE',
      });
    }
    return entitlement;
  }

  private async recordEvent(
    manager: EntityManager,
    entitlementId: string,
    eventType: EntitlementEventType,
    actorUserId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    await manager.save(
      manager.create(FreeEntitlementEvent, {
        entitlementId,
        eventType,
        actorUserId,
        details,
      }),
    );
  }
}

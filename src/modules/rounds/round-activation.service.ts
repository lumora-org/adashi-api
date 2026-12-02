import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { GroupRound } from '../groups/entities/group-round.entity';
import { RoundStatus } from '../groups/enums/group.enums';

@Injectable()
export class RoundActivationService {
  constructor(
    @InjectRepository(GroupRound)
    private readonly roundsRepo: Repository<GroupRound>,
  ) {}

  /**
   * Activates a DRAFT round inside the caller's transaction.
   * Only the billing/entitlement path may activate rounds (spec 04).
   */
  async activateDraftRound(
    manager: EntityManager,
    roundId: string,
  ): Promise<GroupRound> {
    const round = await manager.findOne(GroupRound, {
      where: { id: roundId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!round) {
      throw new NotFoundException({
        message: 'Round not found',
        error: 'ROUND_NOT_FOUND',
      });
    }
    if (round.status === RoundStatus.ACTIVE) {
      return round;
    }
    if (round.status !== RoundStatus.DRAFT) {
      throw new ConflictException({
        message: 'Only draft rounds can be activated',
        error: 'ROUND_NOT_DRAFT',
      });
    }
    round.status = RoundStatus.ACTIVE;
    round.activatedAt = new Date();
    return manager.save(round);
  }

  async findDraftRoundForGroup(
    manager: EntityManager,
    groupId: string,
  ): Promise<GroupRound | null> {
    return manager.findOne(GroupRound, {
      where: { groupId, status: RoundStatus.DRAFT },
      order: { roundNumber: 'DESC' },
      lock: { mode: 'pessimistic_write' },
    });
  }
}

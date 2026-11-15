import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  GroupStatus,
  InvitationStatus,
  MembershipRole,
  MembershipStatus,
  RoundStatus,
} from './enums/group.enums';
import { Group } from './entities/group.entity';
import { GroupRound } from './entities/group-round.entity';
import { Membership } from './entities/membership.entity';
import { Invitation } from './entities/invitation.entity';
import { CreateGroupDto } from './dto/create-group.dto';
import { UpdateGroupDto } from './dto/update-group.dto';
import { InviteMemberDto } from './dto/invite-member.dto';

const INVITATION_TTL_DAYS = 14;

@Injectable()
export class GroupsService {
  constructor(
    @InjectRepository(Group) private readonly groupsRepo: Repository<Group>,
    @InjectRepository(Membership)
    private readonly membershipsRepo: Repository<Membership>,
    @InjectRepository(Invitation)
    private readonly invitationsRepo: Repository<Invitation>,
    @InjectRepository(GroupRound)
    private readonly roundsRepo: Repository<GroupRound>,
  ) {}

  async create(user: AuthUser, dto: CreateGroupDto) {
    const group = await this.groupsRepo.save(
      this.groupsRepo.create({
        ownerId: user.userId,
        name: dto.name,
        description: dto.description ?? null,
        groupType: dto.groupType,
        collectionMethod: dto.collectionMethod,
        settings: dto.settings ?? {},
      }),
    );

    await this.membershipsRepo.save(
      this.membershipsRepo.create({
        groupId: group.id,
        userId: user.userId,
        role: MembershipRole.ORGANISER,
        status: MembershipStatus.ACTIVE,
        joinedAt: new Date(),
      }),
    );

    await this.roundsRepo.save(
      this.roundsRepo.create({
        groupId: group.id,
        roundNumber: 1,
        status: RoundStatus.DRAFT,
        createdBy: user.userId,
      }),
    );

    return group;
  }

  async listForUser(user: AuthUser): Promise<Group[]> {
    const rows = await this.membershipsRepo
      .createQueryBuilder('m')
      .innerJoinAndSelect('m.group', 'g')
      .where('m.user_id = :userId', { userId: user.userId })
      .andWhere('m.status IN (:...statuses)', {
        statuses: [MembershipStatus.ACTIVE, MembershipStatus.WITHDRAWAL_PENDING],
      })
      .orderBy('g.created_at', 'DESC')
      .getMany();
    return rows.map((m) => m.group);
  }

  async getEntity(groupId: string): Promise<Group> {
    const group = await this.groupsRepo.findOne({ where: { id: groupId } });
    if (!group) {
      throw new NotFoundException({
        message: 'Group not found',
        error: 'GROUP_NOT_FOUND',
      });
    }
    return group;
  }

  async getMembership(
    groupId: string,
    userId: string,
  ): Promise<Membership | null> {
    return this.membershipsRepo.findOne({
      where: { groupId, userId },
    });
  }

  async requireActiveMembership(
    groupId: string,
    userId: string,
  ): Promise<Membership> {
    const membership = await this.getMembership(groupId, userId);
    if (
      !membership ||
      (membership.status !== MembershipStatus.ACTIVE &&
        membership.status !== MembershipStatus.WITHDRAWAL_PENDING)
    ) {
      throw new ForbiddenException({
        message: 'You do not have access to this group',
        error: 'FORBIDDEN',
      });
    }
    return membership;
  }

  async requireOrganiser(groupId: string, userId: string): Promise<Membership> {
    const membership = await this.requireActiveMembership(groupId, userId);
    if (membership.role !== MembershipRole.ORGANISER) {
      throw new ForbiddenException({
        message: 'Organiser permission required',
        error: 'FORBIDDEN',
      });
    }
    return membership;
  }

  async isOrganiser(groupId: string, userId: string): Promise<boolean> {
    const membership = await this.getMembership(groupId, userId);
    return !!membership && membership.role === MembershipRole.ORGANISER;
  }

  async requireActiveMembershipByRound(
    roundId: string,
    userId: string,
  ): Promise<Membership> {
    const round = await this.roundsRepo.findOne({ where: { id: roundId } });
    if (!round) {
      throw new NotFoundException({ message: 'Round not found', error: 'ROUND_NOT_FOUND' });
    }
    return this.requireActiveMembership(round.groupId, userId);
  }

  async update(
    groupId: string,
    userId: string,
    dto: UpdateGroupDto,
  ): Promise<Group> {
    await this.requireOrganiser(groupId, userId);
    const group = await this.getEntity(groupId);
    if (dto.name !== undefined) group.name = dto.name;
    if (dto.description !== undefined) group.description = dto.description;
    if (dto.collectionMethod !== undefined) {
      group.collectionMethod = dto.collectionMethod;
    }
    if (dto.settings !== undefined) group.settings = dto.settings;
    if (dto.status !== undefined) {
      // Only allow close/suspend via explicit status transitions here
      group.status = dto.status;
    }
    return this.groupsRepo.save(group);
  }

  async close(groupId: string, userId: string): Promise<Group> {
    await this.requireOrganiser(groupId, userId);
    const group = await this.getEntity(groupId);
    group.status = GroupStatus.CLOSED;
    return this.groupsRepo.save(group);
  }

  async getSummary(groupId: string, userId: string) {
    await this.requireActiveMembership(groupId, userId);
    const group = await this.getEntity(groupId);
    const memberCount = await this.membershipsRepo.count({
      where: { groupId, status: MembershipStatus.ACTIVE },
    });
    const rounds = await this.roundsRepo.find({
      where: { groupId },
      order: { roundNumber: 'DESC' },
    });
    const currentRound =
      rounds.find((r) =>
        [
          RoundStatus.ACTIVE,
          RoundStatus.IN_PROGRESS,
          RoundStatus.AWAITING_DISTRIBUTION,
          RoundStatus.PENDING_PAYMENT,
          RoundStatus.DRAFT,
        ].includes(r.status),
      ) ?? rounds[0];

    return {
      group,
      memberCount,
      currentRound: currentRound ?? null,
      roundCount: rounds.length,
    };
  }

  async listMembers(groupId: string, userId: string) {
    await this.requireActiveMembership(groupId, userId);
    return this.membershipsRepo.find({
      where: { groupId },
      relations: { user: true },
      order: { createdAt: 'ASC' },
    });
  }

  async getMember(groupId: string, membershipId: string, userId: string) {
    await this.requireActiveMembership(groupId, userId);
    const membership = await this.membershipsRepo.findOne({
      where: { id: membershipId, groupId },
      relations: { user: true },
    });
    if (!membership) {
      throw new NotFoundException({
        message: 'Membership not found',
        error: 'MEMBERSHIP_NOT_FOUND',
      });
    }
    return membership;
  }

  async invite(
    groupId: string,
    userId: string,
    dto: InviteMemberDto,
  ): Promise<Invitation> {
    await this.requireOrganiser(groupId, userId);
    if (!dto.email && !dto.phoneNumber) {
      throw new ForbiddenException({
        message: 'email or phoneNumber is required',
        error: 'VALIDATION_ERROR',
      });
    }

    const activeCount = await this.membershipsRepo.count({
      where: { groupId, status: MembershipStatus.ACTIVE },
    });
    const settings = (await this.getEntity(groupId)).settings as {
      memberLimit?: number;
    };
    if (
      typeof settings?.memberLimit === 'number' &&
      activeCount >= settings.memberLimit
    ) {
      throw new ForbiddenException({
        message: 'Group member limit reached',
        error: 'GROUP_MEMBER_LIMIT_EXCEEDED',
      });
    }

    // Prevent inviting an existing active member by email
    if (dto.email) {
      const existingUser = await this.membershipsRepo
        .createQueryBuilder('m')
        .innerJoin('m.user', 'u')
        .where('m.group_id = :groupId', { groupId })
        .andWhere('u.email = :email', { email: dto.email })
        .andWhere('m.status = :status', { status: MembershipStatus.ACTIVE })
        .getOne();
      if (existingUser) {
        throw new ForbiddenException({
          message: 'User is already a member of this group',
          error: 'ALREADY_MEMBER',
        });
      }
    }

    const expiresAt = new Date(
      Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    return this.invitationsRepo.save(
      this.invitationsRepo.create({
        groupId,
        invitedBy: userId,
        email: dto.email ?? null,
        phoneNumber: dto.phoneNumber ?? null,
        message: dto.message ?? null,
        status: InvitationStatus.PENDING,
        expiresAt,
      }),
    );
  }

  async listInvitations(groupId: string, userId: string) {
    await this.requireOrganiser(groupId, userId);
    return this.invitationsRepo.find({
      where: { groupId },
      order: { createdAt: 'DESC' },
    });
  }

  async acceptInvitation(invitationId: string, user: AuthUser) {
    const invitation = await this.invitationsRepo.findOne({
      where: { id: invitationId },
    });
    if (!invitation) {
      throw new NotFoundException({
        message: 'Invitation not found',
        error: 'INVITATION_NOT_FOUND',
      });
    }

    const isIntended =
      invitation.inviteeUserId === user.userId ||
      (invitation.email ?? '').toLowerCase() === user.email.toLowerCase();
    if (!isIntended) {
      throw new ForbiddenException({
        message: 'This invitation is not intended for you',
        error: 'FORBIDDEN',
      });
    }

    if (invitation.status !== InvitationStatus.PENDING) {
      throw new ForbiddenException({
        message: `Invitation is already ${invitation.status}`,
        error: 'INVITATION_NOT_PENDING',
      });
    }
    if (invitation.expiresAt.getTime() < Date.now()) {
      invitation.status = InvitationStatus.EXPIRED;
      await this.invitationsRepo.save(invitation);
      throw new ForbiddenException({
        message: 'Invitation has expired',
        error: 'INVITATION_EXPIRED',
      });
    }

    const existing = await this.getMembership(
      invitation.groupId,
      user.userId,
    );
    if (existing && existing.status === MembershipStatus.ACTIVE) {
      invitation.status = InvitationStatus.ACCEPTED;
      invitation.acceptedAt = new Date();
      await this.invitationsRepo.save(invitation);
      return existing;
    }

    const membership = existing
      ? await this.membershipsRepo.save({
          ...existing,
          status: MembershipStatus.ACTIVE,
          joinedAt: existing.joinedAt ?? new Date(),
        })
      : await this.membershipsRepo.save(
          this.membershipsRepo.create({
            groupId: invitation.groupId,
            userId: user.userId,
            role: MembershipRole.MEMBER,
            status: MembershipStatus.ACTIVE,
            joinedAt: new Date(),
          }),
        );

    invitation.status = InvitationStatus.ACCEPTED;
    invitation.acceptedAt = new Date();
    invitation.inviteeUserId = user.userId;
    await this.invitationsRepo.save(invitation);

    return membership;
  }

  async rejectInvitation(invitationId: string, user: AuthUser) {
    const invitation = await this.invitationsRepo.findOne({
      where: { id: invitationId },
    });
    if (!invitation) {
      throw new NotFoundException({
        message: 'Invitation not found',
        error: 'INVITATION_NOT_FOUND',
      });
    }
    const isIntended =
      invitation.inviteeUserId === user.userId ||
      (invitation.email ?? '').toLowerCase() === user.email.toLowerCase();
    if (!isIntended) {
      throw new ForbiddenException({
        message: 'This invitation is not intended for you',
        error: 'FORBIDDEN',
      });
    }
    if (invitation.status !== InvitationStatus.PENDING) {
      throw new ForbiddenException({
        message: `Invitation is already ${invitation.status}`,
        error: 'INVITATION_NOT_PENDING',
      });
    }
    invitation.status = InvitationStatus.REJECTED;
    invitation.rejectedAt = new Date();
    return this.invitationsRepo.save(invitation);
  }

  async listRounds(groupId: string, userId: string) {
    await this.requireActiveMembership(groupId, userId);
    return this.roundsRepo.find({
      where: { groupId },
      order: { roundNumber: 'DESC' },
    });
  }

  async createRound(groupId: string, userId: string) {
    await this.requireOrganiser(groupId, userId);
    const latest = await this.roundsRepo.findOne({
      where: { groupId },
      order: { roundNumber: 'DESC' },
    });
    if (latest && latest.status !== RoundStatus.COMPLETED) {
      throw new ForbiddenException({
        message: 'Current round must be completed before creating a new one',
        error: 'ROUND_NOT_COMPLETED',
      });
    }
    return this.roundsRepo.save(
      this.roundsRepo.create({
        groupId,
        roundNumber: (latest?.roundNumber ?? 0) + 1,
        status: RoundStatus.DRAFT,
        createdBy: userId,
      }),
    );
  }

  async getRound(roundId: string, userId: string): Promise<GroupRound> {
    const round = await this.roundsRepo.findOne({
      where: { id: roundId },
    });
    if (!round) {
      throw new NotFoundException({
        message: 'Round not found',
        error: 'ROUND_NOT_FOUND',
      });
    }
    await this.requireActiveMembership(round.groupId, userId);
    return round;
  }
}

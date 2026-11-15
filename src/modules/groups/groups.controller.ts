import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { CreateGroupDto } from './dto/create-group.dto';
import { InviteMemberDto } from './dto/invite-member.dto';
import { UpdateGroupDto } from './dto/update-group.dto';
import { GroupsService } from './groups.service';

@ApiTags('groups')
@ApiBearerAuth()
@Controller('groups')
export class GroupsController {
  constructor(private readonly groupsService: GroupsService) {}

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateGroupDto) {
    const group = await this.groupsService.create(user, dto);
    return { message: 'Group created successfully', data: group };
  }

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    const groups = await this.groupsService.listForUser(user);
    return { message: 'Groups retrieved successfully', data: groups };
  }

  @Get(':groupId')
  async getOne(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ) {
    await this.groupsService.requireActiveMembership(groupId, user.userId);
    const group = await this.groupsService.getEntity(groupId);
    return { message: 'Group retrieved successfully', data: group };
  }

  @Patch(':groupId')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: UpdateGroupDto,
  ) {
    const group = await this.groupsService.update(groupId, user.userId, dto);
    return { message: 'Group updated successfully', data: group };
  }

  @Post(':groupId/close')
  async close(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ) {
    const group = await this.groupsService.close(groupId, user.userId);
    return { message: 'Group closed successfully', data: group };
  }

  @Get(':groupId/summary')
  async summary(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ) {
    const summary = await this.groupsService.getSummary(groupId, user.userId);
    return { message: 'Group summary retrieved successfully', data: summary };
  }

  @Get(':groupId/members')
  async members(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ) {
    const members = await this.groupsService.listMembers(groupId, user.userId);
    return { message: 'Members retrieved successfully', data: members };
  }

  @Get(':groupId/members/:membershipId')
  async member(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
  ) {
    const member = await this.groupsService.getMember(
      groupId,
      membershipId,
      user.userId,
    );
    return { message: 'Member retrieved successfully', data: member };
  }

  @Post(':groupId/invitations')
  async invite(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: InviteMemberDto,
  ) {
    const invitation = await this.groupsService.invite(
      groupId,
      user.userId,
      dto,
    );
    return { message: 'Invitation sent successfully', data: invitation };
  }

  @Get(':groupId/invitations')
  async invitations(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ) {
    const invitations = await this.groupsService.listInvitations(
      groupId,
      user.userId,
    );
    return {
      message: 'Invitations retrieved successfully',
      data: invitations,
    };
  }

  @Get(':groupId/rounds')
  async rounds(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ) {
    const rounds = await this.groupsService.listRounds(groupId, user.userId);
    return { message: 'Rounds retrieved successfully', data: rounds };
  }

  @Post(':groupId/rounds')
  async createRound(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
  ) {
    const round = await this.groupsService.createRound(groupId, user.userId);
    return { message: 'Round created successfully', data: round };
  }
}

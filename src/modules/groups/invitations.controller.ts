import { Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { GroupsService } from './groups.service';

@ApiTags('invitations')
@ApiBearerAuth()
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly groupsService: GroupsService) {}

  @Post(':invitationId/accept')
  async accept(
    @CurrentUser() user: AuthUser,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ) {
    const membership = await this.groupsService.acceptInvitation(
      invitationId,
      user,
    );
    return {
      message: 'Invitation accepted successfully',
      data: membership,
    };
  }

  @Post(':invitationId/reject')
  async reject(
    @CurrentUser() user: AuthUser,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ) {
    const invitation = await this.groupsService.rejectInvitation(
      invitationId,
      user,
    );
    return {
      message: 'Invitation rejected successfully',
      data: invitation,
    };
  }
}

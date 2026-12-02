import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { GroupsService } from '../groups/groups.service';

@ApiTags('rounds')
@ApiBearerAuth()
@Controller('rounds')
export class RoundsController {
  constructor(private readonly groupsService: GroupsService) {}

  @Get(':roundId')
  async getOne(
    @CurrentUser() user: AuthUser,
    @Param('roundId', ParseUUIDPipe) roundId: string,
  ) {
    const round = await this.groupsService.getRound(roundId, user.userId);
    return { message: 'Round retrieved successfully', data: round };
  }
}

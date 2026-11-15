import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { CyclesService } from './cycles.service';

@ApiTags('cycles')
@ApiBearerAuth()
@Controller()
export class CyclesController {
  constructor(private readonly cyclesService: CyclesService) {}

  @Get('rounds/:roundId/cycles')
  async list(
    @CurrentUser() user: AuthUser,
    @Param('roundId', ParseUUIDPipe) roundId: string,
  ) {
    const data = await this.cyclesService.list(roundId, user);
    return { message: 'Cycles retrieved successfully', data };
  }

  @Post('rounds/:roundId/cycles/generate')
  async generate(
    @CurrentUser() user: AuthUser,
    @Param('roundId', ParseUUIDPipe) roundId: string,
  ) {
    const result = await this.cyclesService.generate(roundId, user);
    return {
      message: result.created
        ? 'Cycles generated successfully'
        : 'Cycles already exist',
      data: result.cycles,
      meta: { created: result.created },
    };
  }

  @Get('cycles/:cycleId')
  async getOne(
    @CurrentUser() user: AuthUser,
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
  ) {
    const data = await this.cyclesService.get(cycleId, user);
    return { message: 'Cycle retrieved successfully', data };
  }

  @Get('cycles/:cycleId/contributions')
  async contributions(
    @CurrentUser() user: AuthUser,
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
  ) {
    const data = await this.cyclesService.listContributions(cycleId, user);
    return { message: 'Cycle contributions retrieved successfully', data };
  }

  @Post('cycles/:cycleId/complete')
  async complete(
    @CurrentUser() user: AuthUser,
    @Param('cycleId', ParseUUIDPipe) cycleId: string,
  ) {
    const result = await this.cyclesService.complete(cycleId, user);
    return {
      message: 'Cycle completed successfully',
      data: {
        cycle: result.cycle,
        nextCycle: result.nextCycle,
        payout: result.payout ?? null,
      },
    };
  }
}

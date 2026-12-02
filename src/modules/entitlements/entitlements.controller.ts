import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import {
  EntitlementReservationRefDto,
  ReserveEntitlementDto,
} from './dto/entitlement.dto';
import { EntitlementsService } from './entitlements.service';

@ApiTags('entitlements')
@ApiBearerAuth()
@Controller('entitlements')
export class EntitlementsController {
  constructor(private readonly entitlementsService: EntitlementsService) {}

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const data = await this.entitlementsService.me(user);
    return { message: 'Entitlement retrieved successfully', data };
  }

  @Post('reserve')
  async reserve(
    @CurrentUser() user: AuthUser,
    @Body() dto: ReserveEntitlementDto,
  ) {
    const data = await this.entitlementsService.reserve(user, dto);
    return { message: 'Free entitlement reserved successfully', data };
  }

  @Post('activate')
  async activate(
    @CurrentUser() user: AuthUser,
    @Body() dto: EntitlementReservationRefDto,
  ) {
    const data = await this.entitlementsService.activate(user, dto);
    return { message: 'Free entitlement activated successfully', data };
  }

  @Post('release')
  async release(
    @CurrentUser() user: AuthUser,
    @Body() dto: EntitlementReservationRefDto,
  ) {
    const data = await this.entitlementsService.release(user, dto);
    return { message: 'Reservation released successfully', data };
  }
}

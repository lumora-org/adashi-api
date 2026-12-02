import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { PlatformRoles } from '../../common/decorators/platform-roles.decorator';
import { PlatformRoleGuard } from '../../common/guards/platform-role.guard';
import { PlatformRole } from '../users/enums/user.enums';
import { BillingService } from './billing.service';
import { RejectPurchaseDto, VerifyPurchaseDto } from './dto/billing.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/billing')
@UseGuards(PlatformRoleGuard)
export class AdminBillingController {
  constructor(private readonly billingService: BillingService) {}

  @Get('group-purchases')
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.PLATFORM_FINANCE,
    PlatformRole.PLATFORM_AUDITOR,
  )
  async listPurchases() {
    const data = await this.billingService.listAllPurchases();
    return { message: 'Purchases retrieved successfully', data };
  }

  @Get('group-purchases/:purchaseId')
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.PLATFORM_FINANCE,
    PlatformRole.PLATFORM_AUDITOR,
  )
  async getPurchase(
    @Param('purchaseId', ParseUUIDPipe) purchaseId: string,
  ) {
    const data = await this.billingService.getAnyPurchase(purchaseId);
    const payments = await this.billingService.listPayments(purchaseId);
    return { message: 'Purchase retrieved successfully', data: { purchase: data, payments } };
  }

  @Post('group-purchases/:purchaseId/verify')
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.PLATFORM_FINANCE,
  )
  async verify(
    @CurrentUser() admin: AuthUser,
    @Param('purchaseId', ParseUUIDPipe) purchaseId: string,
    @Body() _dto: VerifyPurchaseDto,
  ) {
    const data = await this.billingService.verifyPurchase(purchaseId, admin);
    return { message: 'Purchase verified and round activated', data };
  }

  @Post('group-purchases/:purchaseId/reject')
  @PlatformRoles(
    PlatformRole.SUPER_ADMIN,
    PlatformRole.PLATFORM_ADMIN,
    PlatformRole.PLATFORM_FINANCE,
  )
  async reject(
    @CurrentUser() admin: AuthUser,
    @Param('purchaseId', ParseUUIDPipe) purchaseId: string,
    @Body() dto: RejectPurchaseDto,
  ) {
    const data = await this.billingService.rejectPurchase(
      purchaseId,
      admin,
      dto,
    );
    return { message: 'Purchase rejected', data };
  }
}

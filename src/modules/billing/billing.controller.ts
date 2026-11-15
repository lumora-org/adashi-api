import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { BillingService } from './billing.service';
import {
  CreatePurchaseDto,
  ReportPaymentDto,
  UpgradePurchaseDto,
} from './dto/billing.dto';

const UPLOAD_DIR = process.env.UPLOAD_DIR ?? join(process.cwd(), 'storage', 'evidence');

@ApiTags('billing')
@ApiBearerAuth()
@Controller('billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Get('plans')
  async plans() {
    const data = await this.billingService.listPlans();
    return { message: 'Plans retrieved successfully', data };
  }

  @Get('plans/:planId')
  async plan(@Param('planId', ParseUUIDPipe) planId: string) {
    const data = await this.billingService.getPlan(planId);
    return { message: 'Plan retrieved successfully', data };
  }

  @Post('purchases')
  async createPurchase(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePurchaseDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const data = await this.billingService.createPurchase(
      user,
      dto,
      idempotencyKey,
    );
    return { message: 'Purchase created successfully', data };
  }

  @Get('purchases')
  async listPurchases(@CurrentUser() user: AuthUser) {
    const data = await this.billingService.listPurchases(user);
    return { message: 'Purchases retrieved successfully', data };
  }

  @Get('purchases/:purchaseId')
  async getPurchase(
    @CurrentUser() user: AuthUser,
    @Param('purchaseId', ParseUUIDPipe) purchaseId: string,
  ) {
    const data = await this.billingService.getPurchase(purchaseId, user);
    return { message: 'Purchase retrieved successfully', data };
  }

  @Post('purchases/:purchaseId/payments')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('evidence', {
      storage: diskStorage({
        destination: UPLOAD_DIR,
        filename: (_req, file, cb) => {
          const safeExt = (extname(file.originalname) || '').toLowerCase();
          cb(null, `${randomUUID()}${safeExt}`);
        },
      }),
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const allowed = [
          'image/png',
          'image/jpeg',
          'image/webp',
          'application/pdf',
        ];
        if (allowed.includes(file.mimetype)) {
          cb(null, true);
        } else {
          cb(new Error('Only PNG, JPEG, WEBP or PDF evidence files are allowed'), false);
        }
      },
    }),
  )
  async reportPayment(
    @CurrentUser() user: AuthUser,
    @Param('purchaseId', ParseUUIDPipe) purchaseId: string,
    @Body() dto: ReportPaymentDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    const { purchase, payment } = await this.billingService.reportPayment(
      purchaseId,
      user,
      dto,
      file?.filename,
    );
    return {
      message: 'Payment reported successfully',
      data: { purchase, payment },
    };
  }

  @Post('purchases/:purchaseId/upgrade')
  async upgrade(
    @CurrentUser() user: AuthUser,
    @Param('purchaseId', ParseUUIDPipe) purchaseId: string,
    @Body() dto: UpgradePurchaseDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const data = await this.billingService.upgrade(
      purchaseId,
      user,
      dto,
      idempotencyKey,
    );
    return { message: 'Upgrade purchase created successfully', data };
  }
}

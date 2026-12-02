import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import { extname, join } from 'path';
import { diskStorage } from 'multer';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import {
  ConfirmPayoutDto,
  ConfirmPayoutOnBehalfDto,
  DisputePayoutDto,
  MarkPayoutSentDto,
  ResolveDisputeDto,
} from './dto/payout.dto';
import { PayoutsService } from './payouts.service';

const UPLOAD_DIR =
  process.env.UPLOAD_DIR ?? join(process.cwd(), 'storage', 'evidence');

@ApiTags('Payouts')
@Controller()
export class PayoutsController {
  constructor(private readonly payoutsService: PayoutsService) {}

  @Get('rounds/:roundId/payouts')
  async listForRound(
    @CurrentUser() user: AuthUser,
    @Param('roundId', ParseUUIDPipe) roundId: string,
  ) {
    const data = await this.payoutsService.listForRound(roundId, user);
    return { message: 'Payouts retrieved successfully', data };
  }

  @Get('rounds/:roundId/payout-report')
  async payoutReport(
    @CurrentUser() user: AuthUser,
    @Param('roundId', ParseUUIDPipe) roundId: string,
  ) {
    const data = await this.payoutsService.payoutReport(roundId, user);
    return { message: 'Payout report retrieved successfully', data };
  }

  @Get('payouts/:payoutId')
  async getOne(
    @CurrentUser() user: AuthUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
  ) {
    const data = await this.payoutsService.getOne(payoutId, user);
    return { message: 'Payout retrieved successfully', data };
  }

  @Get('payouts/:payoutId/events')
  async listEvents(
    @CurrentUser() user: AuthUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
  ) {
    const data = await this.payoutsService.listEvents(payoutId, user);
    return { message: 'Payout events retrieved successfully', data };
  }

  @Post('payouts/:payoutId/mark-sent')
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
        const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
        if (allowed.includes(file.mimetype)) {
          cb(null, true);
        } else {
          cb(new Error('Only PNG, JPEG, WEBP or PDF evidence files are allowed'), false);
        }
      },
    }),
  )
  async markSent(
    @CurrentUser() user: AuthUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() dto: MarkPayoutSentDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!dto || !dto.amountSent || !dto.paymentDate) {
      throw new BadRequestException({
        error: 'INVALID_MARK_SENT_PAYLOAD',
        message: 'amountSent and paymentDate are required',
      });
    }
    const data = await this.payoutsService.markSent(
      payoutId,
      user,
      dto,
      file ? file.filename : undefined,
    );
    return {
      message: 'Payout marked as sent; receipt generation queued',
      data,
    };
  }

  @Post('payouts/:payoutId/confirm-received')
  async confirmReceived(
    @CurrentUser() user: AuthUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() dto: ConfirmPayoutDto,
  ) {
    const data = await this.payoutsService.confirmReceived(payoutId, user, dto ?? {});
    return { message: 'Payout confirmed by beneficiary', data };
  }

  @Post('payouts/:payoutId/confirm-on-behalf')
  async confirmOnBehalf(
    @CurrentUser() user: AuthUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() dto: ConfirmPayoutOnBehalfDto,
  ) {
    const data = await this.payoutsService.confirmOnBehalf(payoutId, user, dto);
    return { message: 'Payout confirmed by organiser on behalf of beneficiary', data };
  }

  @Post('payouts/:payoutId/dispute')
  async dispute(
    @CurrentUser() user: AuthUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() dto: DisputePayoutDto,
  ) {
    const data = await this.payoutsService.dispute(payoutId, user, dto);
    return { message: 'Payout dispute raised', data };
  }

  @Post('payouts/:payoutId/resolve-dispute')
  async resolveDispute(
    @CurrentUser() user: AuthUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    const data = await this.payoutsService.resolveDispute(payoutId, user, dto);
    return { message: 'Payout dispute resolved', data };
  }
}

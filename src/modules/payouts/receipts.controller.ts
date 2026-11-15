import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { statSync } from 'fs';
import { createReadStream } from 'fs';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { PayoutsService } from './payouts.service';
import { ReceiptsService } from './receipts.service';

@ApiTags('Payout receipts')
@Controller()
export class ReceiptsController {
  constructor(
    private readonly receiptsService: ReceiptsService,
    private readonly payoutsService: PayoutsService,
  ) {}

  @Get('payouts/:payoutId/receipt')
  async forPayout(
    @CurrentUser() user: AuthUser,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
  ) {
    const payout = await this.payoutsService.getOne(payoutId, user);
    const receiptId = (payout as { receipt?: { receiptId?: string } | null }).receipt
      ?.receiptId;
    if (!receiptId) {
      return { message: 'No receipt exists for this payout yet', data: null };
    }
    const data = await this.receiptsService.getDetails(receiptId, user);
    return { message: 'Receipt retrieved successfully', data };
  }

  @Get('receipts/:receiptId')
  async getOne(
    @CurrentUser() user: AuthUser,
    @Param('receiptId', ParseUUIDPipe) receiptId: string,
  ) {
    const data = await this.receiptsService.getDetails(receiptId, user);
    return { message: 'Receipt retrieved successfully', data };
  }

  @Get('receipts/:receiptId/download')
  @Header('Content-Type', 'application/pdf')
  async download(
    @CurrentUser() user: AuthUser,
    @Param('receiptId', ParseUUIDPipe) receiptId: string,
    @Res() res: Response,
  ) {
    const { filePath, filename } = await this.receiptsService.download(receiptId, user);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', statSync(filePath).size);
    createReadStream(filePath).pipe(res);
  }

  @Post('receipts/:receiptId/regenerate')
  async regenerate(
    @CurrentUser() user: AuthUser,
    @Param('receiptId', ParseUUIDPipe) receiptId: string,
  ) {
    const data = await this.receiptsService.regenerate(receiptId, user);
    return { message: 'Receipt regeneration queued', data };
  }
}

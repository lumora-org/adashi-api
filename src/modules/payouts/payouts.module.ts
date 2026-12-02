import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { GroupsModule } from '../groups/groups.module';
import { ClockService } from '../../common/services/clock.service';
import { PayoutDispute } from './entities/payout-dispute.entity';
import { PayoutEvent } from './entities/payout-event.entity';
import { PayoutReceipt } from './entities/payout-receipt.entity';
import { Payout } from './entities/payout.entity';
import { PayoutsController } from './payouts.controller';
import { PayoutsService } from './payouts.service';
import { ReceiptsController } from './receipts.controller';
import { ReceiptsService } from './receipts.service';
import { ReceiptWorkerService } from './receipt-worker.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Payout, PayoutEvent, PayoutDispute, PayoutReceipt]),
    GroupsModule,
    AuditModule,
  ],
  controllers: [PayoutsController, ReceiptsController],
  providers: [PayoutsService, ReceiptsService, ReceiptWorkerService, ClockService],
  exports: [PayoutsService, ReceiptsService, ClockService],
})
export class PayoutsModule {}

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GroupsModule } from '../groups/groups.module';
import { RoundsModule } from '../rounds/rounds.module';
import { AdminBillingController } from './admin-billing.controller';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { BillingPlan } from './entities/billing-plan.entity';
import { GroupPurchasePayment } from './entities/group-purchase-payment.entity';
import { GroupPurchase } from './entities/group-purchase.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      BillingPlan,
      GroupPurchase,
      GroupPurchasePayment,
    ]),
    GroupsModule,
    RoundsModule,
  ],
  controllers: [BillingController, AdminBillingController],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}

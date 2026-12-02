import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GroupsModule } from '../groups/groups.module';
import { RoundsModule } from '../rounds/rounds.module';
import { FreeEntitlementEvent } from './entities/free-entitlement-event.entity';
import { FreeEntitlement } from './entities/free-entitlement.entity';
import { EntitlementsController } from './entitlements.controller';
import { EntitlementsService } from './entitlements.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([FreeEntitlement, FreeEntitlementEvent]),
    GroupsModule,
    RoundsModule,
  ],
  controllers: [EntitlementsController],
  providers: [EntitlementsService],
  exports: [EntitlementsService],
})
export class EntitlementsModule {}

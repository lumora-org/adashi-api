import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { GroupsModule } from '../groups/groups.module';
import { ContributionsController } from './contributions.controller';
import { ContributionsService } from './contributions.service';
import { CyclesController } from './cycles.controller';
import { CyclesService } from './cycles.service';
import { ContributionCycle } from './entities/contribution-cycle.entity';
import { ContributionEvent } from './entities/contribution-event.entity';
import { ContributionEvidence } from './entities/contribution-evidence.entity';
import { Contribution } from './entities/contribution.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Contribution,
      ContributionEvent,
      ContributionEvidence,
      ContributionCycle,
    ]),
    GroupsModule,
    AuditModule,
  ],
  controllers: [ContributionsController, CyclesController],
  providers: [ContributionsService, CyclesService],
  exports: [ContributionsService, CyclesService],
})
export class ContributionsModule {}

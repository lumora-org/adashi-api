import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GroupsModule } from '../groups/groups.module';
import { GroupRound } from '../groups/entities/group-round.entity';
import { RoundActivationService } from './round-activation.service';
import { RoundsController } from './rounds.controller';

@Module({
  imports: [TypeOrmModule.forFeature([GroupRound]), GroupsModule],
  controllers: [RoundsController],
  providers: [RoundActivationService],
  exports: [RoundActivationService],
})
export class RoundsModule {}

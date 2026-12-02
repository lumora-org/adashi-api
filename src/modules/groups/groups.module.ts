import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Group } from './entities/group.entity';
import { GroupRound } from './entities/group-round.entity';
import { Invitation } from './entities/invitation.entity';
import { Membership } from './entities/membership.entity';
import { GroupsController } from './groups.controller';
import { GroupsService } from './groups.service';
import { InvitationsController } from './invitations.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Group, Membership, Invitation, GroupRound]),
  ],
  controllers: [GroupsController, InvitationsController],
  providers: [GroupsService],
  exports: [GroupsService],
})
export class GroupsModule {}

import { Module } from '@nestjs/common';
import { GroupsModule } from '../groups/groups.module';
import { InvitePagesController, InvitesController } from './invites.controller';
import { InvitesService } from './invites.service';

@Module({
  imports: [GroupsModule],
  controllers: [InvitesController, InvitePagesController],
  providers: [InvitesService],
})
export class InvitesModule {}

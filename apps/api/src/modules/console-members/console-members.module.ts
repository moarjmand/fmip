import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { ConsoleActingModule } from '../console-acting/console-acting.module';
import { ModerationModule } from '../moderation/moderation.module';
import { IdentityModule } from '../identity/identity.module';
import { ConsoleMemberActionsController } from './console-member-actions.controller';
import { ConsoleMembersController } from './console-members.controller';
import { ConsoleMembersService } from './console-members.service';
import { ConsoleMemberActions } from './internal/member-actions';
import { ConsoleMembersStore } from './internal/members-store';

/**
 * The agents console's page of the site's members (T-2288, D-575), apart from
 * the console's own module for the reason `console-model` is: the console's
 * command-line tool imports that one and needs none of this. Owns no table:
 * its counts read across the boundaries' tables as an operator's may (D-046),
 * and what the moderators and the administrators recorded comes from their
 * modules' public services.
 */
@Module({
  imports: [
    AgentsConsoleModule,
    ConsoleActingModule,
    AdminModule,
    IdentityModule,
    ModerationModule,
  ],
  controllers: [ConsoleMembersController, ConsoleMemberActionsController],
  providers: [ConsoleMembersStore, ConsoleMembersService, ConsoleMemberActions],
})
export class ConsoleMembersModule {}

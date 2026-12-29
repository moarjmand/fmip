import { Module } from '@nestjs/common';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { ConsoleActingModule } from '../console-acting/console-acting.module';
import { CrewModule } from '../crew/crew.module';
import { ConsoleCrewController } from './console-crew.controller';
import { ConsoleCrewService } from './console-crew.service';

/** The agents console's page of the robot crew (T-2464, D-658 point 10). Owns no table: they are `modules/crew`'s own. */
@Module({
  imports: [AgentsConsoleModule, ConsoleActingModule, CrewModule],
  controllers: [ConsoleCrewController],
  providers: [ConsoleCrewService],
})
export class ConsoleCrewModule {}

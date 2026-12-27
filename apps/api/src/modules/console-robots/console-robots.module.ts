import { Module } from '@nestjs/common';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { ConsoleActingModule } from '../console-acting/console-acting.module';
import { RobotsModule } from '../robots/robots.module';
import { ConsoleRobotsController } from './console-robots.controller';
import { ConsoleRobotsService } from './console-robots.service';

/** The agents console's page of the site's robots (T-2363, D-615). Owns no table: the robots are `modules/robots`' own. */
@Module({
  imports: [AgentsConsoleModule, ConsoleActingModule, RobotsModule],
  controllers: [ConsoleRobotsController],
  providers: [ConsoleRobotsService],
})
export class ConsoleRobotsModule {}

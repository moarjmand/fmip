import { Module } from '@nestjs/common';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { ConsoleActing } from './console-acting.service';

/**
 * How the console changes the site (T-2301, D-591): `ConsoleActing`, and the
 * answers its pages share (`console-replies.ts`). Owns no table and knows no
 * setting. Apart from the console's own module, whose command-line tool
 * imports that one and changes nothing on the site.
 */
@Module({
  imports: [AgentsConsoleModule],
  providers: [ConsoleActing],
  exports: [ConsoleActing],
})
export class ConsoleActingModule {}

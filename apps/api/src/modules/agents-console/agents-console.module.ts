import { Module } from '@nestjs/common';
import { PicturesModule } from '../../pictures/pictures.module';
import { sessionSecretFromEnv } from '../identity/identity.service';
import {
  AgentsConsoleController,
  CONSOLE_OPTIONS,
  type ConsoleOptions,
} from './agents-console.controller';
import { ConsoleCalendarController } from './console-calendar.controller';
import { ConsoleCanvasController } from './console-canvas.controller';
import { ConsoleChecklistController } from './console-checklist.controller';
import { ConsoleCalendarService } from './console-calendar.service';
import { ConsoleAudit } from './console-audit.service';
import { ConsolePeople } from './console-people.service';
import { ConsoleRequestEvents } from './console-request-events.service';
import { ConsoleRequests } from './console-requests.service';
import { ConsoleSessions } from './console-sessions.service';
import { PostgresCalendarStore } from './internal/calendar-store';
import { PostgresCanvasStore } from './internal/canvas-store';
import { PostgresChecklistStore } from './internal/checklist-store';
import { PostgresConsoleStore } from './internal/console-store';
import { PostgresDeskStore } from './internal/desk-store';
import { PostgresRequestStore } from './internal/request-store';
import {
  REQUEST_IMAGE_FILES,
  RequestImageFiles,
  consoleMediaDir,
} from './internal/request-image-files';

/**
 * The agents console (T-1696, T-1697, D-340): owns the `console_*` tables.
 * Imports nothing of another module's but identity's password and token
 * helpers, through its public file; nothing else reads these tables.
 */
@Module({
  imports: [PicturesModule],
  controllers: [
    AgentsConsoleController,
    ConsoleCalendarController,
    ConsoleChecklistController,
    ConsoleCanvasController,
  ],
  providers: [
    PostgresConsoleStore,
    PostgresRequestStore,
    // T-2229 (D-542): the two decision desks and the moves between them.
    PostgresDeskStore,
    // T-1788 (D-391): the calendar and its reminders' devices.
    PostgresCalendarStore,
    ConsoleCalendarService,
    // T-1840 (D-428): the pre-launch checklist.
    PostgresChecklistStore,
    // T-1856 (D-441): the business model canvas.
    PostgresCanvasStore,
    // T-1729: the session check, for the model page another module serves.
    ConsoleSessions,
    // T-2289 (D-575): the site account and the password behind an action on a member.
    ConsolePeople,
    // T-1832 (D-425): a new request, told to console-reminders' sender.
    ConsoleRequestEvents,
    // T-2376 (D-620): a request made from another page of the console.
    ConsoleRequests,
    // T-1838 (D-427): the audit writer, for the social posts' console actions.
    ConsoleAudit,
    // T-1731 (D-357): the requests' pictures, private on the media volume.
    {
      provide: REQUEST_IMAGE_FILES,
      useFactory: (): RequestImageFiles => new RequestImageFiles(consoleMediaDir()),
    },
    {
      provide: CONSOLE_OPTIONS,
      useFactory: (): ConsoleOptions => ({
        secret: sessionSecretFromEnv(),
        cookieSecure: process.env.NODE_ENV === 'production',
      }),
    },
  ],
  exports: [
    PostgresConsoleStore,
    PostgresRequestStore,
    PostgresCalendarStore,
    ConsoleCalendarService,
    ConsolePeople,
    ConsoleSessions,
    ConsoleRequestEvents,
    ConsoleRequests,
    ConsoleAudit,
    REQUEST_IMAGE_FILES,
  ],
})
export class AgentsConsoleModule {}

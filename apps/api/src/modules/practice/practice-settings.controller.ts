import { Body, Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { ConsoleMe, PracticeResponse } from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { checkReason } from '../console-acting/console-reasons';
import { refuseOverRate } from '../rate-limits/rate-limits.service';
import { absent, checked, conflict, signedOut } from './internal/practice-answers';
import { UUID, checkFreeze } from './internal/practice-rules';
import { PracticeSettings, type SettingOutcome } from './internal/settings';

type Places = Pick<PracticeResponse, 'places' | 'ended' | 'next_level'>;

/**
 * Freezing a setting for matches to come, and stopping one (T-2508, D-662):
 * for either of the console's people, and for nobody and nothing else. Both
 * answer with the five places as they are now.
 */
@Controller('console')
export class PracticeSettingsController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly settings: PracticeSettings,
  ) {}

  @Post('practice/settings')
  @HttpCode(201)
  async freeze(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Places> {
    const by = await this.person(request);
    return this.told(await this.settings.freeze(checked(checkFreeze(body)), by), reply, 'run');
  }

  @Post('practice/settings/:id/stop')
  @HttpCode(200)
  async stop(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Places> {
    const by = await this.person(request);
    const reason = checked(checkReason(body));
    if (!UUID.test(id)) throw absent('setting');
    return this.told(await this.settings.stop(id, reason, by), reply, 'setting');
  }

  private told(
    outcome: SettingOutcome,
    reply: FastifyReply,
    what: 'run' | 'setting',
  ): Promise<Places> {
    switch (outcome.kind) {
      case 'done':
        return this.settings.shown(new Date());
      case 'closed':
        throw signedOut();
      case 'absent':
        throw absent(what);
      case 'refused':
        throw conflict(outcome.reason);
      case 'limited':
        return refuseOverRate(
          reply,
          { ok: false, retryAfterSeconds: outcome.retryAfterSeconds },
          'That is the most settings an hour may be frozen.',
        );
    }
  }

  private async person(request: FastifyRequest): Promise<ConsoleMe> {
    const person = await this.sessions.person(request);
    if (person === null) throw signedOut();
    return person;
  }
}

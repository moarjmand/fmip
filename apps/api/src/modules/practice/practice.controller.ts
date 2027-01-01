import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type {
  ConsoleMe,
  PracticeResponse,
  PracticeRun,
  PracticeRunsResponse,
} from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { refuseOverRate } from '../rate-limits/rate-limits.service';
import { absent, checked, conflict, signedOut } from './internal/practice-answers';
import { UUID, checkBefore, checkRun } from './internal/practice-rules';
import { PracticeStore, REFUSED } from './internal/practice-store';
import { PracticeSettings } from './internal/settings';

/**
 * The agents console's practice page of the forecast model (T-2502, D-662),
 * for either of its people and nobody else. A run is one press by a person:
 * no agent, no command and no page of the site asks for one.
 */
@Controller('console')
export class PracticeController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly store: PracticeStore,
    private readonly settings: PracticeSettings,
  ) {}

  @Get('practice')
  async page(@Req() request: FastifyRequest): Promise<PracticeResponse> {
    await this.person(request);
    const now = new Date();
    const [page, settings] = await Promise.all([this.store.page(now), this.settings.shown(now)]);
    return { ...page, ...settings };
  }

  @Get('practice/runs')
  async runs(
    @Query('before') before: unknown,
    @Req() request: FastifyRequest,
  ): Promise<PracticeRunsResponse> {
    await this.person(request);
    return this.store.runs(checked(checkBefore(before)));
  }

  @Get('practice/runs/:id')
  async run(@Param('id') id: string, @Req() request: FastifyRequest): Promise<PracticeRun> {
    await this.person(request);
    const run = UUID.test(id) ? await this.store.run(id) : null;
    if (run === null) throw absent('run');
    return run;
  }

  /** 201 for a run that was counted now, 200 for a question asked before. */
  @Post('practice/runs')
  @HttpCode(201)
  async ask(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PracticeRun> {
    const by = await this.person(request);
    const edition = await this.store.edition();
    if (edition === null) throw conflict(REFUSED.noEdition);
    const outcome = await this.store.ask(edition, checked(checkRun(body, edition)), by);
    switch (outcome.kind) {
      case 'closed':
        throw signedOut();
      case 'refused':
        throw conflict(outcome.reason);
      case 'limited':
        return refuseOverRate(
          reply,
          { ok: false, retryAfterSeconds: outcome.retryAfterSeconds },
          'That is the most runs an hour allows.',
        );
      case 'known':
        reply.status(200);
        return outcome.run;
      case 'made':
        return outcome.run;
    }
  }

  /** Asked for before anything sent is judged, so a stranger learns nothing from a refusal. */
  private async person(request: FastifyRequest): Promise<ConsoleMe> {
    const person = await this.sessions.person(request);
    if (person === null) throw signedOut();
    return person;
  }
}

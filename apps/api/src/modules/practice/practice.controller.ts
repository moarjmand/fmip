import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  ApiError,
  ConsoleMe,
  PracticeResponse,
  PracticeRun,
  PracticeRunsResponse,
} from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import type { Checked } from '../console-acting/console-reasons';
import { refuseOverRate } from '../rate-limits/rate-limits.service';
import { checkBefore, checkRun } from './internal/practice-rules';
import { PracticeStore, REFUSED } from './internal/practice-store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function checked<T>(answer: Checked<T>): T {
  if (!answer.ok)
    throw new BadRequestException({
      error: 'validation',
      message: Object.values(answer.fields)[0] ?? 'The request is not valid.',
      fields: answer.fields,
    } satisfies ApiError);
  return answer.value;
}

const signedOut = (): UnauthorizedException =>
  new UnauthorizedException({
    error: 'unauthenticated',
    message: 'Sign in to the console.',
  } satisfies ApiError);

const conflict = (message: string): ConflictException =>
  new ConflictException({ error: 'conflict', message } satisfies ApiError);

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
  ) {}

  @Get('practice')
  async page(@Req() request: FastifyRequest): Promise<PracticeResponse> {
    await this.person(request);
    return this.store.page(new Date());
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
    if (run === null)
      throw new NotFoundException({
        error: 'not_found',
        message: 'No such run here.',
      } satisfies ApiError);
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

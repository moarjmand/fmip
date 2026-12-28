import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiError, SocialReadingsDeleted } from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { refuseOverRate } from '../rate-limits/rate-limits.service';
import { SocialLedger } from '../social-publishing/social-ledger.service';
import {
  type Checked,
  checkConclusion,
  checkExperiment,
  checkFollowers,
  checkMark,
  checkReadingChange,
  checkReadingReason,
  isId,
} from './internal/learning-rules';
import { type LearningOutcome, type Person, SocialLearningStore } from './internal/learning-store';
import { SocialReadingStore } from './internal/reading-store';

/**
 * What the agents console's two people write down about the social posts
 * (T-2333, D-602): a mark on a post, an experiment and its end, a network's
 * followers, and whether the counts are read at all. A session is asked for
 * before anything typed is judged; every write is audited in its own
 * transaction, and none changes what is posted.
 */
@Controller('console/social/insights')
export class SocialLearningController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly ledger: SocialLedger,
    private readonly learning: SocialLearningStore,
    private readonly readings: SocialReadingStore,
  ) {}

  @Put('posts/:id/mark')
  @HttpCode(204)
  async mark(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const by = await this.person(request);
    const mark = valid(checkMark(body));
    // Published is where a post ends, so what is read here stays true.
    if (!isId(id) || !(await this.ledger.isPublished(id))) throw missing('No such published post.');
    settle(reply, await this.learning.mark(by, id, mark), 'No such published post.');
  }

  @Delete('posts/:id/mark')
  @HttpCode(204)
  async unmark(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const by = await this.person(request);
    if (!isId(id)) throw missing(NO_MARK);
    settle(reply, await this.learning.unmark(by, id), NO_MARK);
  }

  @Post('experiments')
  @HttpCode(204)
  async startExperiment(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const by = await this.person(request);
    const start = valid(checkExperiment(body, new Date()));
    settle(reply, await this.learning.startExperiment(by, start), NO_EXPERIMENT);
  }

  @Post('experiments/:id/end')
  @HttpCode(204)
  async endExperiment(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const by = await this.person(request);
    const conclusion = valid(checkConclusion(body));
    if (!isId(id)) throw missing(NO_EXPERIMENT);
    settle(reply, await this.learning.endExperiment(by, id, conclusion), NO_EXPERIMENT);
  }

  @Put('followers')
  @HttpCode(204)
  async followers(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const by = await this.person(request);
    const count = valid(checkFollowers(body, new Date()));
    settle(reply, await this.learning.countFollowers(by, count), 'No such day.');
  }

  /** Outside the hour's ceiling, like the deletion below: turning reading off is never refused. */
  @Post('reading')
  @HttpCode(204)
  async reading(@Body() body: unknown, @Req() request: FastifyRequest): Promise<void> {
    const by = await this.person(request);
    const { on, reason } = valid(checkReadingChange(body));
    if (!(await this.readings.turn(by, on, reason))) {
      throw conflict(on ? 'Reading is on already.' : 'Reading is off already.');
    }
  }

  @Post('delete')
  @HttpCode(200)
  async deleteReadings(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
  ): Promise<SocialReadingsDeleted> {
    const by = await this.person(request);
    return { readings: await this.readings.deleteAll(by, valid(checkReadingReason(body))) };
  }

  private async person(request: FastifyRequest): Promise<Person> {
    const me = await this.sessions.person(request);
    if (me === null) {
      throw new UnauthorizedException({
        error: 'unauthenticated',
        message: 'Sign in to the console.',
      } satisfies ApiError);
    }
    return { id: me.id, name: me.display_name };
  }
}

const NO_MARK = 'You have no mark on this post.';
const NO_EXPERIMENT = 'No such experiment.';

const missing = (message: string) =>
  new NotFoundException({ error: 'not_found', message } satisfies ApiError);
const conflict = (message: string) =>
  new ConflictException({ error: 'conflict', message } satisfies ApiError);

function valid<T>(checked: Checked<T>): T {
  if (checked.ok) return checked.value;
  throw new BadRequestException({
    error: 'validation',
    message: 'The request is not valid.',
    fields: checked.fields,
  } satisfies ApiError);
}

function settle(reply: FastifyReply, outcome: LearningOutcome, unknown: string): void {
  switch (outcome.kind) {
    case 'done':
      return;
    case 'missing':
      throw missing(unknown);
    case 'conflict':
      throw conflict(outcome.message);
    case 'limited':
      return refuseOverRate(
        reply,
        { ok: false, retryAfterSeconds: outcome.retryAfterSeconds },
        'That is the most of these an hour allows.',
      );
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type {
  ApiError,
  ConsoleRobotOutcome,
  ConsoleRobotResponse,
  ConsoleRobotsChangedResponse,
  ConsoleRobotsResponse,
} from '@fmip/contracts';
import { CONSOLE_ROBOT_OUTCOMES, CONSOLE_ROBOTS_ALL } from '@fmip/contracts/console';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { type Checked, checkReason, checkTakeBack } from '../console-acting/console-reasons';
import { answerAct, consolePerson, invalid } from '../console-acting/console-replies';
import type { Which } from '../robots/robots-desk.service';
import { ConsoleRobotsService, type RobotsOutcome } from './console-robots.service';

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX = 40;
/** Further back than any page has: a year of forty matches a day. */
const PAGE_MAX = 500;

/**
 * The site's robots on the agents console (T-2363, D-610 point 10): a console
 * session first, so a stranger learns nothing; then what was typed; then an
 * active site administrator behind the console account, read inside the
 * change's own transaction. `all` stands for every robot.
 */
@Controller('console/robots')
export class ConsoleRobotsController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly robots: ConsoleRobotsService,
  ) {}

  @Get()
  async page(@Req() request: FastifyRequest): Promise<ConsoleRobotsResponse> {
    return this.robots.page(await consolePerson(this.sessions, request));
  }

  @Get(':name')
  async robot(
    @Param('name') name: string,
    @Query('outcome') outcome: unknown,
    @Query('page') page: unknown,
    @Req() request: FastifyRequest,
  ): Promise<ConsoleRobotResponse> {
    const by = await consolePerson(this.sessions, request);
    const found = await this.robots.robot(by, nameOf(name), outcomeOf(outcome), pageOf(page));
    if (found === null) throw noRobot();
    return found;
  }

  @Post(':which/stop')
  @HttpCode(200)
  async stop(
    @Param('which') which: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleRobotsChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const reason = checked(checkReason(body));
    return answer(reply, await this.robots.stop(by, whichOf(which), reason));
  }

  @Post(':which/start')
  @HttpCode(200)
  async start(
    @Param('which') which: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleRobotsChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const { reason, seen } = checked(checkTakeBack(body));
    return answer(reply, await this.robots.start(by, whichOf(which), reason, seen));
  }

  @Post(':which/hide')
  @HttpCode(200)
  async hide(
    @Param('which') which: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleRobotsChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const reason = checked(checkReason(body));
    return answer(reply, await this.robots.hide(by, whichOf(which), reason));
  }
}

const noRobot = (): NotFoundException =>
  new NotFoundException({ error: 'not_found', message: 'No such robot.' } satisfies ApiError);

function nameOf(given: string): string {
  if (given.length > NAME_MAX || !NAME.test(given)) throw noRobot();
  return given;
}
const whichOf = (given: string): Which => (given === CONSOLE_ROBOTS_ALL ? null : nameOf(given));

function outcomeOf(given: unknown): ConsoleRobotOutcome | null {
  if (given === undefined) return null;
  const known = CONSOLE_ROBOT_OUTCOMES.find((one) => one === given);
  if (known === undefined) throw invalid({ outcome: 'One of picked, passed and missed.' });
  return known;
}

function pageOf(given: unknown): number {
  if (given === undefined) return 1;
  const page = typeof given === 'string' && /^\d{1,3}$/.test(given) ? Number(given) : 0;
  if (page < 1 || page > PAGE_MAX) throw invalid({ page: `A page, 1 to ${PAGE_MAX}.` });
  return page;
}

function checked<T>(given: Checked<T>): T {
  if (!given.ok) throw invalid(given.fields);
  return given.value;
}

function answer(reply: FastifyReply, outcome: RobotsOutcome): ConsoleRobotsChangedResponse {
  if (outcome.kind === 'missing') throw noRobot();
  return answerAct(reply, outcome, {});
}

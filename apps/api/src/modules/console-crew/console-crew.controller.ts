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
  ConsoleCrewActsResponse,
  ConsoleCrewChangedResponse,
  ConsoleCrewContactChangedResponse,
  ConsoleCrewContactsResponse,
  ConsoleCrewMemberResponse,
  ConsoleCrewRemovalPreview,
  ConsoleCrewRemovalPreviewRequest,
  ConsoleCrewRemovalStartedResponse,
  ConsoleCrewResponse,
} from '@fmip/contracts';
import {
  CONSOLE_CREW_ALL,
  CONSOLE_CREW_OUTCOMES,
  CONSOLE_CREW_PAGES,
  CONSOLE_CREW_REMOVAL_SCOPES,
} from '@fmip/contracts/console';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import {
  type Checked,
  checkReason,
  checkTakeBack,
  fieldsOf,
  reasonOf,
} from '../console-acting/console-reasons';
import { answerAct, consolePerson, invalid } from '../console-acting/console-replies';
import type { WhichCrew } from '../crew/crew-desk.service';
import { ConsoleCrewService, type CrewOutcome } from './console-crew.service';

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX = 40;
/** An act of the plan, or a member's name: compared, never put into words. */
const ACT = /^[a-z]+(?:_[a-z]+)*$/;
/** As a person's is made (`identity`); no other is anybody's. */
const USERNAME = /^[a-z0-9_]{3,20}$/i;
/** Far more than there are. */
const NAMES_MAX = 100;

/**
 * The robot crew on the agents console (T-2464, D-658 point 10): a console
 * session first, so a stranger learns nothing; then what was typed; then an
 * active site administrator behind the console account, read inside the
 * change's own transaction. `all` stands for every one of them.
 */
@Controller('console/crew')
export class ConsoleCrewController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly crew: ConsoleCrewService,
  ) {}

  @Get()
  async page(@Req() request: FastifyRequest): Promise<ConsoleCrewResponse> {
    return this.crew.page(await consolePerson(this.sessions, request));
  }

  @Get('acts')
  async acts(
    @Query() query: Record<string, unknown>,
    @Req() request: FastifyRequest,
  ): Promise<ConsoleCrewActsResponse> {
    const by = await consolePerson(this.sessions, request);
    const { name, act, outcome, said, page } = query;
    return this.crew.acts(by, {
      name: name === undefined ? null : nameOf(name),
      act: act === undefined ? null : actOf(act),
      outcome: outcome === undefined ? null : oneOf('outcome', CONSOLE_CREW_OUTCOMES, outcome),
      said: said !== undefined && oneOf('said', ['true', 'false'], said) === 'true',
      page: pageOf(page),
    });
  }

  @Get('contacts')
  async contacts(@Req() request: FastifyRequest): Promise<ConsoleCrewContactsResponse> {
    return this.crew.contacts(await consolePerson(this.sessions, request));
  }

  @Get('members/:name')
  async member(
    @Param('name') name: string,
    @Req() request: FastifyRequest,
  ): Promise<ConsoleCrewMemberResponse> {
    const by = await consolePerson(this.sessions, request);
    const found = await this.crew.member(by, nameOf(name));
    if (found === null) throw nobody();
    return found;
  }

  @Post('members/:which/stop')
  @HttpCode(200)
  async stop(
    @Param('which') which: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleCrewChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const reason = checked(checkReason(body));
    return answer(reply, await this.crew.stop(by, whichOf(which), reason));
  }

  @Post('members/:which/start')
  @HttpCode(200)
  async start(
    @Param('which') which: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleCrewChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const asked = checked(checkTakeBack(body));
    return answer(reply, await this.crew.start(by, whichOf(which), asked));
  }

  @Post('contacts/:username/add')
  @HttpCode(200)
  add(
    @Param('username') username: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleCrewContactChangedResponse> {
    return this.contact(username, true, body, request, reply);
  }

  @Post('contacts/:username/remove')
  @HttpCode(200)
  remove(
    @Param('username') username: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleCrewContactChangedResponse> {
    return this.contact(username, false, body, request, reply);
  }

  @Post('removal/preview')
  @HttpCode(200)
  async removalPreview(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleCrewRemovalPreview> {
    const by = await consolePerson(this.sessions, request);
    const given = checked(fieldsOf(body, ['scope', 'names']));
    return answer(reply, await this.crew.removalPreview(by, whatOf(given)));
  }

  @Post('removal/start')
  @HttpCode(200)
  async removalStart(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleCrewRemovalStartedResponse> {
    const by = await consolePerson(this.sessions, request);
    const given = checked(fieldsOf(body, ['scope', 'names', 'total', 'reason']));
    const { total } = given;
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0)
      throw invalid({ total: 'The number of the preview, typed back.' });
    const reason = checked(reasonOf(given.reason));
    return answer(reply, await this.crew.removalStart(by, { ...whatOf(given), total, reason }));
  }

  @Post('removal/give-up')
  @HttpCode(200)
  async removalGiveUp(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleCrewRemovalStartedResponse> {
    const by = await consolePerson(this.sessions, request);
    return answer(reply, await this.crew.removalGiveUp(by, checked(checkReason(body))));
  }

  private async contact(
    username: string,
    listed: boolean,
    body: unknown,
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<ConsoleCrewContactChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const reason = checked(checkReason(body));
    if (!USERNAME.test(username)) throw nobody();
    return answer(reply, await this.crew.contact(by, username, listed, reason));
  }
}

const nobody = (): NotFoundException =>
  new NotFoundException({
    error: 'not_found',
    message: 'Nobody of that name.',
  } satisfies ApiError);

function nameOf(given: unknown): string {
  if (typeof given !== 'string' || given.length > NAME_MAX || !NAME.test(given)) throw nobody();
  return given;
}
const whichOf = (given: string): WhichCrew => (given === CONSOLE_CREW_ALL ? null : nameOf(given));

function actOf(given: unknown): string {
  if (typeof given !== 'string' || given.length > NAME_MAX || !ACT.test(given))
    throw invalid({ act: 'An act by its name.' });
  return given;
}

function oneOf<T extends string>(field: string, words: readonly T[], given: unknown): T {
  const known = words.find((one) => one === given);
  if (known === undefined) throw invalid({ [field]: `One of ${words.join(', ')}.` });
  return known;
}

function pageOf(given: unknown): number {
  if (given === undefined) return 1;
  const page = typeof given === 'string' && /^\d{1,3}$/.test(given) ? Number(given) : 0;
  if (page < 1 || page > CONSOLE_CREW_PAGES)
    throw invalid({ page: `A page, 1 to ${CONSOLE_CREW_PAGES}.` });
  return page;
}

/** What a removal is of; each name as the list writes it, none twice. */
function whatOf({ scope, names }: Record<string, unknown>): ConsoleCrewRemovalPreviewRequest {
  const what = oneOf('scope', CONSOLE_CREW_REMOVAL_SCOPES, scope);
  if (names === null) return { scope: what, names };
  if (!Array.isArray(names) || names.length === 0 || names.length > NAMES_MAX)
    throw invalid({ names: 'Some of them by name, or null for all.' });
  return { scope: what, names: [...new Set(names.map(nameOf))] };
}

function checked<T>(given: Checked<T>): T {
  if (!given.ok) throw invalid(given.fields);
  return given.value;
}

function answer<T>(reply: FastifyReply, outcome: CrewOutcome<T>): T {
  if (outcome.kind === 'missing') throw nobody();
  return answerAct(reply, outcome, {});
}

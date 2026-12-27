import {
  Body,
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  type ApiError,
  type ConsoleSiteChangedResponse,
  HOLDABLE_LOCALES,
  type HoldableLocale,
  INCIDENT_SWITCHES,
  type IncidentSwitchName,
} from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsolePeople } from '../agents-console/console-people.service';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import {
  answerAct,
  consolePerson,
  invalid,
  passwordAgain,
} from '../console-acting/console-replies';
import { ConsoleSiteActions, type SiteOutcome } from './internal/site-actions';
import {
  type Checked,
  checkFeature,
  checkOpenSignups,
  checkReason,
  checkTakeBack,
  isId,
} from './internal/site-rules';

const REFUSED = { owner_only: "A language is the console owner's to hold back." };

/**
 * What the agents console changes of the site's settings (T-2304, D-590). A
 * console session first, so a stranger learns nothing; then what was typed;
 * then an active site administrator behind the console account, read inside
 * the change's own transaction.
 */
@Controller('console/site')
export class ConsoleSiteActionsController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly people: ConsolePeople,
    private readonly actions: ConsoleSiteActions,
  ) {}

  @Post('switches/:name/pause')
  @HttpCode(200)
  async pause(
    @Param('name') name: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const reason = checked(checkReason(body));
    return answer(reply, await this.actions.pause(by, switchName(name), reason));
  }

  @Post('switches/:name/resume')
  @HttpCode(200)
  async resume(
    @Param('name') name: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const change = checked(checkTakeBack(body));
    return answer(reply, await this.actions.resume(by, switchName(name), change));
  }

  @Post('signups/close')
  @HttpCode(200)
  async closeSignups(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const reason = checked(checkReason(body));
    return answer(reply, await this.actions.closeSignups(by, reason));
  }

  /** The one change here that opens a door, so it asks for the console password (D-592). */
  @Post('signups/open')
  @HttpCode(200)
  async openSignups(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const { password, ...change } = checked(checkOpenSignups(body));
    await passwordAgain(this.people, reply, by, password, 'opening sign-ups');
    return answer(reply, await this.actions.openSignups(by, change));
  }

  @Post('stories/:id/hide')
  @HttpCode(200)
  async hide(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const reason = checked(checkReason(body));
    return answer(reply, await this.actions.hideStory(by, idOf(id, 'story'), reason));
  }

  @Post('stories/:id/show')
  @HttpCode(200)
  async show(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const change = checked(checkTakeBack(body));
    return answer(reply, await this.actions.showStory(by, idOf(id, 'story'), change));
  }

  @Post('matches/:id/feature')
  @HttpCode(200)
  async feature(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const change = checked(checkFeature(body));
    return answer(reply, await this.actions.feature(by, idOf(id, 'match'), change));
  }

  @Post('matches/:id/clear')
  @HttpCode(200)
  async clear(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const change = checked(checkTakeBack(body));
    return answer(reply, await this.actions.endFeature(by, idOf(id, 'match'), change));
  }

  @Post('languages/:locale/hold')
  @HttpCode(200)
  async hold(
    @Param('locale') locale: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const reason = checked(checkReason(body));
    return answer(reply, await this.actions.holdLanguage(by, language(locale), reason));
  }

  @Post('languages/:locale/release')
  @HttpCode(200)
  async release(
    @Param('locale') locale: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteChangedResponse> {
    const by = await consolePerson(this.sessions, request);
    const change = checked(checkTakeBack(body));
    return answer(reply, await this.actions.releaseLanguage(by, language(locale), change));
  }
}

const missing = (message: string): NotFoundException =>
  new NotFoundException({ error: 'not_found', message } satisfies ApiError);

function checked<T>(given: Checked<T>): T {
  if (!given.ok) throw invalid(given.fields);
  return given.value;
}

function idOf(id: string, what: string): string {
  if (!isId(id)) throw missing(`No such ${what}.`);
  return id.toLowerCase();
}

function switchName(name: string): IncidentSwitchName {
  const known = INCIDENT_SWITCHES.find((one) => one === name);
  if (known === undefined) throw missing('No such switch.');
  return known;
}

function language(locale: string): HoldableLocale {
  const known = HOLDABLE_LOCALES.find((one) => one === locale);
  if (known === undefined) throw missing('No such language to hold back.');
  return known;
}

function answer(reply: FastifyReply, outcome: SiteOutcome): ConsoleSiteChangedResponse {
  if (outcome.kind === 'missing') throw missing(outcome.message);
  return answerAct(reply, outcome, REFUSED);
}

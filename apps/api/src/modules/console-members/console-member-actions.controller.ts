import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  ApiError,
  ConsoleMemberActing,
  ConsoleMemberAddressResponse,
  ConsoleMemberSessionsResponse,
  ConsoleMemberStatusResponse,
  ConsoleMemberVerificationResponse,
} from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsolePeople } from '../agents-console/console-people.service';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { refuseOverRate } from '../rate-limits/rate-limits.service';
import { type ActionOutcome, ConsoleMemberActions } from './internal/member-actions';
import { checkReason, checkStatusChange, isMemberId } from './internal/members-rules';
import { SIGNED_OUT, consolePerson, invalid, noSuchMember } from './internal/replies';

/** Why a person may not act on a member (403), in the words the page's own notice is made from. */
const REFUSED: Record<Exclude<ConsoleMemberActing, 'ready'>, string> = {
  not_linked: 'No site account is behind this console account.',
  link_closed: 'The site account behind this console account is not an active administrator.',
  own_account: 'Nobody acts on their own account from here.',
  owner_only: "An account that holds a role is for the console's owner.",
  deleted: 'The account was deleted.',
};

/** Wrong passwords here lock the name for 15 minutes, like a sign-in's (T-2286). */
const LOCKED_SECONDS = 15 * 60;

/**
 * What the agents console does to a site member (T-2289, D-575). A console
 * session, a reason, and a site administrator's account behind the console's;
 * a change of status asks for the console password again as well.
 */
@Controller('console/members/:id')
export class ConsoleMemberActionsController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly people: ConsolePeople,
    private readonly actions: ConsoleMemberActions,
  ) {}

  @Post('status')
  @HttpCode(200)
  async status(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleMemberStatusResponse> {
    const by = await consolePerson(this.sessions, request);
    const checked = checkStatusChange(body);
    if (!checked.ok) throw invalid(checked.fields);
    if (!isMemberId(id)) throw noSuchMember();
    const { status, reason, password } = checked.value;
    switch (await this.people.confirmPassword(by, password)) {
      case 'wrong':
        throw invalid({ password: 'That is not your console password.' });
      case 'signed_out':
        throw new UnauthorizedException(SIGNED_OUT);
      case 'locked':
        return refuseOverRate(
          reply,
          { ok: false, retryAfterSeconds: LOCKED_SECONDS },
          'Too many wrong passwords.',
        );
      case 'right':
        return answer(reply, await this.actions.setStatus(by, id.toLowerCase(), status, reason));
    }
  }

  @Post('sessions/end')
  @HttpCode(200)
  async endSessions(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleMemberSessionsResponse> {
    const by = await consolePerson(this.sessions, request);
    return answer(reply, await this.actions.endSessions(by, member(id), reasonOf(body)));
  }

  @Post('verification')
  @HttpCode(200)
  async verification(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleMemberVerificationResponse> {
    const by = await consolePerson(this.sessions, request);
    return answer(reply, await this.actions.resendVerification(by, member(id), reasonOf(body)));
  }

  @Post('address')
  @HttpCode(200)
  async address(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleMemberAddressResponse> {
    const by = await consolePerson(this.sessions, request);
    void reply.header('cache-control', 'no-store');
    return answer(reply, await this.actions.address(by, member(id), reasonOf(body)));
  }
}

function member(id: string): string {
  if (!isMemberId(id)) throw noSuchMember();
  return id.toLowerCase();
}

function reasonOf(body: unknown): string {
  const checked = checkReason(body);
  if (!checked.ok) throw invalid(checked.fields);
  return checked.value;
}

function answer<T>(reply: FastifyReply, outcome: ActionOutcome<T>): T {
  switch (outcome.kind) {
    case 'done':
      return outcome.value;
    case 'missing':
      throw noSuchMember();
    case 'refused':
      throw new ForbiddenException({
        error: 'forbidden',
        message: REFUSED[outcome.acting],
      } satisfies ApiError);
    case 'conflict':
      throw new ConflictException({
        error: 'conflict',
        message: outcome.message,
      } satisfies ApiError);
    case 'limited':
      return refuseOverRate(
        reply,
        { ok: false, retryAfterSeconds: outcome.retryAfterSeconds },
        'That is the most of these an hour allows.',
      );
  }
}

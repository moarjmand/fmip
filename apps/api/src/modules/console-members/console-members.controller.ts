import {
  BadRequestException,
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
  UnauthorizedException,
} from '@nestjs/common';
import type {
  ApiError,
  ConsoleMe,
  ConsoleMemberLookupResponse,
  ConsoleMemberResponse,
  ConsoleMembersResponse,
} from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { refuseOverRate } from '../rate-limits/rate-limits.service';
import { ConsoleMembersService } from './console-members.service';
import { checkLookup, checkMembersQuery } from './internal/members-rules';
import { ConsoleMembersStore } from './internal/members-store';

const SIGNED_OUT: ApiError = { error: 'unauthenticated', message: 'Sign in to the console.' };

function invalid(fields: Record<string, string>): BadRequestException {
  return new BadRequestException({
    error: 'validation',
    message: 'The request is not valid.',
    fields,
  } satisfies ApiError);
}

/**
 * The agents console's page of the site's members (T-2288, D-575): a console
 * session required, for either of its people. The session is asked for before
 * anything typed is judged, so a stranger learns nothing from a refusal.
 */
@Controller('console/members')
export class ConsoleMembersController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly store: ConsoleMembersStore,
    private readonly members: ConsoleMembersService,
  ) {}

  @Get()
  async list(
    @Query() query: Record<string, unknown>,
    @Req() request: FastifyRequest,
  ): Promise<ConsoleMembersResponse> {
    await this.person(request);
    const checked = checkMembersQuery(query);
    if (!checked.ok) throw invalid(checked.fields);
    const [found, counts] = await Promise.all([
      this.store.list(checked.value),
      this.store.counts(),
    ]);
    return {
      generated_at: new Date().toISOString(),
      query: checked.value.query,
      filter: checked.value.filter,
      sort: checked.value.sort,
      ...found,
      counts,
    };
  }

  /** One member; the same 404 for an unknown id and for one that is no id. */
  @Get(':id')
  async member(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
  ): Promise<ConsoleMemberResponse> {
    await this.person(request);
    const member = await this.members.member(id);
    if (member === null)
      throw new NotFoundException({
        error: 'not_found',
        message: 'No such member.',
      } satisfies ApiError);
    return member;
  }

  /** The member behind a whole address: audited without the address, 429 past its ceiling. */
  @Post('lookup')
  @HttpCode(200)
  async lookup(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleMemberLookupResponse> {
    const actor = await this.person(request);
    const email = checkLookup(body);
    if (email === null) throw invalid({ email: 'One whole e-mail address.' });
    const outcome = await this.store.lookup(email, actor);
    if (outcome.kind === 'limited')
      return refuseOverRate(
        reply,
        { ok: false, retryAfterSeconds: outcome.retryAfterSeconds },
        'That is the most address lookups an hour allows.',
      );
    return { id: outcome.id };
  }

  private async person(request: FastifyRequest): Promise<ConsoleMe> {
    const person = await this.sessions.person(request);
    if (person === null) throw new UnauthorizedException(SIGNED_OUT);
    return person;
  }
}

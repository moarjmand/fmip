import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type {
  ConsoleMe,
  ConsoleMemberLookupResponse,
  ConsoleMemberResponse,
  ConsoleMembersResponse,
} from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { consolePerson, invalid } from '../console-acting/console-replies';
import { refuseOverRate } from '../rate-limits/rate-limits.service';
import { ConsoleMembersService } from './console-members.service';
import { checkLookup, checkMembersQuery } from './internal/members-rules';
import { ConsoleMembersStore } from './internal/members-store';
import { noSuchMember } from './internal/replies';

/**
 * The agents console's page of the site's members (T-2288, D-575): a console
 * session required, for either of its people. Reading only: what is done to a
 * member is in `console-member-actions.controller.ts`.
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
    const by = await this.person(request);
    const member = await this.members.member(id, by);
    if (member === null) throw noSuchMember();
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

  private person(request: FastifyRequest): Promise<ConsoleMe> {
    return consolePerson(this.sessions, request);
  }
}

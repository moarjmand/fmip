import { Controller, Get, Query, Req } from '@nestjs/common';
import type {
  ConsoleSiteMatchesResponse,
  ConsoleSiteResponse,
  ConsoleSiteStoriesResponse,
} from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { consolePerson, invalid } from '../console-acting/console-replies';
import { ConsoleSiteService } from './console-site.service';
import { checkStoryQuery, checkWords } from './internal/site-rules';

/**
 * The agents console's page of the site's settings (T-2303, D-590): a console
 * session required, for either of its people. Reading only: what is changed
 * is in `console-site-actions.controller.ts`.
 */
@Controller('console/site')
export class ConsoleSiteController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly site: ConsoleSiteService,
  ) {}

  @Get()
  async page(@Req() request: FastifyRequest): Promise<ConsoleSiteResponse> {
    return this.site.page(await consolePerson(this.sessions, request));
  }

  @Get('matches')
  async matches(
    @Query('q') q: unknown,
    @Req() request: FastifyRequest,
  ): Promise<ConsoleSiteMatchesResponse> {
    await consolePerson(this.sessions, request);
    const words = checkWords(q);
    if (!words.ok) throw invalid(words.fields);
    return { matches: await this.site.matches(words.value) };
  }

  @Get('stories')
  async stories(
    @Query('q') q: unknown,
    @Req() request: FastifyRequest,
  ): Promise<ConsoleSiteStoriesResponse> {
    await consolePerson(this.sessions, request);
    const wanted = checkStoryQuery(q, process.env.WEB_BASE_URL ?? 'http://localhost:3000');
    if (!wanted.ok) throw invalid(wanted.fields);
    return { stories: await this.site.stories(wanted.value) };
  }
}

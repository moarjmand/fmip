import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type {
  CompetitorComparisonsResponse,
  CompetitorMade,
  CompetitorNotesResponse,
  CompetitorPageResponse,
  CompetitorsResponse,
} from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { checked, consolePerson, nothingThere, settled } from './internal/answers';
import { CompetitorReads } from './internal/competitor-reads';
import {
  UUID,
  checkAsked,
  checkComparison,
  checkComparisonChanges,
  checkCompetitor,
  checkCompetitorChanges,
  checkPage,
  checkPageChanges,
  checkSeen,
} from './internal/competitor-rules';
import { CompetitorWrites, type Outcome } from './internal/competitor-writes';

/**
 * The agents console's page of the site's competitors (T-2372, D-620): who
 * they are, their pages and accounts, what was noted, and saved comparisons.
 * A console session required, for either of its people. The pictures' own
 * bytes are in `competitor-pictures.controller.ts`. No route here, and
 * nothing behind one, opens a competitor's address.
 */
@Controller('console')
export class CompetitorsController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly reads: CompetitorReads,
    private readonly writes: CompetitorWrites,
  ) {}

  @Get('competitors')
  async list(@Req() request: FastifyRequest): Promise<CompetitorsResponse> {
    await consolePerson(this.sessions, request);
    return this.reads.all(new Date());
  }

  @Post('competitors')
  async add(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    return this.made(await this.writes.addCompetitor(checked(checkCompetitor(body)), by), reply);
  }

  @Patch('competitors/:id')
  async change(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    const changes = checked(checkCompetitorChanges(body));
    return this.made(await this.writes.changeCompetitor(this.id(id), changes, by), reply);
  }

  @Post('competitors/:id/pages')
  async addPage(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    return this.made(await this.writes.addPage(this.id(id), checked(checkPage(body)), by), reply);
  }

  /** One page and all its pictures, those whose files are gone among them. */
  @Get('competitor-pages/:id')
  async page(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
  ): Promise<CompetitorPageResponse> {
    await consolePerson(this.sessions, request);
    const page = await this.reads.page(this.id(id), new Date());
    if (page === null) throw nothingThere();
    return page;
  }

  @Patch('competitor-pages/:id')
  async changePage(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    const changes = checked(checkPageChanges(body));
    return this.made(await this.writes.changePage(this.id(id), changes, by), reply);
  }

  /** Asks both people for a new picture of the page, or takes the ask back. */
  @Post('competitor-pages/:id/ask')
  @HttpCode(200)
  async ask(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    return this.made(await this.writes.ask(this.id(id), checked(checkAsked(body)), by), reply);
  }

  @Get('competitor-notes')
  async notes(@Req() request: FastifyRequest): Promise<CompetitorNotesResponse> {
    await consolePerson(this.sessions, request);
    const now = new Date();
    return { generated_at: now.toISOString(), notes: await this.reads.notes(now) };
  }

  /** An idea becomes a teammate request; the answer's id is the request's. */
  @Post('competitor-notes/:id/request')
  async requestFrom(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    const seen = checked(checkSeen(body));
    return this.made(await this.writes.requestFrom(this.id(id), seen, by), reply);
  }

  @Delete('competitor-notes/:id')
  @HttpCode(200)
  async removeNote(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    return this.made(await this.writes.removeNote(this.id(id), by), reply);
  }

  @Get('competitor-comparisons')
  async comparisons(@Req() request: FastifyRequest): Promise<CompetitorComparisonsResponse> {
    await consolePerson(this.sessions, request);
    const now = new Date();
    return { generated_at: now.toISOString(), comparisons: await this.reads.comparisons(now) };
  }

  @Post('competitor-comparisons')
  async compare(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    return this.made(await this.writes.compare(checked(checkComparison(body)), by), reply);
  }

  @Patch('competitor-comparisons/:id')
  async changeComparison(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    const changes = checked(checkComparisonChanges(body));
    return this.made(await this.writes.changeComparison(this.id(id), changes, by), reply);
  }

  @Delete('competitor-comparisons/:id')
  @HttpCode(200)
  async removeComparison(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    return this.made(await this.writes.removeComparison(this.id(id), by), reply);
  }

  private id(value: string): string {
    if (!UUID.test(value)) throw nothingThere();
    return value;
  }

  private made(outcome: Outcome<string>, reply: FastifyReply): CompetitorMade {
    return { id: settled(outcome, reply) };
  }
}

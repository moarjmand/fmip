import { Controller, Get, Header, Req, UnauthorizedException } from '@nestjs/common';
import type { ApiError, SocialInsightsView } from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { SocialInsightsService } from './social-insights.service';

/**
 * `GET /console/social/insights` (T-2332, D-601): how the social posts were
 * received, for the agents console alone, behind its own session as every
 * console route is. It reads our tables and never asks the provider.
 */
@Controller('console/social/insights')
export class SocialInsightsController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly insights: SocialInsightsService,
  ) {}

  @Get()
  @Header('cache-control', 'private, no-store')
  async view(@Req() request: FastifyRequest): Promise<SocialInsightsView> {
    const me = await this.sessions.person(request);
    if (me === null) {
      throw new UnauthorizedException({
        error: 'unauthenticated',
        message: 'Sign in to the console.',
      } satisfies ApiError);
    }
    return this.insights.view(me.id);
  }
}

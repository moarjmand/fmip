import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type AgainstRobotsResponse,
  type ApiError,
  type MatchRobotsResponse,
  ROBOT_PICKS_LAST_PAGE,
  type RobotResponse,
  type RobotsResponse,
} from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { RobotsDeskService } from './robots-desk.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNAUTHENTICATED: ApiError = {
  error: 'unauthenticated',
  message: 'Sign in to see yourself beside the robots.',
};
const NO_FIXTURE: ApiError = { error: 'not_found', message: 'No such fixture.' };
const NO_ROBOT: ApiError = { error: 'not_found', message: 'No such robot.' };
const NO_PAGE: ApiError = {
  error: 'validation',
  message: 'The request is not valid.',
  fields: { page: `A whole number from 1 to ${ROBOT_PICKS_LAST_PAGE}.` },
};

/** The robots for a visitor (T-2366, D-610): those that are shown, and no other. Public. */
@Controller()
export class RobotsController {
  constructor(
    private readonly desk: RobotsDeskService,
    private readonly identity: IdentityService,
  ) {}

  @Get('robots')
  async robots(): Promise<RobotsResponse> {
    return { generated_at: new Date().toISOString(), robots: await this.desk.shown() };
  }

  /** The reader beside each of them, on the matches both picked (T-2369). For the reader alone. */
  @Get('me/robots')
  async against(@Req() request: FastifyRequest): Promise<AgainstRobotsResponse> {
    const viewer = await this.viewer(request);
    if (viewer === null) throw new UnauthorizedException(UNAUTHENTICATED);
    return { generated_at: new Date().toISOString(), robots: await this.desk.against(viewer) };
  }

  /** One of them, with its picks as this reader may see them (T-2367). */
  @Get('robots/:name')
  async robot(
    @Param('name') name: string,
    @Query('page') given: unknown,
    @Req() request: FastifyRequest,
  ): Promise<RobotResponse> {
    const page = given === undefined ? 1 : Number(given);
    if (!Number.isInteger(page) || page < 1 || page > ROBOT_PICKS_LAST_PAGE)
      throw new BadRequestException(NO_PAGE);
    const viewer = await this.viewer(request);
    const found = await this.desk.shownRobot(name.toLowerCase(), viewer, page);
    if (found === null) throw new NotFoundException(NO_ROBOT);
    return { generated_at: new Date().toISOString(), ...found };
  }

  /** What they picked on one match (T-2368). In no other answer about the match. */
  @Get('fixtures/:fixtureId/robots')
  async onMatch(
    @Param('fixtureId') fixtureId: string,
    @Req() request: FastifyRequest,
  ): Promise<MatchRobotsResponse> {
    if (!UUID.test(fixtureId)) throw new NotFoundException(NO_FIXTURE);
    const viewer = await this.viewer(request);
    const found = await this.desk.onMatch(fixtureId.toLowerCase(), viewer);
    if (found === null) throw new NotFoundException(NO_FIXTURE);
    return { generated_at: new Date().toISOString(), ...found };
  }

  private async viewer(request: FastifyRequest): Promise<string | null> {
    const user = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    return user?.id ?? null;
  }
}

import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
} from '@nestjs/common';
import type { ApiError, RobotResponse, RobotsResponse } from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { RobotsDeskService } from './robots-desk.service';

/** A year of forty matches a day, twenty a page. */
const LAST_PAGE = 800;
const NO_ROBOT: ApiError = { error: 'not_found', message: 'No such robot.' };
const NO_PAGE: ApiError = {
  error: 'validation',
  message: 'The request is not valid.',
  fields: { page: `A whole number from 1 to ${LAST_PAGE}.` },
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

  /** One of them, with its picks as this reader may see them (T-2367). */
  @Get('robots/:name')
  async robot(
    @Param('name') name: string,
    @Query('page') given: unknown,
    @Req() request: FastifyRequest,
  ): Promise<RobotResponse> {
    const page = given === undefined ? 1 : Number(given);
    if (!Number.isInteger(page) || page < 1 || page > LAST_PAGE)
      throw new BadRequestException(NO_PAGE);
    const viewer = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    const found = await this.desk.shownRobot(name.toLowerCase(), viewer?.id ?? null, page);
    if (found === null) throw new NotFoundException(NO_ROBOT);
    return { generated_at: new Date().toISOString(), ...found };
  }
}

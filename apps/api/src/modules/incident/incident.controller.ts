import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type AdminIncidentResponse,
  type ApiError,
  INCIDENT_SWITCHES,
  type IncidentChangeRequest,
  type IncidentSwitchName,
  type IncidentSwitchesResponse,
  ROLE_REFUSALS,
} from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { IncidentSwitchesService } from './incident.service';
import { PostgresIncidentStore } from './internal/incident-store';

export const REASON_MAX = 500;
const UNAUTHENTICATED: ApiError = { error: 'unauthenticated', message: 'Sign in to continue.' };

function validation(message: string): BadRequestException {
  return new BadRequestException({ error: 'validation', message } satisfies ApiError);
}

/** The reason an incident change records, or the sentence refusing it. */
export function reasonProblem(reason: string): string | null {
  if (reason.trim() === '') return 'Say why. This is recorded with the change.';
  if (reason.trim().length > REASON_MAX) return `At most ${REASON_MAX} characters.`;
  return null;
}

export function isSwitchName(name: string): name is IncidentSwitchName {
  return (INCIDENT_SWITCHES as readonly string[]).includes(name);
}

/**
 * Incident switches without a deploy (T-2016, D-488).
 *
 * `GET /incident-switches` is public: whether the chat and the panels take
 * posts now, so a composer can say so before Submit. The console side is
 * administrators': `GET /admin/incident`, `POST /admin/incident/:switch/pause`
 * and `.../resume`, `POST /admin/incident/stories/:id/hide` and `.../show`,
 * each with a reason and an `audit_log` row (rule 10). The same changes are
 * on the server's CLI, `dist/cli/incident.js`.
 */
@Controller()
export class IncidentController {
  constructor(
    private readonly store: PostgresIncidentStore,
    private readonly switches: IncidentSwitchesService,
    private readonly identity: IdentityService,
  ) {}

  @Get('incident-switches')
  async state(): Promise<IncidentSwitchesResponse> {
    const [chat, panel] = await Promise.all([
      this.switches.paused('chat'),
      this.switches.paused('panel'),
    ]);
    return { generated_at: new Date().toISOString(), chat_paused: chat, panel_paused: panel };
  }

  @Get('admin/incident')
  async list(@Req() request: FastifyRequest): Promise<AdminIncidentResponse> {
    await this.administrator(request);
    const [switches, hidden] = await Promise.all([
      this.store.switches(),
      this.store.hiddenStories(),
    ]);
    return { switches, hidden_stories: hidden };
  }

  @Post('admin/incident/:switch/pause')
  @HttpCode(204)
  async pause(
    @Param('switch') name: string,
    @Body() body: IncidentChangeRequest,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.flip(name, true, body, request);
  }

  @Post('admin/incident/:switch/resume')
  @HttpCode(204)
  async resume(
    @Param('switch') name: string,
    @Body() body: IncidentChangeRequest,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.flip(name, false, body, request);
  }

  /** Who first, then why, then which: a stranger learns nothing about the names. */
  private async flip(
    name: string,
    paused: boolean,
    body: IncidentChangeRequest,
    request: FastifyRequest,
  ): Promise<void> {
    const actor = await this.administrator(request);
    const reason = IncidentController.reason(body);
    if (!isSwitchName(name)) {
      throw new NotFoundException({
        error: 'not_found',
        message: `No such switch; one of ${INCIDENT_SWITCHES.join(', ')}.`,
      } satisfies ApiError);
    }
    const outcome = await this.store.setSwitch(name, paused, actor.id, reason);
    this.switches.forget();
    if (outcome === 'unchanged') {
      throw validation(paused ? 'It is already paused.' : 'It is not paused.');
    }
  }

  @Post('admin/incident/stories/:id/hide')
  @HttpCode(204)
  async hide(
    @Param('id') storyId: string,
    @Body() body: IncidentChangeRequest,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const actor = await this.administrator(request);
    const reason = IncidentController.reason(body);
    const outcome = await this.store.hideStory(storyId, actor.id, reason);
    if (outcome === 'no_story') {
      throw new NotFoundException({
        error: 'not_found',
        message: 'No such story.',
      } satisfies ApiError);
    }
    if (outcome === 'already') throw validation('This story is already hidden.');
  }

  @Post('admin/incident/stories/:id/show')
  @HttpCode(204)
  async show(
    @Param('id') storyId: string,
    @Body() body: IncidentChangeRequest,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const actor = await this.administrator(request);
    const reason = IncidentController.reason(body);
    if (!(await this.store.showStory(storyId, actor.id, reason))) {
      throw new NotFoundException({
        error: 'not_found',
        message: 'This story is not hidden.',
      } satisfies ApiError);
    }
  }

  private static reason(body: unknown): string {
    const raw = typeof body === 'object' && body !== null ? (body as { reason?: unknown }) : {};
    const reason = typeof raw.reason === 'string' ? raw.reason.trim() : '';
    const problem = reasonProblem(reason);
    if (problem !== null) throw validation(problem);
    return reason;
  }

  private async administrator(request: FastifyRequest) {
    const user = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    if (!(await this.identity.hasRole(user.id, 'admin')))
      throw new ForbiddenException(ROLE_REFUSALS.administrator);
    return user;
  }
}

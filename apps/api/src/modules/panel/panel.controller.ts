import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  PANEL_LATEST_BATCH,
  type ApiError,
  type AuthUser,
  type MatchPanelPage,
  type PanelLatestResponse,
  type PanelPermission,
  type PanelPost,
  type PanelRefusal,
  type SubmitPanelPostRequest,
} from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { IncidentSwitchesService } from '../incident/incident.service';
import { LINK_REFUSAL_TEXT, parseLinkRequest } from './internal/panel-link';
import { MAX_POST_LENGTH, PanelService } from './panel.service';

const NO_MATCH: ApiError = { error: 'not_found', message: 'No such match.' };
const UNAUTHENTICATED: ApiError = { error: 'unauthenticated', message: 'Sign in to continue.' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The fixture id from the path, or a 404 for one that cannot be an id (T-1575):
 * a malformed id would otherwise reach a `::uuid` cast and come back as a 500.
 */
function fixtureIdOf(raw: string): string {
  if (!UUID.test(raw)) throw new NotFoundException(NO_MATCH);
  return raw.toLowerCase();
}

/**
 * What each refusal says to the person it refuses.
 *
 * Keyed by `PanelRefusal` rather than by `string`, so that adding a refusal to
 * the contract and forgetting the words for it does not compile. A member
 * refused with no explanation is the failure this whole endpoint exists to
 * avoid; it should not be one line away.
 */
const REFUSAL_TEXT: Record<PanelRefusal, string> = {
  no_panel: 'This match has no public discussion. Nobody has opened one.',
  panel_closed: 'This discussion is closed. It can still be read.',
  not_signed_in: 'Sign in to continue.',
  not_approved: 'Posting here needs an approved contributor grant. Reading is open to everybody.',
  paused: 'Your contributor approval is paused. The moderator who paused it gave a reason.',
  withdrawn:
    'Your contributor approval was withdrawn. The moderator who withdrew it gave a reason.',
  restricted: 'A moderation restriction stops you posting here.',
};

/**
 * The public match discussion (blueprint 10.2, T-251).
 *
 * **`GET /fixtures/:id/panel` takes no session and asks for none.** A guest
 * reads, which is half the acceptance criterion and is easiest to get wrong by
 * accident: one `viewer(request)` call at the top of the method would have made
 * the panel private without anybody deciding to.
 *
 * **The other half is that a refusal has words.** A member who cannot post is
 * told which of the four reasons applies and, when it is `not_approved`, what
 * they still need. A hidden compose box would have been a gate too, and a worse
 * one — the member would not know there was anything to ask about.
 */
@Controller('fixtures/:id/panel')
export class PanelController {
  constructor(
    private readonly panel: PanelService,
    private readonly identity: IdentityService,
    private readonly incident: IncidentSwitchesService,
  ) {}

  /** The viewer, or null. Never throws: this controller has a public half. */
  private async viewer(request: FastifyRequest): Promise<AuthUser | null> {
    return this.identity.authenticate(parseCookies(request.headers.cookie)[SESSION_COOKIE]);
  }

  @Get()
  async read(
    @Param('id') fixtureId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): Promise<MatchPanelPage> {
    const n = Number.parseInt(limit ?? '', 10);
    const page = await this.panel.panel(
      fixtureIdOf(fixtureId),
      cursor,
      Number.isInteger(n) && n > 0 ? n : undefined,
    );
    if (page === null) throw new NotFoundException(NO_MATCH);
    return page;
  }

  /**
   * The viewer's own half, deliberately a second request.
   *
   * Keeping it out of the panel means the panel is the same bytes for everybody
   * and can be cached as a public document. A `can_post` field inside it would
   * have made every public read viewer-specific to save one request.
   */
  @Get('permission')
  async permission(
    @Param('id') fixtureId: string,
    @Req() request: FastifyRequest,
  ): Promise<PanelPermission> {
    const id = fixtureIdOf(fixtureId);
    return this.panel.permissionFor(await this.viewer(request), id);
  }

  @Post()
  @HttpCode(201)
  async write(
    @Param('id') fixtureId: string,
    @Body() body: SubmitPanelPostRequest,
    @Req() request: FastifyRequest,
  ): Promise<PanelPost> {
    const id = fixtureIdOf(fixtureId);
    const user = await this.viewer(request);
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    // An administrator paused the panels (T-2016, D-488): a 503, nothing written.
    await this.incident.assertOpen('panel');

    const text = typeof body?.body === 'string' ? body.body.trim() : '';
    if (text === '') {
      throw new BadRequestException({
        error: 'validation',
        message: 'Write something first.',
      } satisfies ApiError);
    }
    if (text.length > MAX_POST_LENGTH) {
      throw new BadRequestException({
        error: 'validation',
        message: `A post is at most ${MAX_POST_LENGTH} characters.`,
      } satisfies ApiError);
    }
    const link = parseLinkRequest(body?.link);
    if (typeof link === 'string') {
      throw new BadRequestException({ error: 'validation', message: link } satisfies ApiError);
    }
    if (!(await this.panel.fixtureExists(id))) throw new NotFoundException(NO_MATCH);

    const outcome = await this.panel.post(user, id, text, link);
    if (outcome.ok && outcome.post !== undefined) return outcome.post;
    if (outcome.badLink !== undefined) {
      // The database refused the link, not the member: a 400 naming which
      // thing was not of this match (T-1030).
      throw new BadRequestException({
        error: 'validation',
        message: LINK_REFUSAL_TEXT[outcome.badLink],
      } satisfies ApiError);
    }

    // 429 for the ceiling, 403 for a judgement. They are different answers: one
    // says "not now", the other says "not you", and a client that retried the
    // second would keep asking a question already answered.
    if (outcome.tooMany === true) {
      throw new HttpException(
        {
          error: 'rate_limited',
          message: 'You have posted a lot in the last hour. Try again shortly.',
        } satisfies ApiError,
        429,
      );
    }
    throw new ForbiddenException({
      error: 'forbidden',
      message: REFUSAL_TEXT[outcome.refusal ?? 'not_approved'],
    } satisfies ApiError);
  }

  /**
   * The author taking their own post down.
   *
   * A moderator's removal is not here: that is a moderation decision, it belongs
   * in the moderation queue with an actor and a reason beside it (T-212), and
   * putting a second removal path on this controller would leave two modules
   * writing the same tombstone.
   */
  @Delete(':postId')
  @HttpCode(204)
  async remove(@Param('postId') postId: string, @Req() request: FastifyRequest): Promise<void> {
    const user = await this.viewer(request);
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    // Somebody else's post, an already-removed one, or one that never existed
    // are all 404. Distinguishing them would answer "does this post exist" for
    // anybody who guessed an id.
    if (!UUID.test(postId) || !(await this.panel.removeOwn(postId.toLowerCase(), user.id))) {
      throw new NotFoundException({
        error: 'not_found',
        message: 'No post of yours with that id.',
      } satisfies ApiError);
    }
  }
}

/**
 * The newest posts on several matches' public panels (blueprint 2.3, T-942,
 * D-115), for the homepage's "on today's panels". Public like the panel
 * itself -- no session asked for -- and one request for a list of matches,
 * never one per match.
 */
@Controller('panels')
export class PanelLatestController {
  constructor(private readonly panel: PanelService) {}

  @Get('latest')
  async latest(
    @Query('fixture') fixture: string | string[] | undefined,
  ): Promise<PanelLatestResponse> {
    const given = (Array.isArray(fixture) ? fixture : fixture === undefined ? [] : [fixture])
      .flatMap((value) => value.split(','))
      .map((value) => value.trim())
      .filter((value) => value !== '');
    const ids = [...new Set(given)];
    if (ids.length === 0 || ids.length > PANEL_LATEST_BATCH || ids.some((id) => !UUID.test(id))) {
      throw new BadRequestException({
        error: 'validation',
        message: `Ask for between 1 and ${PANEL_LATEST_BATCH} fixture ids.`,
      } satisfies ApiError);
    }
    return { panels: await this.panel.latest(ids.map((id) => id.toLowerCase())) };
  }
}

import {
  BadRequestException,
  Controller,
  Get,
  Logger,
  NotFoundException,
  Param,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type ApiError,
  type FriendPredictionsResponse,
  type GroupPredictionCall,
  type GroupPredictionComparisonResponse,
  type OwnPredictionHistoryResponse,
  type PredictionHistoryResponse,
  isRobotMember,
} from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { ForbiddenException } from '@nestjs/common';
import { GroupsService } from '../groups/groups.service';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { ProfileService } from '../profile/profile.service';
import { parseHistoryQuery, type HistoryQuery } from './internal/history-query';
import { PendingPickService } from './pending-pick.service';
import { PredictionsService } from './predictions.service';

const UNAUTHENTICATED: ApiError = { error: 'unauthenticated', message: 'Sign in to continue.' };
const NO_USER: ApiError = { error: 'not_found', message: 'No such member.' };
const NO_GROUP: ApiError = { error: 'not_found', message: 'No such group.' };
const NO_FIXTURE: ApiError = { error: 'not_found', message: 'No such fixture.' };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A member's prediction history over HTTP (blueprint 7.2, T-056). Visibility
 * is the member's `prediction_history_visibility`, decided by the profile
 * boundary before anything is serialised; a viewer who may not see it gets
 * the restricted shape, not the list.
 */
@Controller()
export class HistoryController {
  private readonly log = new Logger('History');

  constructor(
    private readonly predictions: PredictionsService,
    private readonly profiles: ProfileService,
    private readonly identity: IdentityService,
    private readonly groups: GroupsService,
    private readonly pendingPicks: PendingPickService,
  ) {}

  /**
   * Who in a group called a fixture which way (blueprint 8.2, T-246).
   *
   * **Never a second settlement.** Every call carries the settlement that was
   * stored for it (T-052) and this route computes nothing: a comparison that
   * scored the calls itself would be a second answer, and on the day the two
   * disagreed there would be no saying which was the product's (rule 8).
   *
   * **And never a second visibility rule.** Whether a member's predictions may
   * be shown is `prediction_history_visibility`, decided by the profile
   * boundary -- the same control the member already has over their own history
   * (T-056), asked here in exactly the same way. A group is not a reason to
   * show what somebody has said not to show.
   */
  @Get('groups/:slug/fixtures/:fixtureId/predictions')
  async comparison(
    @Param('slug') slug: string,
    @Param('fixtureId') fixtureId: string,
    @Req() request: FastifyRequest,
  ): Promise<GroupPredictionComparisonResponse> {
    const viewer = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    if (viewer === null) throw new UnauthorizedException(UNAUTHENTICATED);

    const audience = await this.groups.audience(viewer.id, slug);
    if (!audience.ok) {
      if (audience.reason === 'not_found') throw new NotFoundException(NO_GROUP);
      throw new ForbiddenException({
        error: 'forbidden',
        message: 'Who is in this group is shown to its members.',
      } satisfies ApiError);
    }

    const found = await this.predictions.callsOn(fixtureId, audience.members);
    if (found === null) throw new NotFoundException(NO_FIXTURE);

    // Asked once per member who actually called this fixture, which is what
    // bounds it: a group of fifty with eight predictions asks eight times, not
    // fifty, and never for a member the answer would not be about.
    const shown: GroupPredictionCall[] = [];
    for (const call of found.calls) {
      const access = await this.profiles.predictionHistoryAccess(call.username, viewer.id);
      if (access.kind === 'visible') shown.push(call);
    }
    // A robot's call is held back as on its own page (D-610 point 9): until the
    // match is locked, or this viewer has called it too, in the group or not. Robots
    // have no setting for who sees their calls, so none is asked.
    const open =
      found.locked ||
      found.robots.length === 0 ||
      (await this.predictions.own(viewer.id, fixtureId)) !== null;

    return {
      comparison: {
        fixture_id: fixtureId,
        kickoff_at: found.kickoffAt.toISOString(),
        locked: found.locked,
        calls: shown,
        silent: found.people - found.calls.length,
        withheld: found.calls.length - shown.length,
        robot_calls: open ? found.robots : [],
        robots_withheld: open ? 0 : found.robots.length,
      },
    };
  }

  /**
   * The viewer's friends' recent predictions (blueprint 2.3, T-942, D-115):
   * only friends whose history visibility lets this viewer read it (D-063).
   */
  @Get('me/friends/predictions')
  async friends(@Req() request: FastifyRequest): Promise<FriendPredictionsResponse> {
    const viewer = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    if (viewer === null) throw new UnauthorizedException(UNAUTHENTICATED);
    return this.predictions.friendsRecent(viewer.id);
  }

  @Get('users/:username/predictions')
  async theirs(
    @Param('username') username: string,
    @Query() query: unknown,
    @Req() request: FastifyRequest,
  ): Promise<PredictionHistoryResponse> {
    const paging = this.paging(query);
    const viewer = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    const access = await this.profiles.predictionHistoryAccess(username, viewer?.id ?? null);
    if (access.kind === 'unknown') throw new NotFoundException(NO_USER);
    if (access.kind === 'restricted')
      return { kind: 'restricted', username: access.username, visibility: access.visibility };
    const robot = isRobotMember(access.username);
    const page = await this.predictions.history(
      access.userId,
      paging,
      robot ? { viewerId: viewer?.id ?? null } : undefined,
    );
    return {
      kind: 'visible',
      username: access.username,
      is_self: access.isSelf,
      total: page.total,
      limit: paging.limit,
      offset: paging.offset,
      items: page.items,
      ...(robot ? { withheld: page.withheld } : {}),
    };
  }

  /**
   * The signed-in member's own history, and whether a pick of theirs waits for
   * the e-mail confirmation (T-1976): such a pick is never in the history, and
   * the matches page must not offer a first prediction to a member who already
   * made one (D-467). Always the session's member; no route takes another.
   */
  @Get('me/predictions')
  async mine(
    @Query() query: unknown,
    @Req() request: FastifyRequest,
  ): Promise<OwnPredictionHistoryResponse> {
    const paging = this.paging(query);
    const user = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    // The history is the answer; whether a pick waits is beside it. A failure
    // of that read leaves the field out (the page then claims nothing) rather
    // than failing the history.
    const [page, waiting] = await Promise.all([
      this.predictions.history(user.id, paging),
      this.pendingPicks.hasWaiting(user.id).catch((error: unknown) => {
        this.log.error(
          `history.pending_read_failed member=${user.id}`,
          error instanceof Error ? error.stack : String(error),
        );
        return null;
      }),
    ]);
    return {
      kind: 'visible',
      username: user.username,
      is_self: true,
      total: page.total,
      limit: paging.limit,
      offset: paging.offset,
      items: page.items,
      ...(waiting === null ? {} : { has_pending_pick: waiting }),
    };
  }

  private paging(query: unknown): HistoryQuery {
    const parsed = parseHistoryQuery(isRecord(query) ? query : {});
    if (parsed.ok) return parsed.query;
    const error: ApiError = {
      error: 'validation',
      message: 'The request is not valid.',
      fields: parsed.fields,
    };
    throw new BadRequestException(error);
  }
}

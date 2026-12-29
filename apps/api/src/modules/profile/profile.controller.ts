import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Put,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type ApiError,
  FOLLOWED_ENTITY_TYPES,
  type FavouriteIds,
  type FirstRunResponse,
  type FollowedEntityType,
  type FollowingResponse,
  type OwnProfile,
  type ProfileView,
  type TerritoriesResponse,
  type ViewingTerritoryResponse,
} from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { NAME_IS_KEPT } from '../../text/robot-name';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import {
  type Validated,
  validateCompetitionOrder,
  validateFollow,
  validateSetTerritory,
  validateUpdatePreferences,
  validateUpdatePrivacy,
  validateUpdateProfile,
} from './internal/validation';
import { ProfileService } from './profile.service';

const UNAUTHENTICATED: ApiError = { error: 'unauthenticated', message: 'Sign in to continue.' };
const NOT_FOUND: ApiError = { error: 'not_found', message: 'No such member.' };
const UNKNOWN_ENTITY: ApiError = {
  error: 'not_found',
  message: 'No such team, competition, person or match.',
};
const FAVOURITE_MATCH: ApiError = {
  error: 'validation',
  message: 'A match can be followed, not made a favourite.',
  fields: { favourite: 'must not be true for a match' },
};
const FOLLOW_ENDED: ApiError = {
  error: 'conflict',
  message: 'This match ended more than three hours ago, so it can no longer be followed.',
};
const NOT_FOLLOWED: ApiError = {
  error: 'validation',
  message: 'Only competitions you follow can be put in order.',
  fields: { competition_ids: 'must be competitions you follow' },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function unwrap<T>(validated: Validated<T>): T {
  if (validated.ok) return validated.value;
  const body: ApiError = {
    error: 'validation',
    message: 'The request is not valid.',
    fields: validated.fields,
  };
  throw new BadRequestException(body);
}

function followTarget(type: string, id: string): { type: FollowedEntityType; id: string } {
  const fields: Record<string, string> = {};
  if (!(FOLLOWED_ENTITY_TYPES as readonly string[]).includes(type)) {
    fields.entity_type = `must be one of ${FOLLOWED_ENTITY_TYPES.join(', ')}`;
  }
  if (!UUID.test(id)) fields.entity_id = 'must be an id';
  if (Object.keys(fields).length > 0) {
    const body: ApiError = { error: 'validation', message: 'The request is not valid.', fields };
    throw new BadRequestException(body);
  }
  return { type: type as FollowedEntityType, id: id.toLowerCase() };
}

@Controller()
export class ProfileController {
  constructor(
    private readonly profiles: ProfileService,
    private readonly identity: IdentityService,
  ) {}

  private viewerId(request: FastifyRequest): Promise<string | null> {
    return this.identity
      .authenticate(parseCookies(request.headers.cookie)[SESSION_COOKIE])
      .then((user) => user?.id ?? null);
  }

  private async requireViewer(request: FastifyRequest): Promise<string> {
    const id = await this.viewerId(request);
    if (id === null) throw new UnauthorizedException(UNAUTHENTICATED);
    return id;
  }

  /** Public, privacy applied to the viewer (signed in or not). */
  @Get('profiles/:username')
  async view(
    @Param('username') username: string,
    @Req() request: FastifyRequest,
  ): Promise<ProfileView> {
    const view = await this.profiles.view(username, await this.viewerId(request));
    if (view === null) throw new NotFoundException(NOT_FOUND);
    return view;
  }

  @Get('me/profile')
  async own(@Req() request: FastifyRequest): Promise<OwnProfile> {
    const own = await this.profiles.own(await this.requireViewer(request));
    if (own === null) throw new UnauthorizedException(UNAUTHENTICATED);
    return own;
  }

  @Patch('me/profile')
  async updateProfile(@Body() body: unknown, @Req() request: FastifyRequest): Promise<OwnProfile> {
    const userId = await this.requireViewer(request);
    const own = await this.profiles.updateProfile(userId, unwrap(validateUpdateProfile(body)));
    if (own === null) throw new UnauthorizedException(UNAUTHENTICATED);
    if (own === 'kept') return unwrap({ ok: false, fields: { display_name: NAME_IS_KEPT } });
    return own;
  }

  /** Language and time zone after registration (T-620); absent fields are left alone. */
  @Patch('me/preferences')
  async updatePreferences(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
  ): Promise<OwnProfile> {
    const userId = await this.requireViewer(request);
    const own = await this.profiles.updatePreferences(
      userId,
      unwrap(validateUpdatePreferences(body)),
    );
    if (own === null) throw new UnauthorizedException(UNAUTHENTICATED);
    return own;
  }

  // --- the first-run flow (T-620, blueprint 2.3 and 7.1) ----------------

  @Get('me/first-run')
  async firstRun(@Req() request: FastifyRequest): Promise<FirstRunResponse> {
    return { first_run: await this.profiles.firstRun(await this.requireViewer(request)) };
  }

  /**
   * The flow is over -- finished or dismissed, which are the same answer to
   * "offer it again?". Idempotent: the first moment is kept.
   */
  @Put('me/first-run')
  async completeFirstRun(@Req() request: FastifyRequest): Promise<FirstRunResponse> {
    return {
      first_run: await this.profiles.completeFirstRun(await this.requireViewer(request)),
    };
  }

  // --- the viewing territory (T-312, blueprint 11) ----------------------

  /** Public: what a member may choose from. */
  @Get('territories')
  async territories(): Promise<TerritoriesResponse> {
    return { territories: await this.profiles.territories() };
  }

  @Get('me/territory')
  async viewingTerritory(@Req() request: FastifyRequest): Promise<ViewingTerritoryResponse> {
    const userId = await this.requireViewer(request);
    return { viewing_territory: await this.profiles.viewingTerritory(userId) };
  }

  /**
   * Chosen by the member, and only by them. An unknown code is refused
   * rather than mapped to a neighbour; `null` clears, after which the
   * member is asked again rather than remembered wrongly.
   */
  @Put('me/territory')
  async setViewingTerritory(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
  ): Promise<ViewingTerritoryResponse> {
    const userId = await this.requireViewer(request);
    const { code } = unwrap(validateSetTerritory(body));
    if ((await this.profiles.setViewingTerritory(userId, code)) === 'unknown') {
      throw new BadRequestException({
        error: 'validation',
        message: 'No such territory.',
        fields: { code: 'is not a territory' },
      } satisfies ApiError & { fields: Record<string, string> });
    }
    return { viewing_territory: await this.profiles.viewingTerritory(userId) };
  }

  @Patch('me/privacy')
  async updatePrivacy(@Body() body: unknown, @Req() request: FastifyRequest): Promise<OwnProfile> {
    const userId = await this.requireViewer(request);
    const own = await this.profiles.updatePrivacy(userId, unwrap(validateUpdatePrivacy(body)));
    if (own === null) throw new UnauthorizedException(UNAUTHENTICATED);
    return own;
  }

  // --- following (T-042) --------------------------------------------------

  @Get('me/following')
  async following(@Req() request: FastifyRequest): Promise<FollowingResponse> {
    return { items: await this.profiles.listFollowing(await this.requireViewer(request)) };
  }

  @Get('me/favourites')
  async favourites(@Req() request: FastifyRequest): Promise<FavouriteIds> {
    return this.profiles.favouriteIds(await this.requireViewer(request));
  }

  /** The member's own order of leagues on the matches page (T-2423, D-653). */
  @Put('me/competition-order')
  async competitionOrder(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
  ): Promise<FollowingResponse> {
    const userId = await this.requireViewer(request);
    const { competition_ids } = unwrap(validateCompetitionOrder(body));
    if (!(await this.profiles.setCompetitionOrder(userId, competition_ids))) {
      throw new BadRequestException(NOT_FOLLOWED);
    }
    return { items: await this.profiles.listFollowing(userId) };
  }

  @Put('me/following/:type/:id')
  async follow(
    @Param('type') type: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
  ): Promise<FollowingResponse> {
    const userId = await this.requireViewer(request);
    const target = followTarget(type, id);
    const { favourite } = unwrap(validateFollow(body));

    const outcome = await this.profiles.follow(userId, target.type, target.id, favourite);
    if (outcome === 'unknown_entity') throw new NotFoundException(UNKNOWN_ENTITY);
    if (outcome === 'favourite_match') throw new BadRequestException(FAVOURITE_MATCH);
    if (outcome === 'follow_ended') throw new ConflictException(FOLLOW_ENDED);

    return { items: await this.profiles.listFollowing(userId) };
  }

  @Delete('me/following/:type/:id')
  @HttpCode(200)
  async unfollow(
    @Param('type') type: string,
    @Param('id') id: string,
    @Req() request: FastifyRequest,
  ): Promise<FollowingResponse> {
    const userId = await this.requireViewer(request);
    const target = followTarget(type, id);
    await this.profiles.unfollow(userId, target.type, target.id);
    return { items: await this.profiles.listFollowing(userId) };
  }
}

import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  ApiError,
  AuthUser,
  ConversationPage,
  ConversationSearchResponse,
  ConversationsResponse,
  GroupDiscussionsResponse,
  SendMessageRequest,
  SendMessageResponse,
} from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import type {
  GroupThreadsResponse,
  OpenThreadRequest,
  RemoveMessageRequest,
} from '@fmip/contracts';
import { robotNotOpen } from '../../database/crew-contact';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { IncidentSwitchesService } from '../incident/incident.service';
import { localeOf } from '../localised-names/localised-names.service';
import { type ConversationOutcome, ConversationsService } from './conversations.service';

const UNAUTHENTICATED: ApiError = { error: 'unauthenticated', message: 'Sign in to continue.' };
const NOT_FOUND: ApiError = { error: 'not_found', message: 'No such conversation.' };

/**
 * Conversations over HTTP (blueprint 8.3, T-221).
 *
 * Everything is under `/me`, because a conversation is only ever answered *to a
 * participant*: there is no public reading of one, and a route shaped like
 * `/conversations/:id` would invite one.
 *
 * **Correct before it is fast.** Nothing here needs a socket. Opening,
 * sending, paging back, read state, mute and leave all work over ordinary
 * requests, which is what T-224 builds a page on — and it is why the transport
 * of T-230 can be added to something already right rather than becoming the
 * source of truth by accident.
 */
@Controller('me/conversations')
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly identity: IdentityService,
    private readonly incident: IncidentSwitchesService,
  ) {}

  private async requireViewer(request: FastifyRequest): Promise<AuthUser> {
    const user = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    return user;
  }

  @Get()
  async list(
    @Req() request: FastifyRequest,
    @Query('locale') locale?: unknown,
  ): Promise<ConversationsResponse> {
    const viewer = await this.requireViewer(request);
    return { conversations: await this.conversations.list(viewer.id, localeOf(locale)) };
  }

  @Post('direct/:username')
  async open(
    @Param('username') username: string,
    @Req() request: FastifyRequest,
  ): Promise<{ id: string }> {
    const viewer = await this.requireViewer(request);
    const outcome = await this.conversations.openDirect(
      { id: viewer.id, emailVerified: viewer.email_verified },
      username,
    );
    return { id: this.unwrap(outcome) };
  }

  @Get(':id')
  async read(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
    @Query('before') before?: string,
    @Query('locale') locale?: unknown,
  ): Promise<ConversationPage> {
    const viewer = await this.requireViewer(request);
    const parsed = Number.parseInt(before ?? '', 10);
    const page = await this.conversations.page(
      viewer.id,
      id,
      Number.isInteger(parsed) && parsed > 0 ? parsed : null,
      localeOf(locale),
    );
    // A conversation the viewer is not in is "not found" rather than
    // "forbidden": a 403 would confirm that this id names a real conversation.
    if (page === null) throw new NotFoundException(NOT_FOUND);
    return page;
  }

  @Get(':id/search')
  async search(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
    @Query('q') q?: string,
    @Query('locale') locale?: unknown,
  ): Promise<ConversationSearchResponse> {
    const viewer = await this.requireViewer(request);
    const found = await this.conversations.search(viewer.id, id, q ?? '', localeOf(locale));
    if (found === null) throw new NotFoundException(NOT_FOUND);
    return found;
  }

  @Post(':id/messages')
  async send(
    @Param('id') id: string,
    @Body() body: SendMessageRequest,
    @Req() request: FastifyRequest,
  ): Promise<SendMessageResponse> {
    const viewer = await this.requireViewer(request);
    // An administrator paused the chat (T-2016, D-488): a 503, nothing written.
    await this.incident.assertOpen('chat');
    const outcome = await this.conversations.send(
      viewer.id,
      id,
      body ?? ({} as SendMessageRequest),
    );
    return { message: this.unwrap(outcome) };
  }

  @Delete(':id/messages/:messageId')
  @HttpCode(204)
  async remove(
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const viewer = await this.requireViewer(request);
    this.unwrap(await this.conversations.removeOwn(viewer.id, id, messageId));
  }

  /** A group's owner or moderator removes a message, with a reason (T-1024, D-134). */
  @Post(':id/messages/:messageId/removal')
  @HttpCode(204)
  async removeAsGroupModerator(
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Body() body: RemoveMessageRequest,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const viewer = await this.requireViewer(request);
    this.unwrap(
      await this.conversations.removeAsGroupModerator(viewer.id, id, messageId, body?.reason),
    );
  }

  @Put(':id/messages/:messageId/reactions/:reaction')
  @HttpCode(204)
  async react(
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Param('reaction') reaction: string,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const viewer = await this.requireViewer(request);
    this.unwrap(await this.conversations.react(viewer.id, id, messageId, reaction));
  }

  @Delete(':id/messages/:messageId/reactions/:reaction')
  @HttpCode(204)
  async unreact(
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Param('reaction') reaction: string,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const viewer = await this.requireViewer(request);
    this.unwrap(await this.conversations.unreact(viewer.id, id, messageId, reaction));
  }

  @Post(':id/messages/:messageId/pin')
  @HttpCode(204)
  async pin(
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const viewer = await this.requireViewer(request);
    this.unwrap(await this.conversations.setPinned(viewer.id, id, messageId, true));
  }

  @Delete(':id/messages/:messageId/pin')
  @HttpCode(204)
  async unpin(
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const viewer = await this.requireViewer(request);
    this.unwrap(await this.conversations.setPinned(viewer.id, id, messageId, false));
  }

  @Post(':id/read')
  @HttpCode(204)
  async markRead(
    @Param('id') id: string,
    @Body() body: { seq?: number },
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const viewer = await this.requireViewer(request);
    const seq = typeof body?.seq === 'number' && Number.isInteger(body.seq) ? body.seq : null;
    if (seq === null || seq < 0) {
      throw new BadRequestException({
        error: 'validation',
        message: 'Say which sequence has been read.',
        fields: { seq: 'A whole number.' },
      } satisfies ApiError);
    }
    if (!(await this.conversations.markRead(viewer.id, id, seq))) {
      throw new NotFoundException(NOT_FOUND);
    }
  }

  @Post(':id/mute')
  @HttpCode(204)
  async mute(@Param('id') id: string, @Req() request: FastifyRequest): Promise<void> {
    const viewer = await this.requireViewer(request);
    if (!(await this.conversations.setMuted(viewer.id, id, true))) {
      throw new NotFoundException(NOT_FOUND);
    }
  }

  @Delete(':id/mute')
  @HttpCode(204)
  async unmute(@Param('id') id: string, @Req() request: FastifyRequest): Promise<void> {
    const viewer = await this.requireViewer(request);
    if (!(await this.conversations.setMuted(viewer.id, id, false))) {
      throw new NotFoundException(NOT_FOUND);
    }
  }

  /** Leaving is never gated: it is the exit. */
  @Post(':id/leave')
  @HttpCode(204)
  async leave(@Param('id') id: string, @Req() request: FastifyRequest): Promise<void> {
    const viewer = await this.requireViewer(request);
    const outcome = await this.conversations.leave(viewer.id, id);
    if (outcome === 'not_found') throw new NotFoundException(NOT_FOUND);
    if (outcome === 'group') {
      // One way out of a group, not two that mean different things (T-245).
      throw new ConflictException({
        error: 'conflict',
        message: 'This conversation belongs to a group. Leave the group instead.',
      } satisfies ApiError);
    }
  }

  /** The outcome's value, or the status code its refusal deserves. */
  private unwrap<T>(outcome: ConversationOutcome<T>): T {
    if (outcome.ok) return outcome.value;

    switch (outcome.reason) {
      case 'invalid':
        throw new BadRequestException({
          error: 'validation',
          message: 'The message is not valid.',
          fields: outcome.fields,
        } satisfies ApiError);
      case 'self':
        throw new BadRequestException({
          error: 'validation',
          message: 'That is your own account.',
        } satisfies ApiError);
      case 'unknown_member':
      case 'not_found':
        throw new NotFoundException(NOT_FOUND);
      case 'not_a_member':
        // Not 404. The group is one a member can see in the directory and could
        // ask to join; pretending it is not there would answer a different
        // question than the one they asked (T-244).
        throw new ForbiddenException({
          error: 'forbidden',
          message: 'You are not in this group.',
        } satisfies ApiError);
      case 'email_unverified':
        throw new ForbiddenException({
          error: 'email_unverified',
          message: 'Verify your e-mail address before messaging.',
        } satisfies ApiError);
      case 'not_friends':
        // Blueprint 8.1 gives "start a direct conversation" to friends, and
        // taking that literally is what removes the direct-message spam surface
        // entirely: nobody can put words in front of somebody who has not
        // agreed to hear from them.
        throw new ConflictException({
          error: 'conflict',
          message: 'You can message members you are friends with.',
        } satisfies ApiError);
      case 'robot_not_open':
        throw robotNotOpen();
      case 'unavailable':
        throw new ConflictException({
          error: 'conflict',
          message: 'This conversation is not available.',
        } satisfies ApiError);
      case 'left':
        throw new ConflictException({
          error: 'conflict',
          message: 'You have left this conversation.',
        } satisfies ApiError);
      case 'removed':
        throw new ConflictException({
          error: 'conflict',
          message: 'That message has been removed.',
        } satisfies ApiError);
      case 'closed':
        // T-1025: an administrator closed the group; the page says why.
        throw new ConflictException({
          error: 'conflict',
          message: 'This group is closed. Nothing new can be written in it.',
        } satisfies ApiError);
      case 'not_moderator':
        throw new ForbiddenException({
          error: 'forbidden',
          message: "Removing other people's messages is for the people who run this group.",
        } satisfies ApiError);
      case 'owner_message':
        // D-134: a group's moderator does not remove the owner's words.
        throw new ForbiddenException({
          error: 'forbidden',
          message: "A group moderator cannot remove the group owner's messages.",
        } satisfies ApiError);
      case 'restricted':
        throw new ForbiddenException({
          error: 'forbidden',
          message:
            'A moderation restriction stops you sending messages. Your account standing says why, and how to appeal.',
        } satisfies ApiError);
      case 'rate_limited':
        throw new HttpException(
          {
            error: 'rate_limited',
            message: 'You have sent a lot of messages in the last hour. Try again later.',
          } satisfies ApiError,
          429,
        );
    }
  }
}

/**
 * A group's match threads (blueprint 8.2, T-244).
 *
 * A second controller rather than a second module: a thread **is** a
 * conversation, so it belongs to this boundary, and the path is `/groups` only
 * because that is where a reader looks for it. Nothing about a thread is
 * decided here that is not decided for every other conversation -- who may
 * write is `group_member` in a trigger, the page is the same page, the socket
 * is the same socket.
 */
/**
 * The viewer's active group discussions (blueprint 2.3, T-942, D-115): the
 * homepage's "in your groups". Its own path rather than a filter on
 * `/me/conversations`, because it answers a different question -- which of my
 * groups are talking now -- ordered by the newest message, not by the list's
 * order.
 */
@Controller('me/group-discussions')
export class GroupDiscussionsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly identity: IdentityService,
  ) {}

  @Get()
  async list(
    @Req() request: FastifyRequest,
    @Query('locale') locale?: unknown,
  ): Promise<GroupDiscussionsResponse> {
    const viewer = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    if (viewer === null) throw new UnauthorizedException(UNAUTHENTICATED);
    const { discussions, since } = await this.conversations.activeGroupDiscussions(
      viewer.id,
      localeOf(locale),
    );
    return { discussions, since: since.toISOString() };
  }
}

@Controller('groups/:slug/threads')
export class GroupThreadsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly identity: IdentityService,
    private readonly incident: IncidentSwitchesService,
  ) {}

  private async requireViewer(request: FastifyRequest): Promise<AuthUser> {
    const user = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    return user;
  }

  @Get()
  async list(
    @Param('slug') slug: string,
    @Req() request: FastifyRequest,
    @Query('locale') locale?: unknown,
  ): Promise<GroupThreadsResponse> {
    const viewer = await this.requireViewer(request);
    const outcome = await this.conversations.threads(viewer.id, slug, localeOf(locale));
    return { threads: unwrapThreads(outcome) };
  }

  /** Idempotent: opening the thread for a match that has one returns that one. */
  @Post()
  async open(
    @Param('slug') slug: string,
    @Body() body: OpenThreadRequest,
    @Req() request: FastifyRequest,
  ): Promise<{ id: string }> {
    const viewer = await this.requireViewer(request);
    await this.incident.assertOpen('chat');
    const fixtureId = typeof body?.fixture_id === 'string' ? body.fixture_id : '';
    if (!UUID.test(fixtureId)) {
      throw new BadRequestException({
        error: 'validation',
        message: 'The request is not valid.',
        fields: { fixture_id: 'A fixture id is required.' },
      } satisfies ApiError);
    }
    const outcome = await this.conversations.openThread(
      { id: viewer.id, emailVerified: viewer.email_verified },
      slug,
      fixtureId,
    );
    return { id: unwrapThreads(outcome) };
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The three refusals these two routes can produce, mapped once.
 *
 * Deliberately not the whole `unwrap` above: this controller cannot receive
 * `not_friends` or `removed`, and a switch listing refusals it can never be
 * given would be a switch nobody can read for what it actually does.
 */
function unwrapThreads<T>(outcome: ConversationOutcome<T>): T {
  if (outcome.ok) return outcome.value;
  switch (outcome.reason) {
    case 'not_found':
      throw new NotFoundException({
        error: 'not_found',
        message: 'No such group.',
      } satisfies ApiError);
    case 'not_a_member':
      throw new ForbiddenException({
        error: 'forbidden',
        message: 'You are not in this group.',
      } satisfies ApiError);
    case 'restricted':
      throw new ForbiddenException({
        error: 'forbidden',
        message: 'That is not something you can do at the moment.',
      } satisfies ApiError);
    case 'rate_limited':
      throw new HttpException(
        {
          error: 'rate_limited',
          message: 'That is more than this hour allows.',
        } satisfies ApiError,
        429,
      );
    default:
      throw new BadRequestException({
        error: 'validation',
        message: 'The request is not valid.',
        ...(outcome.fields === undefined ? {} : { fields: outcome.fields }),
      } satisfies ApiError);
  }
}

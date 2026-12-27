import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  NotFoundException,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  ApiError,
  DataExport,
  PlatformRules,
  PlatformRulesStanding,
  SessionResponse,
} from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  IdentityService,
  type Limited,
  SESSION_COOKIE,
  SIGNUPS_CLOSED_MESSAGE,
  clientIpOf,
  parseCookies,
  refusalMessage,
} from './identity.service';
import {
  type Validated,
  validateAcceptRules,
  validateChangePassword,
  validateDataExport,
  validateDeleteAccount,
  validateForgotPassword,
  validateLogin,
  validateRegister,
  validateResetPassword,
  validateToken,
} from './internal/validation';

function unwrap<T>(validated: Validated<T>): T {
  if (validated.ok) return validated.value;

  const body: ApiError = {
    error: 'validation',
    message: 'The request is not valid.',
    fields: validated.fields,
  };
  throw new BadRequestException(body);
}

function sessionTokenOf(request: FastifyRequest): string | undefined {
  return parseCookies(request.headers.cookie)[SESSION_COOKIE];
}

function userAgentOf(request: FastifyRequest): string | null {
  const value = request.headers['user-agent'];
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * A rate-limit refusal (T-810): 429, `Retry-After` in seconds, and a sentence
 * that says when to try again. It names no account, so it reads the same
 * whether or not the identifier typed belongs to one.
 */
function refuse(reply: FastifyReply, outcome: Limited): never {
  void reply.header('retry-after', String(outcome.retryAfterSeconds));
  const body: ApiError = {
    error: 'rate_limited',
    message: refusalMessage(outcome.retryAfterSeconds),
  };
  throw new HttpException(body, 429);
}

function isLimited(value: unknown): value is Limited {
  return typeof value === 'object' && value !== null && (value as Limited).kind === 'limited';
}

/** A second copy of one's data within a day (D-158): when the next is possible, in hours. */
export function nextCopyMessage(retryAfterSeconds: number): string {
  const hours = Math.max(1, Math.ceil(retryAfterSeconds / 3600));
  return `A copy of your data was made less than a day ago. The next one is possible in ${hours} ${hours === 1 ? 'hour' : 'hours'}.`;
}

/**
 * Sign-ups are closed (T-1970, T-2308): a 403 naming no field and no
 * account, with the code D-462 admits beside `forbidden` for this route only.
 */
function signupsClosed(): never {
  const body: ApiError = { error: 'registration_closed', message: SIGNUPS_CLOSED_MESSAGE };
  throw new ForbiddenException(body);
}

const UNAUTHENTICATED: ApiError = { error: 'unauthenticated', message: 'Sign in to continue.' };
const INVALID_TOKEN: ApiError = {
  error: 'invalid_token',
  message: 'This link is invalid, has expired, or was already used.',
};

/**
 * `/auth/*`. Bodies are validated by hand into the `@fmip/contracts` shapes;
 * the session travels only in the cookie. Every response body is a contract
 * type or an `ApiError`.
 */
@Controller('auth')
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Post('register')
  @HttpCode(201)
  async register(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionResponse> {
    // Before the body is validated: a closed door says so, not that a field is
    // wrong. (Fastify has already parsed it, so malformed JSON is still a 400.)
    if (!(await this.identity.signupsOpen())) signupsClosed();
    const input = unwrap(validateRegister(body));
    const outcome = await this.identity.register(
      input,
      userAgentOf(request),
      clientIpOf(request.headers),
    );

    if (outcome.kind === 'closed') signupsClosed();
    if (outcome.kind === 'limited') refuse(reply, outcome);
    if (outcome.kind === 'invalid') {
      const error: ApiError = {
        error: 'validation',
        message: 'The request is not valid.',
        fields: outcome.fields,
      };
      throw new BadRequestException(error);
    }
    if (outcome.kind === 'conflict') {
      const error: ApiError = {
        error: 'conflict',
        message: 'Already taken.',
        fields: outcome.fields,
      };
      throw new ConflictException(error);
    }

    void reply.header('set-cookie', this.identity.sessionCookie(outcome.sessionToken));
    return { user: outcome.user, rules: await this.identity.rulesStanding(outcome.user.id) };
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionResponse> {
    const input = unwrap(validateLogin(body));
    // Whatever cookie arrived is not consulted: a login mints a fresh session.
    const login = await this.identity.login(
      input,
      userAgentOf(request),
      clientIpOf(request.headers),
    );

    if (login.kind === 'limited') refuse(reply, login);
    if (login.kind === 'refused') {
      const error: ApiError = {
        error: 'unauthenticated',
        message: 'The identifier or password is not right.',
      };
      throw new UnauthorizedException(error);
    }

    void reply.header('set-cookie', this.identity.sessionCookie(login.sessionToken));
    return { user: login.user, rules: await this.identity.rulesStanding(login.user.id) };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.identity.logout(sessionTokenOf(request));
    void reply.header('set-cookie', this.identity.clearedSessionCookie());
  }

  @Get('me')
  async me(@Req() request: FastifyRequest): Promise<SessionResponse> {
    const user = await this.identity.authenticate(sessionTokenOf(request));
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    return { user, rules: await this.identity.rulesStanding(user.id) };
  }

  /**
   * Accept the platform rules in force (T-931, D-113). The body names the
   * version the member read; one published since is a 409 carrying nothing
   * but the sentence, and the page shows them the newer text to read first.
   */
  @Post('rules/accept')
  @HttpCode(200)
  async acceptRules(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
  ): Promise<PlatformRulesStanding> {
    const user = await this.identity.authenticate(sessionTokenOf(request));
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    const { version } = unwrap(validateAcceptRules(body));

    const outcome = await this.identity.acceptRules(user.id, version);
    if (outcome.kind === 'unknown_user') throw new UnauthorizedException(UNAUTHENTICATED);
    if (outcome.kind === 'not_current') {
      const error: ApiError = {
        error: 'conflict',
        message:
          'These are not the platform rules in force. Read the current version and accept that.',
      };
      throw new ConflictException(error);
    }
    return outcome.standing;
  }

  /**
   * Delete my account (T-812, D-094). Needs the session, the password and the
   * username typed again; answers 204 and clears the cookie. A wrong password
   * or confirmation is a validation error on that field, so the form says
   * which one.
   */
  @Post('account/delete')
  @HttpCode(204)
  async deleteAccount(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const user = await this.identity.authenticate(sessionTokenOf(request));
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    const input = unwrap(validateDeleteAccount(body));

    const outcome = await this.identity.deleteAccount(user.id, input, clientIpOf(request.headers));
    if (isLimited(outcome)) refuse(reply, outcome);
    if (outcome === 'unknown') throw new UnauthorizedException(UNAUTHENTICATED);
    if (outcome !== 'deleted') {
      const error: ApiError = {
        error: 'validation',
        message: 'The account was not deleted.',
        fields:
          outcome === 'wrong_password'
            ? { password: 'is not right' }
            : { confirm: 'must be your username' },
      };
      throw new BadRequestException(error);
    }
    void reply.header('set-cookie', this.identity.clearedSessionCookie());
  }

  /**
   * Download a copy of my data (T-846, D-158). Needs the session and the
   * password; answers the file as an attachment, never cached. A second copy
   * within a day is 429 with `Retry-After`, like any other ceiling. Nothing is
   * e-mailed: the file goes to this session only.
   */
  @Post('account/export')
  @HttpCode(200)
  async exportData(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<DataExport> {
    const user = await this.identity.authenticate(sessionTokenOf(request));
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    const input = unwrap(validateDataExport(body));

    const outcome = await this.identity.exportData(user.id, input, clientIpOf(request.headers));
    if (outcome.kind === 'limited') refuse(reply, outcome);
    if (outcome.kind === 'too_soon') {
      void reply.header('retry-after', String(outcome.retryAfterSeconds));
      const error: ApiError = {
        error: 'rate_limited',
        message: nextCopyMessage(outcome.retryAfterSeconds),
        // Tells this refusal apart from the password ceilings' 429.
        fields: { export: 'one copy per day' },
      };
      throw new HttpException(error, 429);
    }
    if (outcome.kind === 'unknown') throw new UnauthorizedException(UNAUTHENTICATED);
    if (outcome.kind === 'wrong_password') {
      const error: ApiError = {
        error: 'validation',
        message: 'No copy was made.',
        fields: { password: 'is not right' },
      };
      throw new BadRequestException(error);
    }

    const day = outcome.data.generated_at.slice(0, 10);
    void reply.header('cache-control', 'no-store');
    void reply.header(
      'content-disposition',
      `attachment; filename="fmip-data-${user.username}-${day}.json"`,
    );
    return outcome.data;
  }

  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ verified: true }> {
    const { token } = unwrap(validateToken(body));
    const verified = await this.identity.verifyEmail(token, clientIpOf(request.headers));
    if (isLimited(verified)) refuse(reply, verified);
    if (!verified) throw new BadRequestException(INVALID_TOKEN);
    return { verified: true };
  }

  @Post('password/forgot')
  @HttpCode(202)
  async forgotPassword(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ accepted: true }> {
    const { email } = unwrap(validateForgotPassword(body));
    const outcome = await this.identity.requestPasswordReset(email, clientIpOf(request.headers));
    if (outcome.kind === 'limited') refuse(reply, outcome);
    return { accepted: true };
  }

  @Post('password/reset')
  @HttpCode(200)
  async resetPassword(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ reset: true }> {
    const { token, password } = unwrap(validateResetPassword(body));
    const reset = await this.identity.resetPassword(token, password, clientIpOf(request.headers));
    if (isLimited(reset)) refuse(reply, reset);
    if (typeof reset === 'object' && reset.kind === 'weak_password') {
      const error: ApiError = {
        error: 'validation',
        message: 'The password was not changed.',
        fields: { password: reset.problem },
      };
      throw new BadRequestException(error);
    }
    if (!reset) throw new BadRequestException(INVALID_TOKEN);
    return { reset: true };
  }

  /**
   * Change my password, signed in (T-2000). A wrong current password is a
   * field error on that field and nothing more; too many are the sign-in
   * ceilings' 429. On success every other session of the account is signed
   * out and this one stays.
   */
  @Post('password/change')
  @HttpCode(204)
  async changePassword(
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const sessionToken = sessionTokenOf(request);
    const user = await this.identity.authenticate(sessionToken);
    if (user === null || sessionToken === undefined) {
      throw new UnauthorizedException(UNAUTHENTICATED);
    }
    const input = unwrap(validateChangePassword(body));

    const outcome = await this.identity.changePassword(
      user.id,
      sessionToken,
      input,
      clientIpOf(request.headers),
    );
    if (outcome.kind === 'limited') refuse(reply, outcome);
    if (outcome.kind === 'unknown') throw new UnauthorizedException(UNAUTHENTICATED);
    if (outcome.kind === 'wrong_password') {
      const error: ApiError = {
        error: 'validation',
        message: 'The password was not changed.',
        fields: { current_password: 'is not right' },
      };
      throw new BadRequestException(error);
    }
    if (outcome.kind === 'weak_password') {
      const error: ApiError = {
        error: 'validation',
        message: 'The password was not changed.',
        fields: { new_password: outcome.problem },
      };
      throw new BadRequestException(error);
    }
  }
}

/**
 * `GET /rules/platform` (T-931, D-113): the platform rules in force, for
 * anybody -- a guest reads what they would accept by registering, and a
 * member reads a new version before accepting it.
 */
@Controller('rules')
export class PlatformRulesController {
  constructor(private readonly identity: IdentityService) {}

  @Get('platform')
  async platform(): Promise<PlatformRules> {
    const rules = await this.identity.currentRules();
    if (rules === null) {
      const error: ApiError = { error: 'not_found', message: 'No platform rules are published.' };
      throw new NotFoundException(error);
    }
    return rules;
  }
}

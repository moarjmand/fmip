import { Body, Controller, Get, NotFoundException, Put, Query, Req, Res } from '@nestjs/common';
import type {
  ApiError,
  ConsoleSiteOrderResponse,
  ConsoleSiteOrderSavedResponse,
} from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompetitionOrderService } from '../admin/competition-order.service';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { answerAct, consolePerson, invalid } from '../console-acting/console-replies';
import { ConsoleSiteActions } from './internal/site-actions';
import { checkOrder } from './internal/site-rules';

/** The language with an order of its own (D-207); every other follows the default one. */
const OWN_ORDER = 'en';

/**
 * The competitions' order from the agents console (T-2305, D-590): the whole
 * list read, and saved whole. `for`, not `locale`: that one asks for names in
 * a language, on every route.
 */
@Controller('console/site/order')
export class ConsoleSiteOrderController {
  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly order: CompetitionOrderService,
    private readonly actions: ConsoleSiteActions,
  ) {}

  @Get()
  async read(
    @Query('for') of: unknown,
    @Req() request: FastifyRequest,
  ): Promise<ConsoleSiteOrderResponse> {
    await consolePerson(this.sessions, request);
    return { generated_at: new Date().toISOString(), ...(await this.order.order(orderOf(of))) };
  }

  @Put()
  async save(
    @Query('for') of: unknown,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConsoleSiteOrderSavedResponse> {
    const by = await consolePerson(this.sessions, request);
    const locale = orderOf(of);
    const change = checkOrder(body, locale);
    if (!change.ok) throw invalid(change.fields);
    const outcome = await this.actions.saveOrder(by, locale, change.value);
    if (outcome.kind === 'missing') throw invalid({ order: 'A competition that is not there.' });
    return answerAct(reply, outcome, {
      owner_only: "Only the console's owner may do this.",
    });
  }
}

function orderOf(raw: unknown): string | null {
  if (raw === undefined) return null;
  if (raw === OWN_ORDER) return OWN_ORDER;
  throw new NotFoundException({
    error: 'not_found',
    message: 'No order of its own for that language.',
  } satisfies ApiError);
}

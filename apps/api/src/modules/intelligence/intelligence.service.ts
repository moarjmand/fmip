import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../database/database.module';
import type { IntelligenceHealth } from '@fmip/contracts';
import {
  type Completion,
  type CompletionRequest,
  type Intelligence,
  LANGUAGE_MODEL,
  describeIntelligence,
} from './intelligence.port';

export type CompletionOutcome =
  | { outcome: 'absent' }
  | { outcome: 'completed'; completion: Completion }
  | { outcome: 'failed'; error: string };

/**
 * The one place a request reaches a language model (T-401). Absence is an
 * outcome the caller renders as a sentence, a failure is an outcome the
 * caller records, and neither is an exception: nothing in this phase is on
 * the critical path, so nothing here may take a page down (D-070).
 */
@Injectable()
export class IntelligenceService {
  private readonly log = new Logger('Intelligence');

  constructor(
    @Inject(LANGUAGE_MODEL) private readonly intelligence: Intelligence,
    /** Where each call is recorded (T-2150); absent where a spec builds this by hand. */
    @Optional() @Inject(PG_POOL) private readonly pool?: Pool,
  ) {
    const state = this.describe();
    // Said once at boot, as a fact: a deployment with no model is the normal
    // state of a new one, and must never be mistaken for one that quietly works.
    this.log.log(
      `language model ${state.language_model.state}` +
        (state.language_model.state === 'configured'
          ? ` provider=${state.language_model.provider} model=${state.language_model.model}`
          : ' -- every Phase 5 surface says so'),
      { event: 'intelligence.model', language_model: state.language_model },
    );
  }

  describe(now = new Date()): IntelligenceHealth {
    return describeIntelligence(this.intelligence, now);
  }

  async complete(request: CompletionRequest): Promise<CompletionOutcome> {
    const model = this.intelligence.model;
    if (model === null) return { outcome: 'absent' };
    const started = Date.now();
    try {
      const completion = await model.complete(request);
      await this.record(request, model, started, {
        outcome: 'completed',
        input: completion.input_tokens,
        output: completion.output_tokens,
        model: completion.model,
      });
      return { outcome: 'completed', completion };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.record(request, model, started, {
        outcome: 'failed',
        input: 0,
        output: 0,
        model: model.model,
      });
      this.log.error(`intelligence.completion_failed provider=${model.provider}: ${message}`, {
        event: 'intelligence.completion_failed',
        provider: model.provider,
        model: model.model,
      });
      return { outcome: 'failed', error: message };
    }
  }

  /**
   * One `llm_call` row (T-2150): the tokens the provider counted, no text. A
   * row that cannot be written is logged and the call's answer still returned:
   * the record never takes a feature down.
   */
  private async record(
    request: CompletionRequest,
    model: { provider: string; model: string },
    started: number,
    row: { outcome: 'completed' | 'failed'; input: number; output: number; model: string },
  ): Promise<void> {
    if (this.pool === undefined) return;
    const count = (n: number) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);
    try {
      await this.pool.query(
        `INSERT INTO llm_call (purpose, provider, model, outcome, input_tokens, output_tokens, duration_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          request.purpose ?? 'other',
          model.provider,
          row.model || model.model,
          row.outcome,
          count(row.input),
          count(row.output),
          Math.max(0, Date.now() - started),
        ],
      );
    } catch (error) {
      this.log.warn('intelligence.record_failed', {
        event: 'intelligence.record_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

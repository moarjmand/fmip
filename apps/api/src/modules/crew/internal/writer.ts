import { Injectable } from '@nestjs/common';
import { setTimeout as wait } from 'node:timers/promises';
import { IntelligenceService } from '../../intelligence/intelligence.service';
import type { CrewWords } from './journal-store';
import type { Persona } from './persona';
import { CREW_PROMPT_VERSION, type CrewPlace, crewPrompt } from './prompt';
import { mayAskModel, mayBeHeard, SECONDS_BETWEEN_CALLS } from './rules';
import { checkWords, type WordsRefusal } from './words';
import { CrewWordsStore } from './words-store';

/** What one of the crew has to say, before it has words. */
export interface ToSay {
  /** Its name on the list, for what it said before. */
  name: string;
  persona: Persona;
  place: CrewPlace;
  /** The most characters the place takes. */
  max: number;
  /** What we hold, a line each: the only figures and names it may use. */
  facts: readonly string[];
  /** What was written there, oldest first, with who wrote it. */
  talk?: readonly { author_id: string; name: string; text: string }[];
}

export type Written = { ok: true; words: CrewWords } | { ok: false; reason: string };

/** Once more with the reason, and then the act goes without words or not at all. */
const TRIES = 2;

/** Why the last line was dropped, for the second try. */
const AGAIN: Record<WordsRefusal, string> = {
  empty: 'it was empty',
  too_long: 'it was too long',
  wrong_language: 'it was not in the right language',
  figure_not_given: 'it had a number that is not in the facts',
  name_not_given: 'it had a name that is not in the facts',
  betting: 'it spoke of betting',
  claims_a_life: 'it claimed to have seen, been or lived something',
  beyond_our_facts: 'it spoke of injuries, bans or referees',
  insult: 'it was insulting',
  harmful: 'it spoke of harm or of sex',
  asks_for_private: 'it asked for something private or for a talk elsewhere',
  link_or_address: 'it had a link, a number to call or a handle',
  speaks_as_a_tool: 'it spoke about being asked to write',
  repeats_itself: 'it was close to something already said',
};

/**
 * The only place where the crew's words are made (T-2456, D-658 points 5, 6):
 * whose lines the model may read, how often it is asked, and the gate a line
 * passes are all here, so that no act can go round them.
 */
@Injectable()
export class CrewWriter {
  constructor(
    private readonly intelligence: IntelligenceService,
    private readonly store: CrewWordsStore,
  ) {}

  /** The pause between two calls; a spec makes it short. */
  pause = (seconds: number): Promise<void> => wait(seconds * 1000).then(() => undefined);

  async write(what: ToSay): Promise<Written> {
    if (this.intelligence.describe().absent) return { ok: false, reason: 'no_model' };
    const { crew, contact } = await this.store.heard();
    const talk = mayBeHeard(what.talk ?? [], crew, contact).map((line) => ({
      who: line.author_id,
      name: line.name,
      robot: crew.has(line.author_id),
      text: line.text,
    }));
    const asked = crewPrompt({
      voice: what.persona,
      place: what.place,
      max: what.max,
      facts: what.facts,
      talk,
    });
    const lately = await this.store.lately(what.name);

    let tokensIn = 0;
    let tokensOut = 0;
    let dropped: WordsRefusal | null = null;
    for (let tried = 0; tried < TRIES; tried += 1) {
      const no = await this.mayAsk();
      if (no !== null) return { ok: false, reason: no };
      const answer = await this.intelligence.complete({
        purpose: 'crew',
        system: asked.system,
        prompt:
          dropped === null
            ? asked.prompt
            : `${asked.prompt}\n\nYour last text was not used: ${AGAIN[dropped]}. Write another.`,
        maxTokens: asked.maxTokens,
        // Nobody waits for this, and the free plan's answer is for `/ask` first.
        retryWhenBusy: false,
      });
      if (answer.outcome !== 'completed')
        return { ok: false, reason: answer.outcome === 'absent' ? 'no_model' : 'model_failed' };
      const { completion } = answer;
      tokensIn += completion.input_tokens;
      tokensOut += completion.output_tokens;
      const verdict: ReturnType<typeof checkWords> =
        completion.stop === 'end_turn'
          ? checkWords(completion.text, {
              language: what.persona.language,
              max: what.max,
              source: asked.source,
              lately,
            })
          : { ok: false, reason: completion.stop === 'max_tokens' ? 'too_long' : 'empty' };
      if (verdict.ok)
        return {
          ok: true,
          words: {
            said: verdict.text,
            model: completion.model,
            prompt_version: CREW_PROMPT_VERSION,
            tokens_in: tokensIn,
            tokens_out: tokensOut,
          },
        };
      dropped = verdict.reason;
    }
    return { ok: false, reason: `words_${dropped ?? 'empty'}` };
  }

  /** Waits out the pause between two calls; any other ceiling is the answer. */
  private async mayAsk(): Promise<string | null> {
    const use = await this.store.modelUse();
    const no = mayAskModel(use);
    if (no !== 'too_soon') return no;
    await this.pause(SECONDS_BETWEEN_CALLS - (use.since ?? 0));
    return null;
  }
}

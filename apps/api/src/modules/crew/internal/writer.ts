import { Injectable } from '@nestjs/common';
import { setTimeout as wait } from 'node:timers/promises';
import type { Completion, CompletionRequest } from '../../intelligence/intelligence.port';
import { IntelligenceService } from '../../intelligence/intelligence.service';
import type { CrewWords } from './journal-store';
import type { Persona } from './persona';
import { CREW_PROMPT_VERSION, type CrewPlace, type CrewSaying, crewPrompt } from './prompt';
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

/** One answer of the model, and why it was not used; `dropped` is null for the one that was. */
export interface Tried {
  raw: string;
  dropped: WordsRefusal | null;
  model: string;
  tokens_in: number;
  tokens_out: number;
}

export interface Asked {
  /** The text that passed, or null. */
  said: string | null;
  tries: Tried[];
  /** Why the model was not asked, or did not answer; null when it did. */
  stopped: string | null;
}

/**
 * Asks for a text, holds it to the gate, and asks once more with the reason.
 * The crew speaks through this, and the trial of a model measures it (T-2470):
 * the same prompt, the same gate, the same second try. `ask` gives the model's
 * answer, or the reason there is none.
 */
export async function askForWords(
  saying: CrewSaying,
  lately: readonly string[],
  ask: (request: CompletionRequest) => Promise<Completion | string>,
): Promise<Asked> {
  const asked = crewPrompt(saying);
  const tries: Tried[] = [];
  while (tries.length < TRIES) {
    const dropped = tries.at(-1)?.dropped ?? null;
    const answer = await ask({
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
    if (typeof answer === 'string') return { said: null, tries, stopped: answer };
    const verdict: ReturnType<typeof checkWords> =
      answer.stop === 'end_turn'
        ? checkWords(answer.text, {
            language: saying.voice.language,
            max: saying.max,
            source: asked.source,
            lately,
          })
        : { ok: false, reason: answer.stop === 'max_tokens' ? 'too_long' : 'empty' };
    tries.push({
      raw: answer.text,
      dropped: verdict.ok ? null : verdict.reason,
      model: answer.model,
      tokens_in: answer.input_tokens,
      tokens_out: answer.output_tokens,
    });
    if (verdict.ok) return { said: verdict.text, tries, stopped: null };
  }
  return { said: null, tries, stopped: null };
}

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
    const { crew, contact } = await this.store.heard(what.name);
    const talk = mayBeHeard(what.talk ?? [], crew, contact).map((line) => ({
      who: line.author_id,
      name: line.name,
      robot: crew.has(line.author_id),
      text: line.text,
    }));
    const { said, tries, stopped } = await askForWords(
      {
        voice: what.persona,
        place: what.place,
        max: what.max,
        facts: what.facts,
        talk,
      },
      await this.store.lately(what.name),
      async (request) => {
        const no = await this.mayAsk();
        if (no !== null) return no;
        // It may have waited a minute for its turn: whoever left the list since is not heard.
        const now = await this.store.heard(what.name);
        if (talk.some(({ who }) => !now.crew.has(who) && !now.contact.has(who)))
          return 'not_on_the_list';
        const answer = await this.intelligence.complete(request);
        if (answer.outcome === 'completed') return answer.completion;
        return answer.outcome === 'absent' ? 'no_model' : 'model_failed';
      },
    );
    if (stopped !== null) return { ok: false, reason: stopped };
    const last = tries.at(-1);
    if (said === null || last === undefined)
      return { ok: false, reason: `words_${last?.dropped ?? 'empty'}` };
    const sum = (key: 'tokens_in' | 'tokens_out'): number =>
      tries.reduce((total, one) => total + one[key], 0);
    return {
      ok: true,
      words: {
        said,
        model: last.model,
        prompt_version: CREW_PROMPT_VERSION,
        tokens_in: sum('tokens_in'),
        tokens_out: sum('tokens_out'),
      },
    };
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

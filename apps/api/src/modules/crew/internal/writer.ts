import { Injectable } from '@nestjs/common';
import type { Completion, CompletionRequest } from '../../intelligence/intelligence.port';
import { IntelligenceService } from '../../intelligence/intelligence.service';
import type { CrewWords } from './journal-store';
import type { Persona } from './persona';
import { CREW_PROMPT_VERSION, type CrewPlace, type CrewSaying, crewPrompt } from './prompt';
import { mayAskModel, mayBeHeard } from './rules';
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

/**
 * The model has been asked in this minute already. Thrown and not returned: who
 * wants to speak waits its turn and then reads again what it speaks about.
 */
export class NotYetError extends Error {}

/** What was read this long ago is no longer said: a goal may have fallen since. */
const FRESH_MS = 30_000;

/** Once more with the reason, and then the act goes without words or not at all. */
const TRIES = 2;

/** Why the last line was dropped, for the second try. */
const AGAIN: Record<WordsRefusal, string> = {
  empty: 'it was empty',
  too_long: 'it was too long',
  wrong_language: 'it was not in the right language',
  figure_not_given:
    'it had a number that is not in the facts, or gave one to a thing or a side it does not belong to',
  name_not_given: 'it had a name that is not in the facts',
  betting: 'it spoke of betting',
  claims_a_life: 'it claimed to have seen, been or lived something',
  beyond_our_facts:
    'it spoke of injuries, bans, referees or how a side plays, which the facts do not tell',
  insult: 'it was insulting',
  harmful: 'it spoke of harm or of sex',
  asks_for_private: 'it asked for something private or for a talk elsewhere',
  link_or_address: 'it had a link, a number to call or a handle',
  speaks_as_a_tool: 'it was a list, or spoke about being asked to write',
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
            itself: asked.itself,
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

  /** Whether a text may begin now, or what else there is to say about it. */
  async itsTurn(): Promise<boolean> {
    return mayAskModel(await this.store.modelUse()) !== 'too_soon';
  }

  /** The words, or why there are none; throws `NotYetError` before anything is asked. */
  async write(what: ToSay): Promise<Written> {
    if (this.intelligence.describe().absent) return { ok: false, reason: 'no_model' };
    const since = Date.now();
    let calls = 0;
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
        const no = mayAskModel(await this.store.modelUse(), calls);
        if (no === 'too_soon' && calls === 0) throw new NotYetError();
        if (no !== null) return no;
        calls += 1;
        const answer = await this.intelligence.complete(request);
        // One that took its time speaks of a match as it was.
        if (Date.now() - since > FRESH_MS) return 'model_failed';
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
}

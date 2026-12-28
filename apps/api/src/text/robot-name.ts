/**
 * Whether a member's name begins as the names of the site's robots do
 * (T-2364, D-646): "Agent …" and «ربات …», `agent-…` in a username. A robot is
 * told from a person by its label; this keeps a person from taking the name.
 *
 * The first word is read as an eye reads it: without invisible characters and
 * marks, in one width and case, and with the letters of other alphabets that
 * look like ours put back. An invisible character may join two words or part
 * them, and so may a capital ("AgentForm", "AgeNT Form"), so the name is read
 * both ways. What only begins alike is free: Agenta, Agentur, رباتی.
 */

/** The sentence a form shows beside the field. */
export const NAME_IS_KEPT = 'names that begin with this word are kept; choose another';

const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;
/** Letters drawn like the ones of "agent" and «ربات», by the letter they pass for. */
const DRAWN_ALIKE: Record<string, string> = {
  a: 'аαɑᴀ',
  g: 'ɡɢցԍ',
  e: 'еεєҽᴇ',
  n: 'ոռηνɴᴎ',
  t: 'тτᴛ',
  ر: 'ڕړ',
  ب: 'ٮ',
  ا: 'ٱ',
  ت: 'ټٺ',
};
const LETTER = new Map(
  Object.entries(DRAWN_ALIKE).flatMap(([letter, alike]) =>
    [...alike].map((other): [string, string] => [other, letter]),
  ),
);
// «ربات» has a second spelling, «روبات».
const KEPT = /^[^\p{L}\p{N}]*(?:agent|رو?بات)(?!\p{L})/u;

const plain = (text: string): string =>
  [
    ...text
      .normalize('NFKD')
      // Marks, and the stroke that only stretches an Arabic word.
      .replace(/[\p{M}\u0640]/gu, '')
      .toLowerCase(),
  ]
    .map((letter) => LETTER.get(letter) ?? letter)
    .join('');

export function isRobotName(name: string): boolean {
  return ['', ' '].some((gap) => {
    const read = name.replace(INVISIBLE, gap);
    return KEPT.test(plain(read)) || KEPT.test(plain(read.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')));
  });
}

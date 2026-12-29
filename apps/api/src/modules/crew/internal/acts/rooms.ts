import {
  isCrewMember,
  type ConversationPage,
  type Message,
  type SendMessageResponse,
  type TeamPage,
} from '@fmip/contracts';
import type { CrewAct, Known, Moment } from '../moment';
import { languageOf } from '../persona';
import type { ToSay } from '../writer';

/** What the acts in groups and in private messages share (T-2459, T-2460, D-658). */

/** A message is a line, not a letter. */
export const MESSAGE = 240;

/** The username of this one. */
export const me = (moment: Moment): string => `agent-crew-${moment.name}`;

/** A club's name as this one's readers call it. */
export async function nameOfTeam(moment: Moment, id: string): Promise<string> {
  const { team } = await moment.see<TeamPage>({
    route: 'GET /teams/:id',
    params: { id },
    query: { locale: moment.persona.language },
  });
  return team.localised_name ?? team.name;
}

const ROOM = 'GET /me/conversations/:id';

export interface Room {
  page: ConversationPage;
  /** What stands, newest first. */
  lines: Message[];
  /** Everything that was written, newest first, with what was taken down: that gives nobody another turn. */
  all: Message[];
  known: Map<string, Known>;
}

/** One conversation this member is in, with who is who in it. */
export async function roomOf(moment: Moment, id: string): Promise<Room> {
  const page = await moment.see<ConversationPage>({
    route: ROOM,
    params: { id },
    query: { locale: moment.persona.language },
  });
  const all = [...page.messages].sort((a, b) => b.seq - a.seq);
  const lines = all.filter((message) => message.removed === null && message.body !== null);
  const names = [...new Set([...lines.map((line) => line.author), ...namesOf(page)])];
  return { page, lines, all, known: await moment.know(names) };
}

const namesOf = (page: ConversationPage): string[] =>
  page.conversation.members.map((member) => member.username);

/** The last lines for the model, oldest first, with who wrote each. */
export function talkOf({ page, lines, known }: Room): NonNullable<ToSay['talk']> {
  const names = new Map(
    page.conversation.members.map((member) => [member.username, member.display_name]),
  );
  return lines
    .slice(0, 6)
    .reverse()
    .flatMap((line) => {
      const author = known.get(line.author);
      return author === undefined
        ? []
        : [
            {
              author_id: author.id,
              name: names.get(line.author) ?? line.author,
              text: line.body ?? '',
            },
          ];
    });
}

export const voicesOf = ({ all }: Room): ('crew' | 'person')[] =>
  all.map((line) => (isCrewMember(line.author) ? 'crew' : 'person'));

/** A person is answered in the language they wrote, so by one of the crew that writes it. */
export function otherTongue(moment: Moment, body: string | null): 'another_language' | null {
  const spoken = languageOf(body ?? '');
  return spoken === null || spoken === moment.persona.language ? null : 'another_language';
}

/** One message, and a second look for it in the room. */
export const message = (moment: Moment, id: string, said: string): Omit<CrewAct, 'words'> => ({
  request: { route: 'POST /me/conversations/:id/messages', params: { id }, body: { body: said } },
  expects: ['rate_limited'],
  made: (body) => ({ message: (body as SendMessageResponse).message.id }),
  look: async (made) =>
    (await roomOf(moment, id)).lines.some(
      (line) => line.id === made?.['message'] && line.body === said,
    ),
});

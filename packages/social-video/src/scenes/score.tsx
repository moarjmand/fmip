import type { ReactElement, ReactNode } from 'react';
import type { Sides } from '../colours.ts';
import type { ClipLocale, ClipTeam } from '../props.ts';
import { pick } from '../text.ts';
import { TeamMark, column, faceOf, row } from './kit.tsx';

/**
 * The score scene, shared by every format with a match in it (T-1935): the
 * two teams, each a mark over its name, and between them whatever the format
 * puts there (the "v" of a preview, the score of a result). Drawn at its
 * natural size, 936 wide; a composition places and scales it.
 */

export const SCORE_SCENE = { width: 936, mark: 300, side: 400 } as const;

/** A name's size by its length, so two lines hold the longest club. */
const nameSize = (name: string): number => {
  const longest = Math.max(...name.split(/\s+/).map((word) => Array.from(word).length));
  return Array.from(name).length <= 10 ? 64 : longest <= 12 ? 54 : 44;
};
const NAME_LINES = 2;
const NAME_LINE_HEIGHT = 1.15;
/** The block a name is given, whatever its length: the scene never changes height. */
const NAME_BLOCK = Math.ceil(64 * NAME_LINE_HEIGHT * NAME_LINES);
/** From the scene's top to the foot of the names. */
export const SCORE_SCENE_HEIGHT = SCORE_SCENE.mark + 28 + NAME_BLOCK;

function Side({
  team,
  paint,
  locale,
}: {
  team: ClipTeam;
  paint: Sides['home'];
  locale: ClipLocale;
}): ReactElement {
  const name = pick(team.name, locale);
  return (
    <div style={column({ inlineSize: SCORE_SCENE.side, alignItems: 'center', gap: 28 })}>
      <TeamMark team={team} paint={paint} size={SCORE_SCENE.mark} />
      <div
        style={{
          inlineSize: SCORE_SCENE.side,
          blockSize: NAME_BLOCK,
          textAlign: 'center',
          fontFamily: faceOf(locale),
          fontSize: nameSize(name),
          fontWeight: 800,
          lineHeight: NAME_LINE_HEIGHT,
        }}
      >
        {name}
      </div>
    </div>
  );
}

export function ScoreScene({
  home,
  away,
  sides,
  locale,
  centre,
}: {
  home: ClipTeam;
  away: ClipTeam;
  sides: Sides;
  locale: ClipLocale;
  /** What stands between the marks, centred on them. */
  centre: ReactNode;
}): ReactElement {
  return (
    <div
      style={row({
        position: 'relative',
        inlineSize: SCORE_SCENE.width,
        justifyContent: 'space-between',
      })}
    >
      <Side team={home} paint={sides.home} locale={locale} />
      <Side team={away} paint={sides.away} locale={locale} />
      <div
        style={row({
          position: 'absolute',
          insetInline: 0,
          insetBlockStart: 0,
          blockSize: SCORE_SCENE.mark,
          alignItems: 'center',
          justifyContent: 'center',
        })}
      >
        {centre}
      </div>
    </div>
  );
}

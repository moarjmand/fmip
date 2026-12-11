/**
 * Whether a stored clip's video is still there, and what it is called
 * (T-2085). YouTube's public oEmbed endpoint answers without a key: 200 with
 * the video's own title for a video anyone can open, 401 for one whose owner
 * turned embedding off (it still opens; we only link), 404 for a removed one,
 * 400 for an address that names no video, 403 for a private or removed one --
 * told apart by the video's thumbnail, which a removed video no longer has.
 * Anything else (a refusal, a timeout, no route to YouTube) is `unknown`, and
 * an unknown link is never hidden.
 *
 * The title matters because the feed's own title is often its label
 * ("Pro League: Al-Faisaly vs Al-Nassr"), while the video's says what it is
 * ("... 0-2 ...", "[REPLAY] OM LIVE MATCH", "THE DERBY DEBRIEF").
 */

/** One GET: its status, and its body's JSON when it is JSON. Rejects on a network failure. */
export type LinkFetch = (url: string) => Promise<{ status: number; json?: unknown }>;

export type LinkAnswer =
  { state: 'available'; title: string | null } | { state: 'gone' } | { state: 'unknown' };

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * The video id of a YouTube address: `{ id }` when it names one, `{ id: null }`
 * when it is a YouTube address that names no well-formed video, and null when
 * it is not YouTube's (never asked about).
 */
export function youtubeVideo(url: string): { id: string | null } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^(?:www|m)\./, '');
  let id: string | null;
  if (host === 'youtu.be') {
    id = parsed.pathname.split('/')[1] ?? null;
  } else if (host === 'youtube.com') {
    const [, first, second] = parsed.pathname.split('/');
    id =
      first === 'watch'
        ? parsed.searchParams.get('v')
        : first === 'embed' || first === 'shorts' || first === 'live' || first === 'v'
          ? (second ?? null)
          : null;
  } else {
    return null;
  }
  return { id: id !== null && YOUTUBE_ID.test(id) ? id : null };
}

const titleOf = (json: unknown): string | null => {
  const title = (json as { title?: unknown } | null | undefined)?.title;
  return typeof title === 'string' && title.trim() !== '' ? title.trim() : null;
};

export async function checkLink(url: string, fetch: LinkFetch): Promise<LinkAnswer> {
  const video = youtubeVideo(url);
  if (video === null) return { state: 'unknown' };
  if (video.id === null) return { state: 'gone' };
  const watch = `https://www.youtube.com/watch?v=${video.id}`;
  let answer: { status: number; json?: unknown };
  try {
    answer = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`,
    );
  } catch {
    return { state: 'unknown' };
  }
  if (answer.status === 200) return { state: 'available', title: titleOf(answer.json) };
  if (answer.status === 401) return { state: 'available', title: null };
  if (answer.status === 404 || answer.status === 400) return { state: 'gone' };
  if (answer.status !== 403) return { state: 'unknown' };
  try {
    const thumbnail = await fetch(`https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`);
    return thumbnail.status === 404 ? { state: 'gone' } : { state: 'unknown' };
  } catch {
    return { state: 'unknown' };
  }
}

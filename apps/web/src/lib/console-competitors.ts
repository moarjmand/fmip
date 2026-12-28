// Server-side only, like console-api.ts, whose calls these are.
import type {
  CompetitorComparisonsResponse,
  CompetitorNotesResponse,
  CompetitorPageResponse,
  CompetitorPicturesResponse,
  CompetitorsResponse,
} from '@fmip/contracts';
import { cache } from 'react';
import { type ConsoleResult, consoleCall } from './console-api';

/** What the page of competitors reads (T-2376, D-620). */
export const consoleCompetitors = cache((): Promise<ConsoleResult<CompetitorsResponse>> =>
  consoleCall('competitors'),
);

export const consoleCompetitorPage = (id: string): Promise<ConsoleResult<CompetitorPageResponse>> =>
  consoleCall(`competitor-pages/${encodeURIComponent(id)}`);

export const consoleCompetitorPictures = (
  ids: readonly string[],
): Promise<ConsoleResult<CompetitorPicturesResponse>> =>
  consoleCall(`competitor-pictures?ids=${ids.join(',')}`);

export const consoleCompetitorNotes = (): Promise<ConsoleResult<CompetitorNotesResponse>> =>
  consoleCall('competitor-notes');

export const consoleCompetitorComparisons = (): Promise<
  ConsoleResult<CompetitorComparisonsResponse>
> => consoleCall('competitor-comparisons');

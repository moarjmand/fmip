// Server-side only, like console-api.ts, whose calls these are.
import type { PracticeResponse, PracticeRun, PracticeRunsResponse } from '@fmip/contracts';
import { cache } from 'react';
import { type ConsoleResult, consoleCall } from './console-api';

/** What the practice page of the forecast model reads (T-2504, T-2505, D-662). */
export const consolePractice = cache((): Promise<ConsoleResult<PracticeResponse>> =>
  consoleCall('practice'),
);

export const consolePracticeRuns = (before: number): Promise<ConsoleResult<PracticeRunsResponse>> =>
  consoleCall(`practice/runs?before=${String(before)}`);

export const consolePracticeRun = cache((id: string): Promise<ConsoleResult<PracticeRun>> =>
  consoleCall(`practice/runs/${encodeURIComponent(id)}`),
);

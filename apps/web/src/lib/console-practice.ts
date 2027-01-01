// Server-side only, like console-api.ts, whose calls these are.
import type { PracticeResponse } from '@fmip/contracts';
import { type ConsoleResult, consoleCall } from './console-api';

/** What the practice page of the forecast model reads (T-2504, D-662). */
export const consolePractice = (): Promise<ConsoleResult<PracticeResponse>> =>
  consoleCall('practice');

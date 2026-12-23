import { Injectable } from '@nestjs/common';

/**
 * Since when the provider behind the scores has refused every request, as this
 * process heard it (T-2198, D-534). Ingestion connects its reading at start;
 * unconnected, or while the provider serves, the answer is null and every page
 * reads as it always did.
 */
@Injectable()
export class FeedStateService {
  private read: () => Date | null = () => null;

  connect(read: () => Date | null): void {
    this.read = read;
  }

  refusedSince(): Date | null {
    return this.read();
  }
}

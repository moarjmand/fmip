import { Module } from '@nestjs/common';
import { UploadsAtOnce } from './at-once';
import { ImageBodyParser } from './body';

/**
 * What the picture upload routes share (T-2370), imported by every module with
 * one: the one body parser, and the one count of uploads on their way, two a
 * person and four in all (T-2412).
 */
@Module({
  providers: [
    ImageBodyParser,
    { provide: UploadsAtOnce, useFactory: () => new UploadsAtOnce(2, 4) },
  ],
  exports: [UploadsAtOnce],
})
export class PicturesModule {}

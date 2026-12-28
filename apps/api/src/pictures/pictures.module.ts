import { Module } from '@nestjs/common';
import { ImageBodyParser } from './body';

/** The one body parser of the picture upload routes (T-2370): imported by every module with one. */
@Module({ providers: [ImageBodyParser] })
export class PicturesModule {}

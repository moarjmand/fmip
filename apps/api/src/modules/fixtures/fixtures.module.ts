import { Module } from '@nestjs/common';
import { FeedStateModule } from '../feed-state/feed-state.module';
import { IdentityModule } from '../identity/identity.module';
import { MediaModule } from '../media/media.module';
import { ProfileModule } from '../profile/profile.module';
import { FixtureNoteController } from './fixture-note.controller';
import { FixturesService } from './fixtures.service';
import { FixtureChangeFeed } from './internal/change-feed';
import { PostgresFixtureNoteStore } from './internal/fixture-note-store';
import { PostgresKeyPlayersStore } from './internal/key-players-store';
import { PostgresMatchCentreStore } from './internal/match-centre-store';
import { PostgresScoresStore } from './internal/scores-store';
import { MatchCentreController } from './match-centre.controller';
import { ScoresController } from './scores.controller';
import { LocalisedNamesModule } from '../localised-names/localised-names.module';
import { STREAM_OPTIONS, StreamController, streamOptionsFromEnv } from './stream.controller';

/**
 * The fixtures boundary (02-architecture.md): matches, incidents, lineups,
 * statistics and coverage. Its read side: the scores list (T-030), the match
 * centre (T-033) and the SSE gateway that pushes both (T-032); and an
 * editor's sourced notes on a match (T-1987, D-473), written in the console
 * and carried by the match centre.
 */
@Module({
  imports: [FeedStateModule, IdentityModule, ProfileModule, LocalisedNamesModule, MediaModule],
  controllers: [ScoresController, MatchCentreController, StreamController, FixtureNoteController],
  providers: [
    FixturesService,
    PostgresScoresStore,
    PostgresMatchCentreStore,
    PostgresKeyPlayersStore,
    PostgresFixtureNoteStore,
    FixtureChangeFeed,
    // Provided here so a test can override the timings; `SSE_MAX_CLIENTS` is
    // read at boot and a value that is not a whole number stops it (T-2045).
    { provide: STREAM_OPTIONS, useFactory: () => streamOptionsFromEnv(process.env) },
  ],
  // "A fixture moved" is a fact this boundary owns and others legitimately
  // need: the chat gateway refreshes a shared card from it (T-232) through
  // `FixturesService.onFixtureMoved`; the feed itself stays internal (T-2166).
  exports: [FixturesService],
})
export class FixturesModule {}

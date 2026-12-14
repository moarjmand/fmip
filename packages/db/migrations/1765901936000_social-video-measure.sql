-- Up Migration

-- ---------------------------------------------------------------------------
-- What each clip's render cost (T-2146, D-522): the worker's own measure of
-- its container -- wall time, CPU time, peak memory -- beside the result it
-- already answers. Null for a clip rendered before T-2146, or by a worker that
-- does not send it: the console says "not measured", never zero (rule 3).
-- The guard of D-454's migration does not name the column, so it is set once,
-- with the rest of the outcome, when the clip turns `rendered`.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

ALTER TABLE social_video ADD COLUMN measure jsonb;

ALTER TABLE social_video ADD CONSTRAINT social_video_measure_shape CHECK (
  measure IS NULL OR (
    jsonb_typeof(measure) = 'object'
    AND jsonb_typeof(measure -> 'render_ms') = 'number'
    AND jsonb_typeof(measure -> 'cpu_ms') IN ('number', 'null')
    AND jsonb_typeof(measure -> 'peak_memory_bytes') IN ('number', 'null')
  )
);

COMMENT ON COLUMN social_video.measure IS
  'The render''s cost as the worker measured its container (T-2146): render_ms, cpu_ms, peak_memory_bytes; null before T-2146.';

-- Down Migration

ALTER TABLE social_video DROP CONSTRAINT social_video_measure_shape;
ALTER TABLE social_video DROP COLUMN measure;

-- Up Migration
-- T-2274 (D-566): what the server uses, one row a minute, kept 90 days.
--
-- Until now the machine's memory, processor and disk were read only when
-- somebody ran the ops snapshot, so "since when" had no answer. The API writes
-- one row a minute; a column is NULL when its figure could not be read, never
-- zero (rule 3). `at` is the minute, so two API processes during a rollout
-- write one row between them.

SET LOCAL lock_timeout = '5s';

CREATE TABLE server_sample (
  at                    timestamptz PRIMARY KEY CHECK (at = date_trunc('minute', at)),
  cpu_percent           real CHECK (cpu_percent BETWEEN 0 AND 100),
  cpu_steal_percent     real CHECK (cpu_steal_percent BETWEEN 0 AND 100),
  load_1m               real CHECK (load_1m >= 0),
  memory_used           bigint CHECK (memory_used >= 0),
  memory_total          bigint CHECK (memory_total > 0),
  swap_used             bigint CHECK (swap_used >= 0),
  swap_total            bigint CHECK (swap_total >= 0),
  disk_used             bigint CHECK (disk_used >= 0),
  disk_total            bigint CHECK (disk_total > 0),
  disk_read_per_second  bigint CHECK (disk_read_per_second >= 0),
  disk_write_per_second bigint CHECK (disk_write_per_second >= 0),
  io_wait_percent       real CHECK (io_wait_percent BETWEEN 0 AND 100),
  api_memory_used       bigint CHECK (api_memory_used >= 0),
  api_memory_total      bigint CHECK (api_memory_total > 0),
  database_bytes        bigint CHECK (database_bytes >= 0),
  database_connections  integer CHECK (database_connections >= 0),
  redis_bytes           bigint CHECK (redis_bytes >= 0),
  api_answers           integer CHECK (api_answers >= 0),
  api_errors            integer CHECK (api_errors >= 0)
);

COMMENT ON TABLE server_sample IS
  'One reading a minute of the server and its services, for the agents console''s server page and the watchdog (T-2274, D-566). NULL: the figure could not be read. Pruned after 90 days by its own writer.';

-- Down Migration
DROP TABLE IF EXISTS server_sample;

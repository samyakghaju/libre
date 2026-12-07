-- Each driver's place on each board, kept as laps change (cloudflare/api/board.ts `listLaps`). A board read used to rank
-- every lap stored on the board (ROW_NUMBER over the laps, each driver's fastest first) once per request: three times
-- for a driver's own page, about ten thousand rows read a request and three quarters of the database's reads. With
-- the board's order kept in an index, a page reads its own rows, and a driver's place the places ahead of theirs.
--
-- board_best: one row per driver per board (circuit, car, revision, event): their first lap in the board's order
-- (time, then the earlier lap, then the row id), which is the row the board shows for them. Unnarrowed boards only:
-- a board narrowed to a class (assists, realism, surface) and the all-cars board still rank the laps.
-- board_counts: the drivers on each board, which also says which revisions of a car have laps.
--
-- Kept by triggers, so every write to `laps` (uploads, admin deletions, a lapsed name's laps going, renames) keeps
-- them right without the code that writes having to know: an insert puts the lap in if it is the driver's first in
-- the order; a delete of the lap there puts the driver's next one in (or takes the driver off); an update of a lap's
-- board, driver or time does both.

CREATE TABLE board_best (
  track_id TEXT NOT NULL,
  vehicle TEXT NOT NULL,
  physics INTEGER NOT NULL,
  event TEXT NOT NULL,
  name_key TEXT NOT NULL,
  lap_id TEXT NOT NULL,
  lap_time_ms REAL NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (track_id, vehicle, physics, event, name_key)
);
-- The board's order: a page is a range of it, a driver's place the count before their row
CREATE INDEX board_best_order ON board_best (track_id, vehicle, physics, event, lap_time_ms, created_at, lap_id);

CREATE TABLE board_counts (
  track_id TEXT NOT NULL,
  vehicle TEXT NOT NULL,
  physics INTEGER NOT NULL,
  event TEXT NOT NULL,
  drivers INTEGER NOT NULL,
  PRIMARY KEY (track_id, vehicle, event, physics)
);

-- The boards as they stand
INSERT INTO board_best (track_id, vehicle, physics, event, name_key, lap_id, lap_time_ms, created_at)
SELECT track_id, vehicle, physics, event, name_key, id, lap_time_ms, created_at
FROM (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY track_id, vehicle, physics, event, name_key ORDER BY lap_time_ms, created_at, id) AS rn
  FROM laps
)
WHERE rn = 1;

INSERT INTO board_counts (track_id, vehicle, physics, event, drivers)
SELECT track_id, vehicle, physics, event, COUNT(*) FROM board_best GROUP BY track_id, vehicle, physics, event;

-- A new lap goes in when it comes before the driver's row in the board's order
CREATE TRIGGER board_best_insert AFTER INSERT ON laps
BEGIN
  INSERT INTO board_best (track_id, vehicle, physics, event, name_key, lap_id, lap_time_ms, created_at)
  VALUES (NEW.track_id, NEW.vehicle, NEW.physics, NEW.event, NEW.name_key, NEW.id, NEW.lap_time_ms, NEW.created_at)
  ON CONFLICT (track_id, vehicle, physics, event, name_key) DO UPDATE
    SET lap_id = excluded.lap_id, lap_time_ms = excluded.lap_time_ms, created_at = excluded.created_at
    WHERE (excluded.lap_time_ms, excluded.created_at, excluded.lap_id) < (board_best.lap_time_ms, board_best.created_at, board_best.lap_id);
END;

-- The driver's row going: their next lap on the board takes its place, or they leave the board
CREATE TRIGGER board_best_delete AFTER DELETE ON laps
BEGIN
  DELETE FROM board_best
  WHERE track_id = OLD.track_id AND vehicle = OLD.vehicle AND physics = OLD.physics AND event = OLD.event
    AND name_key = OLD.name_key AND lap_id = OLD.id;
  INSERT INTO board_best (track_id, vehicle, physics, event, name_key, lap_id, lap_time_ms, created_at)
  SELECT * FROM (
    SELECT track_id, vehicle, physics, event, name_key, id, lap_time_ms, created_at FROM laps
    WHERE track_id = OLD.track_id AND vehicle = OLD.vehicle AND physics = OLD.physics AND event = OLD.event
      AND name_key = OLD.name_key
    ORDER BY lap_time_ms, created_at, id
    LIMIT 1
  ) WHERE true
  ON CONFLICT (track_id, vehicle, physics, event, name_key) DO NOTHING;
END;

-- A lap moved to another driver (a rename) or board: gone from where it was, in where it is now
CREATE TRIGGER board_best_update AFTER UPDATE OF id, track_id, vehicle, physics, event, name_key, lap_time_ms, created_at ON laps
BEGIN
  DELETE FROM board_best
  WHERE track_id = OLD.track_id AND vehicle = OLD.vehicle AND physics = OLD.physics AND event = OLD.event
    AND name_key = OLD.name_key AND lap_id = OLD.id;
  INSERT INTO board_best (track_id, vehicle, physics, event, name_key, lap_id, lap_time_ms, created_at)
  SELECT * FROM (
    SELECT track_id, vehicle, physics, event, name_key, id, lap_time_ms, created_at FROM laps
    WHERE track_id = OLD.track_id AND vehicle = OLD.vehicle AND physics = OLD.physics AND event = OLD.event
      AND name_key = OLD.name_key
    ORDER BY lap_time_ms, created_at, id
    LIMIT 1
  ) WHERE true
  ON CONFLICT (track_id, vehicle, physics, event, name_key) DO NOTHING;
  INSERT INTO board_best (track_id, vehicle, physics, event, name_key, lap_id, lap_time_ms, created_at)
  VALUES (NEW.track_id, NEW.vehicle, NEW.physics, NEW.event, NEW.name_key, NEW.id, NEW.lap_time_ms, NEW.created_at)
  ON CONFLICT (track_id, vehicle, physics, event, name_key) DO UPDATE
    SET lap_id = excluded.lap_id, lap_time_ms = excluded.lap_time_ms, created_at = excluded.created_at
    WHERE (excluded.lap_time_ms, excluded.created_at, excluded.lap_id) < (board_best.lap_time_ms, board_best.created_at, board_best.lap_id);
END;

-- The drivers on a board: one more for each driver that comes onto it, one fewer for each that leaves
CREATE TRIGGER board_counts_add AFTER INSERT ON board_best
BEGIN
  INSERT INTO board_counts (track_id, vehicle, physics, event, drivers)
  VALUES (NEW.track_id, NEW.vehicle, NEW.physics, NEW.event, 1)
  ON CONFLICT (track_id, vehicle, event, physics) DO UPDATE SET drivers = drivers + 1;
END;

CREATE TRIGGER board_counts_drop AFTER DELETE ON board_best
BEGIN
  UPDATE board_counts SET drivers = drivers - 1
  WHERE track_id = OLD.track_id AND vehicle = OLD.vehicle AND physics = OLD.physics AND event = OLD.event;
END;

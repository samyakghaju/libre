-- Online race control in the open races (cloudflare/api/race.ts, src/lib/net/steward).
--
-- The safety rating (src/lib/net/safety-rating.ts): one row per driver, who is their player account
-- ('account:<id>') when their driver key is on one, else the key ('key:<SHA-256>'). Only drivers who proved their key
-- in the race (`identify`) are rated.
CREATE TABLE safety_ratings (
  identity TEXT PRIMARY KEY,
  sr REAL NOT NULL,
  races INTEGER NOT NULL DEFAULT 0,
  km REAL NOT NULL DEFAULT 0,
  close_km REAL NOT NULL DEFAULT 0,
  points REAL NOT NULL DEFAULT 0,
  updated_ms INTEGER NOT NULL
);

-- Each race's change to each rating, once per race and driver (a final result stored again changes nothing)
CREATE TABLE safety_races (
  race_id TEXT NOT NULL,
  identity TEXT NOT NULL,
  sr_before REAL NOT NULL,
  sr_after REAL NOT NULL,
  km REAL NOT NULL,
  close_km REAL NOT NULL,
  points REAL NOT NULL,
  finished_ms INTEGER NOT NULL,
  PRIMARY KEY (race_id, identity)
);
CREATE INDEX safety_races_identity ON safety_races (identity, finished_ms);

-- Race control's incidents, for the owner's review in /admin: what it judged, from what, and the call it made (or, while
-- it only logs, would have made). `data` is the incident as race-steward.ts keeps it, with both cars' states around it.
-- Kept two months.
CREATE TABLE steward_incidents (
  race_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  -- 'contact' | 'wrong_way' | 'blocking' | 'weaving'
  kind TEXT NOT NULL,
  at_s REAL NOT NULL,
  -- "<code> <name>" as the cars raced; `car_a` is the car further back in a contact
  car_a TEXT NOT NULL,
  car_b TEXT,
  fault TEXT,
  calls TEXT NOT NULL,
  -- 1: the calls were applied; 0: logged only
  applied INTEGER NOT NULL,
  data TEXT NOT NULL,
  created_ms INTEGER NOT NULL,
  -- The owner's mark after review: 'agree' | 'disagree'
  review TEXT,
  PRIMARY KEY (race_id, n)
);
CREATE INDEX steward_incidents_created ON steward_incidents (created_ms);

-- Players' reports of other drivers in online races (cloudflare/api/reports.ts), for the owner's review in /admin. The
-- clip of car states is on R2 (GHOSTS, reports/<id>.json); `reporter_key` is the reporter's driver key's SHA-256, for
-- the daily cap. Kept 30 days.
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  race_id TEXT NOT NULL,
  -- 'open' | 'room'
  race_kind TEXT NOT NULL,
  track_id TEXT NOT NULL DEFAULT '',
  reporter_name TEXT NOT NULL,
  reporter_code TEXT NOT NULL DEFAULT '',
  reporter_key TEXT NOT NULL,
  -- SHA-256 of the sender's address with the day: counts one address's reports that day, and is no use the next
  reporter_ip TEXT NOT NULL DEFAULT '',
  accused_name TEXT NOT NULL,
  accused_code TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  at_s REAL,
  -- 'open' | 'dismissed' | 'actioned'
  status TEXT NOT NULL,
  -- Safety rating taken off the accused when actioned (applied only to a proven name in an open race)
  sr_penalty REAL,
  created_ms INTEGER NOT NULL,
  resolved_ms INTEGER
);
CREATE INDEX reports_created ON reports (created_ms);
CREATE INDEX reports_reporter ON reports (reporter_key, created_ms);
CREATE INDEX reports_ip ON reports (reporter_ip, created_ms);

-- A disqualified car (also `dnf`, so standings that count finishes never count it)
ALTER TABLE race_cars ADD COLUMN dq INTEGER NOT NULL DEFAULT 0;

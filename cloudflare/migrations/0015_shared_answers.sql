-- Answers that read every lap on the boards and that many requests share (cloudflare/api/shared-answers.ts): the
-- contested track records and the weekly podiums behind the badges and the Hall of Fame (awards.ts). Each is worked
-- out once every few minutes for every player instead of once per request.
--
-- `body` is the answer's rows as JSON. `at` (ms since the epoch) is when they were worked out; a request that takes a
-- stale answer's refresh moves it forward a little, so the others keep answering from the stale rows meanwhile.
CREATE TABLE shared_answers (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  at INTEGER NOT NULL
);

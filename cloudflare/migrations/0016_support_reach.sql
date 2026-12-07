-- Where people press Donate, and supporters thanked by name (cloudflare/api/support.ts).

-- Presses of the game's own Donate and Support monthly buttons and links, per UTC day, place (the home page's tile,
-- the waiting room of an online race...) and what the press opened (src/lib/support-press.ts). Like usage_extra,
-- nothing here tells two players apart: no key, name, address or time of day.
CREATE TABLE support_presses (
  day TEXT NOT NULL,
  placement TEXT NOT NULL,
  kind TEXT NOT NULL,
  presses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, placement, kind)
);

-- 1: this code's player asked to be thanked by name in the credits. Their driver name shows there while their names
-- wear the Supporter badge; unticking the box takes it off again
ALTER TABLE supporter_codes ADD COLUMN credit INTEGER NOT NULL DEFAULT 0;

-- Supporters (cloudflare/api/support.ts): the payments Buy Me a Coffee reports to the webhook, the codes players put
-- in their message, and which driver key each supporter turned out to be, for the Supporter badge (awards.ts) and the
-- support page's monthly total.
--
-- No name, email or message is kept. A supporter is Buy Me a Coffee's supporter number ('bmc:<id>'), or, for a badge
-- given by hand, 'admin:<name key>'. Amounts are in cents of `currency`. Times are ms since the epoch, except
-- `event_at`, Buy Me a Coffee's own `created` (seconds) of the newest event applied to a row: retries come up to a
-- few hours late, and an older event never overwrites a newer one.

-- Every event taken, by Buy Me a Coffee's event id, so a retried delivery changes nothing
CREATE TABLE support_events (
  event_id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  received_at INTEGER NOT NULL
);

-- One-off coffees ('donation:<id>') and monthly or yearly support ('membership:<id>', 'recurring:<id>')
CREATE TABLE support_payments (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('donation', 'membership', 'recurring')),
  supporter TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  -- 'month' or 'year' for a subscription, '' for a coffee
  period TEXT NOT NULL DEFAULT '',
  -- A coffee: 'succeeded' or 'refunded'. A subscription: 'active', 'canceled' or 'paused'
  status TEXT NOT NULL,
  -- When the coffee was bought, or the subscription started
  paid_at INTEGER NOT NULL,
  period_end INTEGER,
  event_at INTEGER NOT NULL
);
CREATE INDEX support_payments_supporter ON support_payments (supporter);
CREATE INDEX support_payments_paid ON support_payments (paid_at);

-- The code a driver key is shown on the support page ('LC-7K2M9Q'), to put in the message when supporting
CREATE TABLE supporter_codes (
  code TEXT PRIMARY KEY,
  key_hash TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL
);

-- Which driver key a supporter is: from a code in their message ('code'), or set by hand ('admin'). The badge goes on
-- the names this key holds and on every name of the account the key is on
CREATE TABLE supporter_links (
  supporter TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('code', 'admin')),
  linked_at INTEGER NOT NULL
);
CREATE INDEX supporter_links_key ON supporter_links (key_hash);

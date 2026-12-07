-- The usage reports' extras, one row a report until they are added up (cloudflare/api/usage.ts `rollUpUsage`). Each
-- extra used to be added to its usage_extra row as the report came in: a dozen row writes a report, nearly all the
-- database's writes. Now a report's extras go in here as one row, and every few minutes (the Worker's cron, and
-- before the admin page reads them) the rows waiting are added up into usage_extra and deleted, in one transaction.
-- The totals come out the same; they are only a few minutes later.
--
-- extras: the report's [name, value] pairs as JSON, '[["input","wheel"],["pause","opened"],...]'. Like usage_extra,
-- nothing here tells two players apart: no address, no circuit, car or country beside them.
CREATE TABLE usage_reports (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  minutes REAL NOT NULL,
  extras TEXT NOT NULL
);

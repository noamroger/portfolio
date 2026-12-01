-- GitHub activity shown on the site (worker/github.js), fetched by the hourly
-- cron and stored already formatted: /api/github only ever reads this row.
CREATE TABLE IF NOT EXISTS github_stats (
	id INTEGER PRIMARY KEY CHECK (id = 1), -- a single row
	body TEXT,                            -- the JSON answer of /api/github
	fetched_at INTEGER,                   -- Unix seconds of the last success
	attempted_at INTEGER NOT NULL         -- Unix seconds of the last try, ok or not
);

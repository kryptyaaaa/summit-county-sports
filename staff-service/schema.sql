CREATE TABLE IF NOT EXISTS media_requests (
 id TEXT PRIMARY KEY, staff_email TEXT NOT NULL, staff_name TEXT NOT NULL,
 school TEXT NOT NULL, opponent TEXT NOT NULL, sport TEXT NOT NULL, event_date TEXT NOT NULL,
 coverage TEXT NOT NULL, recipient TEXT, status TEXT NOT NULL DEFAULT 'queued',
 thread_id TEXT, message_id TEXT, sent_at INTEGER, followups INTEGER NOT NULL DEFAULT 0,
 next_at INTEGER, created_at INTEGER NOT NULL, reply_id TEXT, error TEXT,
 UNIQUE(staff_email,school,opponent,sport,event_date)
);
CREATE INDEX IF NOT EXISTS request_queue ON media_requests(status,next_at);

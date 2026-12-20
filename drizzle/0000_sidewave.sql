CREATE TABLE profiles (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  community TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0,
  stripe_customer TEXT UNIQUE, paid_until INTEGER NOT NULL DEFAULT 0,
  billing_checked INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES profiles(id), expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE codes (email TEXT PRIMARY KEY, digest TEXT NOT NULL, sent INTEGER NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE limits (key TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE queue (user_id TEXT PRIMARY KEY REFERENCES profiles(id), targets TEXT NOT NULL, seen INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX queue_seen ON queue(seen);
--> statement-breakpoint
CREATE TABLE calls (
  id TEXT PRIMARY KEY, a TEXT NOT NULL REFERENCES profiles(id), b TEXT NOT NULL REFERENCES profiles(id),
  created INTEGER NOT NULL, seen_a INTEGER NOT NULL, seen_b INTEGER NOT NULL, ended INTEGER,
  CHECK (a <> b)
);
--> statement-breakpoint
CREATE INDEX calls_a ON calls(a, ended);
--> statement-breakpoint
CREATE INDEX calls_b ON calls(b, ended);
--> statement-breakpoint
CREATE TABLE signals (
  call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE, kind TEXT NOT NULL, sdp TEXT NOT NULL,
  PRIMARY KEY (call_id, kind)
);
--> statement-breakpoint
CREATE TABLE blocks (owner TEXT NOT NULL REFERENCES profiles(id), peer TEXT NOT NULL REFERENCES profiles(id), PRIMARY KEY (owner, peer));
--> statement-breakpoint
CREATE TABLE reports (
  call_id TEXT NOT NULL REFERENCES calls(id), owner TEXT NOT NULL REFERENCES profiles(id), peer TEXT NOT NULL REFERENCES profiles(id),
  reason TEXT NOT NULL, note TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(call_id, owner)
);
--> statement-breakpoint
CREATE TRIGGER consume_match AFTER INSERT ON calls BEGIN
  DELETE FROM queue WHERE user_id IN (NEW.a, NEW.b);
  UPDATE profiles SET used = used + 1
    WHERE id IN (NEW.a, NEW.b) AND community <> 'women' AND paid_until <= NEW.created;
END;
--> statement-breakpoint
CREATE TRIGGER clear_signals AFTER UPDATE OF ended ON calls
WHEN OLD.ended IS NULL AND NEW.ended IS NOT NULL BEGIN
  DELETE FROM signals WHERE call_id=NEW.id;
END;

DROP TRIGGER consume_match;
--> statement-breakpoint
CREATE TRIGGER claim_match AFTER INSERT ON calls BEGIN
  DELETE FROM queue WHERE user_id IN (NEW.a, NEW.b);
END;
--> statement-breakpoint
ALTER TABLE queue ADD COLUMN adult INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE profiles ADD COLUMN adult_verified_until INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN adult INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN a_reveal INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN b_reveal INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN a_friend INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN b_friend INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN privacy_version INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE friends (
  a TEXT NOT NULL REFERENCES profiles(id), b TEXT NOT NULL REFERENCES profiles(id),
  created INTEGER NOT NULL,
  PRIMARY KEY (a, b), CHECK (a < b)
);
--> statement-breakpoint
CREATE INDEX friends_by_b ON friends(b);
--> statement-breakpoint
CREATE TRIGGER save_friends
AFTER UPDATE OF a_friend,b_friend ON calls
WHEN NEW.a_friend=1 AND NEW.b_friend=1 AND NEW.ended IS NULL BEGIN
  INSERT OR IGNORE INTO friends VALUES (min(NEW.a,NEW.b), max(NEW.a,NEW.b), CAST(strftime('%s','now') AS INTEGER)*1000);
END;
--> statement-breakpoint
CREATE TRIGGER remove_blocked_friend AFTER INSERT ON blocks BEGIN
  DELETE FROM friends WHERE a=min(NEW.owner,NEW.peer) AND b=max(NEW.owner,NEW.peer);
END;

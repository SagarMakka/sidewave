ALTER TABLE queue ADD COLUMN adult_consented_at INTEGER;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN adult_consented_a INTEGER;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN adult_consented_b INTEGER;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN adult_terms TEXT;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN media_lease_until INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN media_ready INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE calls ADD COLUMN media_closed INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE identity_checks (
  user_id TEXT PRIMARY KEY REFERENCES profiles(id),
  provider_session TEXT UNIQUE,
  hosted_url TEXT,
  capture_expires INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','denied')),
  verified_until INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TRIGGER activate_identity_check AFTER UPDATE OF state ON identity_checks
WHEN NEW.state='approved' AND NEW.verified_until>0 BEGIN
  UPDATE profiles SET adult_verified_until=NEW.verified_until WHERE id=NEW.user_id;
END;

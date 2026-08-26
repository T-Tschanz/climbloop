CREATE TABLE `riot_matches` (
	`id` text PRIMARY KEY NOT NULL,
	`puuid` text NOT NULL,
	`match_id` text NOT NULL,
	`platform` text NOT NULL,
	`region` text NOT NULL,
	`played_at` integer NOT NULL,
	`normalized_json` text NOT NULL,
	`synced_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_riot_matches_puuid_match_id` ON `riot_matches` (`puuid`,`match_id`);--> statement-breakpoint
CREATE INDEX `idx_riot_matches_puuid_played_at` ON `riot_matches` (`puuid`,`played_at`);
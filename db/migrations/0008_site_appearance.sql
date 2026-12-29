CREATE TABLE `comic_site_appearance` (
	`scope` enum('website') NOT NULL,
	`skin` enum('journal','classic','blossom') NOT NULL DEFAULT 'journal',
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `comic_site_appearance_scope` PRIMARY KEY(`scope`)
);

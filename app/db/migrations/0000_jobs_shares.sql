CREATE TABLE IF NOT EXISTS `comic_jobs` (
	`id` varchar(36) NOT NULL,
	`owner_key` varchar(100) NOT NULL,
	`title` varchar(80) NOT NULL DEFAULT '未命名故事',
	`status` varchar(20) NOT NULL DEFAULT 'processing',
	`progress` int NOT NULL DEFAULT 0,
	`stage` varchar(120) NOT NULL DEFAULT '等待画面理解',
	`payload` text NOT NULL,
	`result` text,
	`error` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `comic_jobs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `comic_shares` (
	`id` serial AUTO_INCREMENT NOT NULL,
	`token` varchar(32) NOT NULL,
	`owner_key` varchar(100) NOT NULL,
	`title` varchar(80) NOT NULL,
	`snapshot` text NOT NULL,
	`views` int NOT NULL DEFAULT 0,
	`invites` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `comic_shares_id` PRIMARY KEY(`id`),
	CONSTRAINT `comic_shares_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint

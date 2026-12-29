CREATE TABLE `comic_admin_events` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`actor_id` bigint unsigned NOT NULL,
	`target_id` bigint unsigned,
	`action` varchar(32) NOT NULL,
	`reason` varchar(120) NOT NULL,
	`amount` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `comic_admin_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `comic_admin_events_request_id_unique` UNIQUE(`request_id`)
);
--> statement-breakpoint
CREATE TABLE `comic_payment_drafts` (
	`channel` varchar(16) NOT NULL,
	`merchant_id` varchar(32) NOT NULL,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `comic_payment_drafts_channel` PRIMARY KEY(`channel`)
);
--> statement-breakpoint
ALTER TABLE `comic_wallets` MODIFY COLUMN `balance` int NOT NULL DEFAULT 0;--> statement-breakpoint
ALTER TABLE `comic_credit_settlements` ADD `job_id` varchar(36);--> statement-breakpoint
ALTER TABLE `comic_credit_settlements` ADD `operation` varchar(16);--> statement-breakpoint
ALTER TABLE `users` ADD `bio` varchar(120);--> statement-breakpoint
ALTER TABLE `users` ADD `plus_until` timestamp NULL DEFAULT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `suspended_at` timestamp NULL DEFAULT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `session_version` int DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `wallet_ledger` ON `comic_credit_entries` (`wallet_id`,`id`);
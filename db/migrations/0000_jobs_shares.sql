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
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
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

-- v77 的初始快照还包含下列四张表。兼容已预置表的环境，并补全空库安装。
CREATE TABLE IF NOT EXISTS `users` (
  `id` bigint unsigned AUTO_INCREMENT PRIMARY KEY,
  `unionId` varchar(255) NOT NULL,
  `name` varchar(255),
  `email` varchar(320),
  `avatar` text,
  `role` enum('user','admin') NOT NULL DEFAULT 'user',
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()),
  `lastSignInAt` timestamp NOT NULL DEFAULT (now()),
  UNIQUE KEY `users_unionId_unique` (`unionId`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `comic_projects` (
  `id` bigint unsigned AUTO_INCREMENT PRIMARY KEY,
  `title` varchar(80) NOT NULL,
  `style` varchar(32) NOT NULL,
  `duration` decimal(6,2) NOT NULL,
  `synopsis` text,
  `created_at` timestamp NOT NULL DEFAULT (now())
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `comic_wallets` (
  `id` bigint unsigned AUTO_INCREMENT PRIMARY KEY,
  `visitor_key` varchar(80) NOT NULL,
  `balance` int NOT NULL DEFAULT 600,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  `updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `comic_wallets_visitor_key_unique` (`visitor_key`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `comic_credit_entries` (
  `id` bigint unsigned AUTO_INCREMENT PRIMARY KEY,
  `wallet_id` bigint unsigned NOT NULL,
  `task_id` varchar(100) NOT NULL,
  `kind` varchar(24) NOT NULL,
  `amount` int NOT NULL,
  `note` varchar(160) NOT NULL,
  `input_tokens` int NOT NULL DEFAULT 0,
  `output_tokens` int NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  UNIQUE KEY `credit_task_kind` (`task_id`, `kind`)
);

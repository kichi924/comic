CREATE TABLE `comic_operation_logs` (
	`id` varchar(36) NOT NULL,
	`log_date` date NOT NULL,
	`source` varchar(16) NOT NULL,
	`kind` varchar(40) NOT NULL,
	`level` varchar(12) NOT NULL DEFAULT 'info',
	`request_id` varchar(36),
	`client_request_id` varchar(36),
	`job_id` varchar(36),
	`stage` varchar(120),
	`method` varchar(12),
	`path` varchar(240),
	`status` int,
	`duration_ms` int,
	`message` varchar(1200),
	`detail` text,
	`created_at` timestamp(3) NOT NULL DEFAULT (now(3)),
	CONSTRAINT `comic_operation_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `comic_jobs` MODIFY COLUMN `payload` longtext NOT NULL;--> statement-breakpoint
ALTER TABLE `comic_jobs` MODIFY COLUMN `result` longtext;--> statement-breakpoint
ALTER TABLE `comic_shares` MODIFY COLUMN `snapshot` longtext NOT NULL;--> statement-breakpoint
ALTER TABLE `comic_wallets` MODIFY COLUMN `balance` int NOT NULL DEFAULT 100000;--> statement-breakpoint
CREATE INDEX `operation_log_date` ON `comic_operation_logs` (`log_date`);--> statement-breakpoint
CREATE INDEX `operation_client_request` ON `comic_operation_logs` (`client_request_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `operation_request` ON `comic_operation_logs` (`request_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `operation_job_date` ON `comic_operation_logs` (`job_id`,`log_date`);
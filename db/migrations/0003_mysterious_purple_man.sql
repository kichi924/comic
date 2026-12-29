CREATE TABLE `comic_credit_settlements` (
	`task_id` varchar(100) NOT NULL,
	`wallet_id` bigint unsigned NOT NULL,
	`settled` int NOT NULL DEFAULT 0,
	`revision` int NOT NULL DEFAULT 0,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `comic_credit_settlements_task_id` PRIMARY KEY(`task_id`)
);
--> statement-breakpoint
CREATE TABLE `comic_job_work` (
	`task_id` varchar(100) NOT NULL,
	`job_id` varchar(36) NOT NULL,
	`kind` varchar(24) NOT NULL,
	`lease_id` varchar(36) NOT NULL,
	`lease_expires_at` timestamp(3) NOT NULL,
	`heartbeat_at` timestamp(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	`revision` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `comic_job_work_task_id` PRIMARY KEY(`task_id`)
);
--> statement-breakpoint
CREATE INDEX `job_work_lease` ON `comic_job_work` (`lease_expires_at`);--> statement-breakpoint
CREATE INDEX `job_work_job` ON `comic_job_work` (`job_id`);
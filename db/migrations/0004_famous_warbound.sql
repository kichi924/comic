ALTER TABLE `users` ADD `owner_key` varchar(36);--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `users_owner_key_unique` UNIQUE(`owner_key`);
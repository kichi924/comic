CREATE TABLE `comic_share_likes` (
	`token` varchar(32) NOT NULL,
	`owner_key` varchar(100) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `one_like_per_reader` UNIQUE(`token`,`owner_key`)
);
--> statement-breakpoint
ALTER TABLE `comic_share_likes` ADD CONSTRAINT `comic_share_likes_token_comic_shares_token_fk` FOREIGN KEY (`token`) REFERENCES `comic_shares`(`token`) ON DELETE cascade ON UPDATE no action;
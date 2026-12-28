ALTER TABLE `comic_jobs` MODIFY COLUMN `payload` longtext NOT NULL;
ALTER TABLE `comic_jobs` MODIFY COLUMN `result` longtext;
ALTER TABLE `comic_shares` MODIFY COLUMN `snapshot` longtext NOT NULL;

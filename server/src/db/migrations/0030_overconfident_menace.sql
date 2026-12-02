CREATE TABLE `transfer_route_images` (
	`id` int AUTO_INCREMENT NOT NULL,
	`route_id` int NOT NULL,
	`path` varchar(300) NOT NULL,
	`alt_text` varchar(300) NOT NULL,
	`sort_order` int NOT NULL DEFAULT 0,
	`created_at` datetime NOT NULL,
	CONSTRAINT `transfer_route_images_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `transfer_route_images` ADD CONSTRAINT `transfer_route_images_route_id_transfer_routes_id_fk` FOREIGN KEY (`route_id`) REFERENCES `transfer_routes`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `transfer_route_images_route_sort_idx` ON `transfer_route_images` (`route_id`,`sort_order`);
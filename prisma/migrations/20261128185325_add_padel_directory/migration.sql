-- CreateTable
CREATE TABLE `PadelCity` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `georefId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `province` VARCHAR(191) NOT NULL,
    `department` VARCHAR(191) NULL,
    `lat` DOUBLE NOT NULL,
    `lng` DOUBLE NOT NULL,
    `bboxJson` JSON NULL,
    `lastScrapedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PadelCity_georefId_key`(`georefId`),
    INDEX `PadelCity_name_province_idx`(`name`, `province`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PadelClub` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `cityId` INTEGER NOT NULL,
    `canonicalName` VARCHAR(191) NOT NULL,
    `normalizedName` VARCHAR(191) NOT NULL,
    `address` VARCHAR(191) NULL,
    `lat` DOUBLE NULL,
    `lng` DOUBLE NULL,
    `status` ENUM('ACTIVE', 'POSSIBLY_CLOSED', 'CLOSED', 'UNVERIFIED') NOT NULL DEFAULT 'UNVERIFIED',
    `courtsCount` INTEGER NULL,
    `indoorCount` INTEGER NULL,
    `outdoorCount` INTEGER NULL,
    `surfaceType` VARCHAR(191) NULL,
    `hasLighting` BOOLEAN NULL,
    `openingHoursJson` JSON NULL,
    `rating` DOUBLE NULL,
    `reviewsCount` INTEGER NULL,
    `confidenceScore` INTEGER NOT NULL DEFAULT 0,
    `needsReview` BOOLEAN NOT NULL DEFAULT false,
    `reviewNotes` TEXT NULL,
    `verifiedManually` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PadelClub_cityId_status_idx`(`cityId`, `status`),
    INDEX `PadelClub_cityId_normalizedName_idx`(`cityId`, `normalizedName`),
    INDEX `PadelClub_lat_lng_idx`(`lat`, `lng`),
    INDEX `PadelClub_confidenceScore_idx`(`confidenceScore`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PadelClubContact` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `clubId` INTEGER NOT NULL,
    `type` ENUM('PHONE', 'WHATSAPP', 'INSTAGRAM', 'FACEBOOK', 'WEBSITE', 'EMAIL', 'BOOKING_URL') NOT NULL,
    `value` VARCHAR(500) NOT NULL,
    `normalizedValue` VARCHAR(191) NOT NULL,
    `sourceName` VARCHAR(64) NOT NULL,
    `isPrimary` BOOLEAN NOT NULL DEFAULT false,
    `verifiedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PadelClubContact_type_normalizedValue_idx`(`type`, `normalizedValue`),
    UNIQUE INDEX `PadelClubContact_clubId_type_normalizedValue_key`(`clubId`, `type`, `normalizedValue`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PadelClubSource` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `clubId` INTEGER NOT NULL,
    `sourceName` VARCHAR(64) NOT NULL,
    `externalId` VARCHAR(191) NOT NULL,
    `sourceUrl` VARCHAR(700) NULL,
    `rawPayloadJson` JSON NOT NULL,
    `fetchedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PadelClubSource_clubId_idx`(`clubId`),
    UNIQUE INDEX `PadelClubSource_sourceName_externalId_key`(`sourceName`, `externalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PadelScrapeRun` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `cityId` INTEGER NOT NULL,
    `sourceName` VARCHAR(64) NOT NULL,
    `status` ENUM('RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED') NOT NULL DEFAULT 'RUNNING',
    `itemsFound` INTEGER NOT NULL DEFAULT 0,
    `itemsNew` INTEGER NOT NULL DEFAULT 0,
    `itemsUpdated` INTEGER NOT NULL DEFAULT 0,
    `itemsMerged` INTEGER NOT NULL DEFAULT 0,
    `errorLog` TEXT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    INDEX `PadelScrapeRun_cityId_startedAt_idx`(`cityId`, `startedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `PadelClub` ADD CONSTRAINT `PadelClub_cityId_fkey` FOREIGN KEY (`cityId`) REFERENCES `PadelCity`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PadelClubContact` ADD CONSTRAINT `PadelClubContact_clubId_fkey` FOREIGN KEY (`clubId`) REFERENCES `PadelClub`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PadelClubSource` ADD CONSTRAINT `PadelClubSource_clubId_fkey` FOREIGN KEY (`clubId`) REFERENCES `PadelClub`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PadelScrapeRun` ADD CONSTRAINT `PadelScrapeRun_cityId_fkey` FOREIGN KEY (`cityId`) REFERENCES `PadelCity`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

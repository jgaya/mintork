-- AlterTable
ALTER TABLE `padelclub` ADD COLUMN `contacted` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `contactedAt` DATETIME(3) NULL,
    ADD COLUMN `outreachNotes` TEXT NULL,
    ADD COLUMN `outreachStatus` ENUM('NO_RESPONSE', 'NOT_INTERESTED', 'HAS_OTHER_SYSTEM', 'INTERESTED', 'SALE_CLOSED') NULL;

-- CreateIndex
CREATE INDEX `PadelClub_contacted_outreachStatus_idx` ON `PadelClub`(`contacted`, `outreachStatus`);

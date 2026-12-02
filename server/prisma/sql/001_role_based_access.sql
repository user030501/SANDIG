-- 001_role_based_access
--
-- Introduces the three-role access model (super_admin, administrator, bhw) and
-- the referral approval workflow, superseding the single-Administrator design
-- of manuscript Section 1.5 / FR-23.
--
-- This project syncs schema with `npx prisma db push` rather than Prisma
-- Migrate, so this file is a hand-written, re-runnable upgrade path for a
-- database that already holds data. `db push` will produce the same end state
-- on a fresh database — but it would DROP and recreate `system_users.role`,
-- losing the existing Administrator's role, which is why the conversion below
-- is done explicitly.
--
-- Apply with:
--   "C:/xampp/mysql/bin/mysql.exe" -u root sandig < prisma/sql/001_role_based_access.sql

USE `sandig`;

-- ── system_users: free-text role title → three-value enum ────────────────────
--
-- The old column held a display title ("Administrator / Assigned PWD
-- Coordinator"), which is not a valid enum member. Converted via a temporary
-- column so the existing account is mapped deliberately rather than silently
-- truncated to '' by MySQL.

ALTER TABLE `system_users`
  ADD COLUMN `roleEnum` enum('super_admin','administrator','bhw')
    NOT NULL DEFAULT 'bhw' AFTER `passwordHash`;

-- Every pre-existing account was the PWD Coordinator.
UPDATE `system_users` SET `roleEnum` = 'administrator';

ALTER TABLE `system_users` DROP COLUMN `role`;

ALTER TABLE `system_users`
  CHANGE COLUMN `roleEnum` `role` enum('super_admin','administrator','bhw')
    NOT NULL DEFAULT 'bhw' AFTER `passwordHash`;

-- ── referrals: approval workflow ─────────────────────────────────────────────

ALTER TABLE `referrals`
  ADD COLUMN `workflowStatus` enum('Draft','Submitted','Approved','Returned','Referred')
    NOT NULL DEFAULT 'Draft' AFTER `remarks`,
  ADD COLUMN `createdById`   varchar(191) DEFAULT NULL AFTER `workflowStatus`,
  ADD COLUMN `submittedAt`   datetime(3)  DEFAULT NULL AFTER `createdById`,
  ADD COLUMN `reviewedById`  varchar(191) DEFAULT NULL AFTER `submittedAt`,
  ADD COLUMN `reviewedAt`    datetime(3)  DEFAULT NULL AFTER `reviewedById`,
  ADD COLUMN `reviewRemarks` varchar(191) NOT NULL DEFAULT '' AFTER `reviewedAt`;

-- Referrals that already exist were issued under the old single-Administrator
-- flow, so they are past the approval stage: mark them Referred, which is where
-- the downstream `status` tracking vocabulary takes over. Without this they
-- would all default to Draft and vanish from the tracking page.
UPDATE `referrals`
   SET `workflowStatus` = 'Referred',
       `submittedAt`    = `createdAt`,
       `reviewedAt`     = `createdAt`;

ALTER TABLE `referrals`
  ADD KEY `referrals_workflowStatus_idx` (`workflowStatus`),
  ADD KEY `referrals_createdById_fkey` (`createdById`),
  ADD KEY `referrals_reviewedById_fkey` (`reviewedById`),
  ADD CONSTRAINT `referrals_createdById_fkey` FOREIGN KEY (`createdById`)
    REFERENCES `system_users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `referrals_reviewedById_fkey` FOREIGN KEY (`reviewedById`)
    REFERENCES `system_users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- ── audit_logs: identify the row an action touched ───────────────────────────

ALTER TABLE `audit_logs`
  ADD COLUMN `entityId` varchar(191) NOT NULL DEFAULT '' AFTER `module`;

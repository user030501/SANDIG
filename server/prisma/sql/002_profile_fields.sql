-- 002_profile_fields
--
-- PWD profile changes requested after the role-based access work:
--   * income bracket removed entirely (no longer collected)
--   * household contact number / email address added
--   * multiple disabilities per PWD
--
-- Apply with:
--   "C:/xampp/mysql/bin/mysql.exe" -u root sandig < prisma/sql/002_profile_fields.sql

USE `sandig`;

-- ── Income bracket: dropped ──────────────────────────────────────────────────
-- Destructive and deliberate. Any value previously recorded is lost; there is
-- no archive column, because keeping one would mean the field was not actually
-- removed.
ALTER TABLE `pwd_profiles` DROP COLUMN `incomeBracket`;

-- ── Household reach-back ─────────────────────────────────────────────────────
-- Separate from the PWD's own `contactNumber`: the PWD may not hold a phone.
ALTER TABLE `pwd_profiles`
  ADD COLUMN `householdContactNumber` varchar(191) NOT NULL DEFAULT '' AFTER `supportSituation`,
  ADD COLUMN `householdEmail`         varchar(191) NOT NULL DEFAULT '' AFTER `householdContactNumber`;

-- ── Additional disabilities ──────────────────────────────────────────────────
-- `pwd_profiles.disabilityType` stays as the PRIMARY disability (the one on the
-- PWD ID card) so the FR-19 reports and the list filters keep working unchanged.
-- This table holds co-occurring disabilities only.
CREATE TABLE `pwd_disabilities` (
  `id`    varchar(191) NOT NULL,
  `pwdId` varchar(191) NOT NULL,
  `type`  enum('Physical','Visual','Hearing','Intellectual','Psychosocial','Communication','Chronic Illness') NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `pwd_disabilities_pwdId_type_key` (`pwdId`,`type`),
  CONSTRAINT `pwd_disabilities_pwdId_fkey` FOREIGN KEY (`pwdId`)
    REFERENCES `pwd_profiles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE app_settings
  ADD COLUMN custodyOfficerName varchar(255) NOT NULL DEFAULT '',
  ADD COLUMN handoverSequence int NOT NULL DEFAULT 0,
  ADD COLUMN handoverYear varchar(4);

-- QCheck 041: Evidence rules for the final checklist step.
IF COL_LENGTH(N'dbo.template_versions', N'overview_photo_rule') IS NULL
    ALTER TABLE dbo.template_versions ADD overview_photo_rule VARCHAR(10) NULL
        CONSTRAINT CK_template_versions_overview_photo CHECK (overview_photo_rule IN ('NONE', 'ON_FAIL', 'ALWAYS'));
GO
IF COL_LENGTH(N'dbo.template_versions', N'overview_video_rule') IS NULL
    ALTER TABLE dbo.template_versions ADD overview_video_rule VARCHAR(10) NULL
        CONSTRAINT CK_template_versions_overview_video CHECK (overview_video_rule IN ('NONE', 'ON_FAIL', 'ALWAYS'));
GO

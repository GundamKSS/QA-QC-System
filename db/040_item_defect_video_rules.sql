-- QCheck 040: Video policy override per checklist version and defect binding.
IF OBJECT_ID(N'dbo.item_defects', N'U') IS NULL
    THROW 51040, '040 requires dbo.item_defects.', 1;
GO
IF COL_LENGTH(N'dbo.item_defects', N'video_rule') IS NULL
    ALTER TABLE dbo.item_defects ADD video_rule VARCHAR(10) NULL
        CONSTRAINT CK_item_defects_video_rule CHECK (video_rule IN ('NONE', 'ALWAYS', 'ON_FAIL'));
GO

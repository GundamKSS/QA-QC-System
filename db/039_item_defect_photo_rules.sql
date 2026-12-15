-- QCheck 039: Photo policy per checklist version and defect binding.
IF OBJECT_ID(N'dbo.item_defects', N'U') IS NULL
    THROW 51039, '039 requires dbo.item_defects.', 1;
GO
IF COL_LENGTH(N'dbo.item_defects', N'photo_rule') IS NULL
    ALTER TABLE dbo.item_defects ADD photo_rule VARCHAR(10) NOT NULL
        CONSTRAINT DF_item_defects_photo_rule DEFAULT ('ON_FAIL')
        CONSTRAINT CK_item_defects_photo_rule CHECK (photo_rule IN ('NONE', 'ALWAYS', 'ON_FAIL'));
GO

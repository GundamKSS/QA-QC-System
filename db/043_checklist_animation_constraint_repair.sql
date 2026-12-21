/* QCheck 043 — Replaying 037 after 038 can leave both checks active.
   Keep the validated v3 check from 038, which includes all v2 codes. */
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID(N'dbo.checklist_items', N'U')
      AND name = N'CK_checklist_items_animation_v3'
      AND is_disabled = 0 AND is_not_trusted = 0
)
    THROW 51430, '043 requires the enabled, trusted animation v3 check from 038.', 1;

IF EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID(N'dbo.checklist_items', N'U')
      AND name = N'CK_checklist_items_animation_v2'
)
    ALTER TABLE dbo.checklist_items DROP CONSTRAINT CK_checklist_items_animation_v2;
GO

SET XACT_ABORT ON;

BEGIN TRY
    BEGIN TRANSACTION;

    -- 1. ลบหลักฐานรูปภาพ/วิดีโอ และผลการตรวจรายเครื่อง
    DELETE FROM dbo.media;
    DELETE FROM dbo.item_defect_results;
    DELETE FROM dbo.item_results;

    -- ปลด self-referencing FK (กรณี Re-inspection) ก่อนลบ unit_inspections
    UPDATE dbo.unit_inspections
       SET parent_inspection_id = NULL
     WHERE parent_inspection_id IS NOT NULL;

    DELETE FROM dbo.unit_inspections;

    -- 2. ลบใบงาน แผนตรวจ และเอกสารรับเข้า
    DELETE FROM dbo.work_order_assignees;
    DELETE FROM dbo.work_orders;
    DELETE FROM dbo.plan_defect_summaries;
    DELETE FROM dbo.plan_status_history;
    DELETE FROM dbo.plans;
    DELETE FROM dbo.receipt_docs;

    -- 3. ลบตัวรันเลขเอกสาร และสถานะแจ้งเตือน
    DELETE FROM dbo.doc_counters;
    DELETE FROM dbo.notification_reads;

    -- 4. (ทางเลือก) ถ้าต้องการเคลียร์ Audit Log ด้วย ให้เอา comment บรรทัดล่างออก
    -- DELETE FROM dbo.audit_logs;

    COMMIT TRANSACTION;
    PRINT N'เคลียร์ข้อมูล Transaction เรียบร้อยแล้ว (Master Data ยังอยู่ครบ)';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;
    THROW;
END CATCH;
GO

-- รีเซ็ต IDENTITY เฉพาะตารางที่ใช้คอลัมน์ IDENTITY
DBCC CHECKIDENT ('dbo.receipt_docs',          RESEED, 0);
DBCC CHECKIDENT ('dbo.plans',                 RESEED, 0);
DBCC CHECKIDENT ('dbo.plan_status_history',   RESEED, 0);
DBCC CHECKIDENT ('dbo.plan_defect_summaries', RESEED, 0);
DBCC CHECKIDENT ('dbo.notification_reads',    RESEED, 0);
DBCC CHECKIDENT ('dbo.audit_logs',         RESEED, 0); -- เปิดใช้งานถ้าลบ audit_logs ด้วย
GO
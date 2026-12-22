import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { readQuery } from "@/lib/api/query";
import { apiData, apiError } from "@/lib/api/response";
import { loadChecklistList, loadChecklistPreview } from "@/lib/master/checklists";
import { parseMasterTableQuery } from "@/lib/master/table-query";

export async function GET(request: Request) {
  const guard = await guardApi(request, { page: "checklists", returnTo: "/checklists" });
  if ("response" in guard) return guard.response;
  const query = readQuery(request);
  try {
    if (query.templateId !== undefined) {
      const id = query.templateId;
      if (typeof id !== "string" || !/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) {
        return apiError(422, "รหัสเช็กลิสต์ไม่ถูกต้อง");
      }
      const preview = await loadChecklistPreview(Number(id));
      return preview ? apiData(preview) : apiError(404, "ไม่พบเช็กลิสต์นี้หรือปิดใช้งานแล้ว");
    }
    const { q, page } = parseMasterTableQuery(query);
    return apiData(await loadChecklistList(q, page));
  } catch (error) {
    return dbFailure(error, "checklists");
  }
}

export const REPORT_EMAIL_STREAM = "application/x-ndjson";

const stages = ["prepare", "photos", "pdf", "excel", "send", "record"] as const;
export type ReportEmailStage = (typeof stages)[number];

type ReportEmailResult = {
  status: "done" | "error";
  message?: string;
  sentCount?: number;
  recipientCount?: number;
  historyRecorded?: boolean;
};

export type ReportEmailEvent =
  | { type: "progress"; stage: ReportEmailStage }
  | { type: "result"; result: ReportEmailResult };

export async function readReportEmailResult(
  response: Response,
  onProgress: (stage: ReportEmailStage) => void,
): Promise<ReportEmailResult | null> {
  if (!response.headers.get("content-type")?.startsWith(REPORT_EMAIL_STREAM) || !response.body) {
    return response.json().catch(() => null);
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error("Report email stream ended without a result");
      pending += value;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line) as ReportEmailEvent;
        if (event.type === "result") return event.result;
        if (event.type === "progress" && stages.includes(event.stage)) onProgress(event.stage);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

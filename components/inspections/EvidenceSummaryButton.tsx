import type { ReactNode } from "react";

type Props = {
  photoCount?: number;
  missingPhoto: boolean;
  missingVideo: boolean;
  missingValue?: boolean;
  onClick: () => void;
  children?: ReactNode;
};

export function EvidenceSummaryButton({
  photoCount,
  missingPhoto,
  missingVideo,
  missingValue = false,
  onClick,
  children,
}: Props) {
  const isMissing = missingPhoto || missingVideo || missingValue;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onClick}
      className={`inline-flex flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
        isMissing
          ? "border-fail bg-fail/15 text-fail hover:bg-fail/25"
          : "border-carbon-600 bg-carbon-800 text-ti-100 hover:border-ember-500"
      }`}
    >
      <span>{missingPhoto ? "บังคับถ่ายรูปหลักฐาน" : photoCount === undefined ? "วิดีโอหลักฐาน" : `รูปหลักฐาน ${photoCount} รูป`}</span>
      {missingValue && <span>· ขาดค่าที่วัดได้</span>}
      {missingVideo && <span>· ขาดวิดีโอ</span>}
      {children}
    </button>
  );
}

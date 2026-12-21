import { Suspense } from "react";
import { requirePageAccess } from "@/lib/auth/dal";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { Delegations } from "@/components/delegations/Delegations";

export const metadata = { title: "มอบหมายสิทธิ์ชั่วคราว" };

async function Content() {
  await requirePageAccess("jobs", "/delegations");
  return <Delegations />;
}

export default function DelegationsPage() {
  return <Suspense fallback={<CardsSkeleton label="กำลังโหลดสิทธิ์" />}><Content /></Suspense>;
}

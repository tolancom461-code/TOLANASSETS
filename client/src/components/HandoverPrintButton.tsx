import { useRef } from "react";
import { Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { openArchiveReportAsync } from "@/lib/archiveReport";

export default function HandoverPrintButton({ entityType, record }: { entityType: "asset" | "custody"; record: { id: number; status: string } }) {
  const utils = trpc.useUtils();
  const asset = trpc.inventory.assets.handover.useMutation();
  const custody = trpc.inventory.custody.handover.useMutation();
  const executing = useRef(false);
  if (record.status === "DRAFT" || record.status === "CANCELLED") return null;
  const mutation = entityType === "asset" ? asset : custody;
  return <button type="button" disabled={mutation.isPending} title="طباعة نموذج تسليم عهد" aria-label="طباعة نموذج تسليم عهد" className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-teal-50 disabled:opacity-50" onClick={event => {
    event.stopPropagation();
    if (executing.current) return;
    executing.current = true;
    void openArchiveReportAsync(() => mutation.mutateAsync({ id: record.id }))
      .then(() => { void utils.records.archive.list.invalidate(); void utils.records.archive.count.invalidate(); })
      .catch(error => toast.error(error instanceof Error ? error.message : "تعذر إصدار نموذج التسليم"))
      .finally(() => { executing.current = false; });
  }}>{mutation.isPending ? <Loader2 className="size-3.5 animate-spin text-teal-600" /> : <Printer className="size-3.5 text-teal-600" />}</button>;
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronsUpDown,
  FileSignature,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { summaryTypes } from "@shared/inventorySummary";
import {
  defaults,
  paginateReceipt,
  printFields,
  receiptHTML,
  scopeRows,
  type PrintOptions,
  type Receipt,
  type Scope,
} from "@/lib/groupReceipt";

const selectStyle =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const employeeLabel = (e: Receipt["employee"]) =>
  `${e.name} · ${e.code || e.fingerprintId || "#" + e.id}`;

function fitFrame(frame: HTMLIFrameElement) {
  const doc = frame.contentDocument;
  const sheet = doc?.querySelector("section");
  if (!sheet || !doc || !frame.clientWidth) return;
  const scale = Math.min(1, (frame.clientWidth - 25) / sheet.offsetWidth);
  doc.body.style.setProperty("--scale", String(scale));
}

function ReceiptPreview({
  data,
  scope,
  options,
  setOptions,
}: {
  data: Receipt;
  scope: Scope;
  options: PrintOptions;
  setOptions: (value: PrintOptions) => void;
}) {
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<{
    pages: number;
    failed: number;
    error?: string;
  }>();
  const frame = useRef<HTMLIFrameElement>(null);
  const rows = scopeRows(data.rows, scope);
  const html = useMemo(
    () => receiptHTML(data, scope, options),
    [data, scope, options]
  );

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(() => fitFrame(node));
    observer.observe(node);
    return () => observer.disconnect();
  }, [html]);

  async function prepare(node: HTMLIFrameElement) {
    const doc = node.contentDocument;
    if (!doc?.querySelector("section")) return;
    await doc.fonts.ready;
    if (node !== frame.current || doc !== node.contentDocument) return;
    try {
      const result = paginateReceipt(doc);
      fitFrame(node);
      setLayout(result);
    } catch (error) {
      setLayout({
        pages: 0,
        failed: 0,
        error: error instanceof Error ? error.message : "تعذّر تنسيق التقرير",
      });
    }
  }
  function change(next: PrintOptions) {
    if (JSON.stringify(options) === JSON.stringify(next)) return;
    setLayout(undefined);
    setOptions(next);
  }
  function print() {
    const win = frame.current?.contentWindow;
    if (!win || !layout?.pages) return;
    setOpen(false);
    win.print();
  }
  const warning =
    layout?.error ||
    (layout?.failed
      ? `تعذّر تحميل بعض الصور (${layout.failed}). راجع المعاينة قبل الطباعة.`
      : "");
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h3 className="font-bold">معاينة الإقرار</h3>
          <p className="text-xs text-muted-foreground mt-1" role="status">
            عدد السجلات {rows.length} · إجمالي الوحدات{" "}
            {rows.reduce((n, r) => n + r.count, 0)}
            {layout
              ? layout.pages > 0 && ` · عدد الصفحات ${layout.pages}`
              : " · جارٍ تجهيز الطباعة…"}
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Printer />
          خيارات الطباعة
        </Button>
      </div>
      {warning && (
        <p role="alert" className="p-3 text-sm text-destructive">
          {warning}
        </p>
      )}
      <iframe
        title="معاينة إقرار استلام جماعي"
        key={JSON.stringify(options)}
        ref={frame}
        sandbox="allow-same-origin allow-modals"
        srcDoc={html}
        className={`block w-full h-[72vh] border-t ${!layout?.pages ? "invisible" : ""}`}
        onLoad={event => void prepare(event.currentTarget)}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          dir="rtl"
          className="max-h-[92dvh] overflow-y-auto sm:max-w-xl max-sm:p-4 max-sm:gap-3"
        >
          <DialogHeader className="pr-7 text-right sm:text-right">
            <DialogTitle>خيارات الطباعة</DialogTitle>
            <DialogDescription>
              إقرار استلام جماعي · {data.employee.name} · {summaryTypes[scope]}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 sm:grid-cols-2 max-sm:gap-1.5">
            {(Object.keys(printFields) as (keyof typeof printFields)[]).map(
              key => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 sm:py-3 text-sm has-[:checked]:border-primary/40 has-[:checked]:bg-primary/5"
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={options[key]}
                    onChange={event =>
                      change({ ...options, [key]: event.target.checked })
                    }
                  />
                  {printFields[key]}
                </label>
              )
            )}
            <label className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm sm:col-span-2">
              الموقع والفرع والقسم
              <select
                className={selectStyle + " sm:max-w-48"}
                value={options.organization}
                onChange={event =>
                  change({
                    ...options,
                    organization: event.target
                      .value as PrintOptions["organization"],
                  })
                }
              >
                <option value="auto">حسب نطاق التقرير</option>
                <option value="show">إظهار دائمًا</option>
                <option value="hide">إخفاء</option>
              </select>
            </label>
          </div>
          <div className="space-y-1 text-xs leading-5 text-muted-foreground">
            <p>
              تظهر صور الفواتير في ملحق مستقل. تبقى خانة ملاحظات الاستلام متاحة
              للكتابة اليدوية.
            </p>
            {options.invoice && (
              <p>
                عدد صور الفواتير المتاحة لهذا النطاق{" "}
                {rows.filter(r => r.invoice).length}
              </p>
            )}
            {options.logo && !data.identity.logoUrl && (
              <p>لم يُضف شعار للمنشأة في الإعدادات.</p>
            )}
            {warning && (
              <p role="alert" className="text-destructive">
                {warning}
              </p>
            )}
          </div>
          <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t bg-background pt-3 max-sm:[&>button]:text-xs max-sm:[&>button]:px-2">
            <Button
              variant="ghost"
              className="ml-auto px-1 text-xs"
              onClick={() => change(defaults)}
            >
              <RotateCcw />
              استعادة الافتراضي
            </Button>
            <Button variant="outline" onClick={() => setOpen(false)}>
              معاينة
            </Button>
            <Button disabled={!layout?.pages} onClick={print}>
              {!layout ? <Loader2 className="animate-spin" /> : <Printer />}
              طباعة / حفظ PDF
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function GroupReceiptReport() {
  const [employeeId, setEmployeeId] = useState<number>();
  const [scope, setScope] = useState<Scope>("all");
  const [options, setOptions] = useState(defaults);
  const [choosing, setChoosing] = useState(false);
  const employees = trpc.records.reports.receiptEmployees.useQuery();
  const report = trpc.records.reports.groupReceipt.useQuery(
    { employeeId: employeeId ?? 0 },
    { enabled: !!employeeId, refetchOnWindowFocus: false }
  );
  const employee = employees.data?.find(e => e.id === employeeId);
  const data =
    report.data?.employee.id === employeeId ? report.data : undefined;
  const failed = employees.isError || report.isError;
  return (
    <div className="space-y-4" dir="rtl">
      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <FileSignature className="size-5 text-primary" />
          إقرار استلام جماعي
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          يعرض الأصناف المعتمدة المسندة حاليًا إلى المستلم بالكميات المتبقية بعد
          الاستبعاد والاستبدال بالضمان.
        </p>
        <div className="mt-4 grid items-end gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
          <div className="min-w-0 space-y-1.5">
            <label htmlFor="receipt-employee" className="text-sm font-medium">
              المستلم
            </label>
            <Popover open={choosing} onOpenChange={setChoosing}>
              <PopoverTrigger asChild>
                <Button
                  id="receipt-employee"
                  role="combobox"
                  aria-expanded={choosing}
                  variant="outline"
                  disabled={!employees.data?.length}
                  className="h-10 w-full justify-between font-normal"
                >
                  <span className="truncate">
                    {employee
                      ? employeeLabel(employee)
                      : employees.isLoading
                        ? "جارٍ تحميل الموظفين…"
                        : "اختر الموظف المستلم"}
                  </span>
                  <ChevronsUpDown className="text-muted-foreground" />
                </Button>
              </PopoverTrigger>
              <PopoverContent
                dir="rtl"
                className="w-[var(--radix-popover-trigger-width)] p-0"
              >
                <Command>
                  <CommandInput placeholder="بحث بالاسم أو الرقم الوظيفي" />
                  <CommandList>
                    <CommandEmpty>لم يُعثر على موظف مطابق.</CommandEmpty>
                    {employees.data?.map(e => (
                      <CommandItem
                        key={e.id}
                        value={String(e.id)}
                        keywords={[e.name, e.code ?? "", e.fingerprintId ?? ""]}
                        onSelect={() => {
                          setEmployeeId(e.id);
                          setChoosing(false);
                        }}
                      >
                        {employeeLabel(e)}
                        {e.id === employeeId && <Check className="mr-auto" />}
                      </CommandItem>
                    ))}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
          <label className="space-y-1.5 text-sm font-medium">
            <span className="block">نطاق التقرير</span>
            <select
              className={selectStyle}
              value={scope}
              onChange={e => setScope(e.target.value as Scope)}
            >
              {Object.entries(summaryTypes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <Button
            variant="outline"
            className="h-10"
            onClick={() => {
              void employees.refetch();
              if (employeeId) void report.refetch();
            }}
            disabled={report.isFetching || employees.isFetching}
          >
            <RefreshCw />
            تحديث
          </Button>
        </div>
      </div>
      {failed ? (
        <p role="alert" className="py-6 text-center text-destructive">
          تعذّر تحميل البيانات. اضغط على تحديث لإعادة المحاولة.
        </p>
      ) : employees.isLoading || report.isFetching ? (
        <p role="status" className="py-6 text-center">
          جارٍ تحميل البيانات…
        </p>
      ) : !data ? (
        <p className="rounded-xl border border-dashed py-10 text-center text-muted-foreground">
          {employees.data?.length
            ? "اختر المستلم لمعاينة الإقرار وتحديد خيارات الطباعة."
            : "لا يوجد موظفون مسجلون."}
        </p>
      ) : !scopeRows(data.rows, scope).length ? (
        <p className="py-6 text-center text-muted-foreground">
          لا توجد أصناف متبقية لهذا المستلم ضمن النطاق المحدد.
        </p>
      ) : (
        <ReceiptPreview
          key={employeeId + "-" + scope}
          data={data}
          scope={scope}
          options={options}
          setOptions={setOptions}
        />
      )}
    </div>
  );
}

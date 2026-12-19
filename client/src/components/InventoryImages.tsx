import { useEffect, useState } from "react";
import { History, ImagePlus, Loader2, ZoomIn } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { isDisplayImageUrl } from "@shared/imageUrls";

type Images = {
  assetImagePath: string | null;
  invoiceImagePath: string | null;
};
type Zoom = (url: string) => void;

export function ImageManagerButton({
  open,
  inline = false,
}: {
  open: () => void;
  inline?: boolean;
}) {
  return (
    <button
      type="button"
      title="إدارة الصور"
      aria-label="إدارة الصور"
      className={
        inline
          ? "flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-xs font-medium text-primary hover:bg-muted"
          : "flex size-7 items-center justify-center rounded-md text-primary hover:bg-muted"
      }
      onClick={e => {
        e.stopPropagation();
        open();
      }}
    >
      <ImagePlus className="size-4" />
      {inline && "إدارة الصور"}
    </button>
  );
}

function preview(url: string | null, label: string, zoom: Zoom) {
  if (!url || (!url.startsWith("blob:") && !isDisplayImageUrl(url)))
    return (
      <span className="text-xs text-muted-foreground">
        {url ? "تعذّر عرض الصورة" : "لا توجد صورة"}
      </span>
    );
  return (
    <button
      type="button"
      className="relative h-full w-full"
      onClick={() => zoom(url)}
      aria-label={"تكبير " + label}
    >
      <img
        src={url}
        alt={label}
        loading="lazy"
        className="size-full object-contain"
      />
      <ZoomIn className="absolute bottom-1 left-1 size-5 rounded bg-background/90 p-0.5" />
    </button>
  );
}

function ImageField({
  title,
  current,
  file,
  choose,
  zoom,
  disabled,
}: {
  title: string;
  current: string | null;
  file?: File;
  choose: (file?: File) => void;
  zoom: Zoom;
  disabled: boolean;
}) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) {
      setUrl(undefined);
      return;
    }
    const local = URL.createObjectURL(file);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [file]);
  return (
    <div className="min-w-0 rounded-xl border p-3 space-y-2">
      <h3 className="text-sm font-bold">{title}</h3>
      <div className="flex h-28 items-center justify-center rounded-md bg-muted/40 sm:h-36">
        {preview(url || current, title, zoom)}
      </div>
      {file && (
        <div className="flex items-center justify-between gap-2 text-xs">
          {current && isDisplayImageUrl(current) && (
            <button
              type="button"
              className="text-primary underline"
              onClick={() => zoom(current)}
            >
              عرض الحالية
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            className="text-destructive"
            onClick={() => choose()}
          >
            تراجع عن الاختيار
          </button>
        </div>
      )}
      <label className="flex cursor-pointer items-center justify-center gap-1 rounded-lg border p-2 text-sm text-primary hover:bg-muted focus-within:ring-2">
        <ImagePlus className="size-4" />
        {file ? "تغيير الاختيار" : current ? "استبدال الصورة" : "إضافة صورة"}
        <input
          aria-label={title}
          type="file"
          className="sr-only"
          disabled={disabled}
          accept="image/png,image/jpeg,image/webp"
          onChange={e => {
            const next = e.target.files?.[0];
            e.target.value = "";
            if (!next) return;
            if (
              !["image/jpeg", "image/webp", "image/png"].includes(next.type) ||
              !next.size ||
              next.size > 10 * 1024 * 1024
            ) {
              toast.error(
                "اختر صورة JPG أو PNG أو WebP بحجم لا يتجاوز 10 ميجابايت"
              );
              return;
            }
            choose(next);
          }}
        />
      </label>
    </div>
  );
}

function readFile(file?: File) {
  if (!file) return undefined;
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("تعذّرت قراءة الصورة"));
    reader.readAsDataURL(file);
  });
}

export default function InventoryImages({
  kind,
  id,
  close,
  saved,
}: {
  kind: "asset" | "custody";
  id: number;
  close: () => void;
  saved: (images: Images) => void;
}) {
  const itemTitle = kind === "asset" ? "صورة الأصل" : "صورة العهدة";
  const [photo, setPhoto] = useState<File>();
  const [invoice, setInvoice] = useState<File>();
  const [reason, setReason] = useState("");
  const [zoom, setZoom] = useState<string>();
  const [saving, setSaving] = useState(false);
  const utils = trpc.useUtils();
  const { data, isLoading, error } = trpc.inventory.images.get.useQuery(
    { kind, id },
    {
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      gcTime: 0,
      retry: false,
    }
  );
  const update = trpc.inventory.images.update.useMutation({ retry: false });
  const ready = !!data && !!(photo || invoice) && !!reason.trim() && !saving;
  const save = async () => {
    if (!ready || !data) return;
    setSaving(true);
    try {
      const [itemImage, invoiceImage] = await Promise.all([
        readFile(photo),
        readFile(invoice),
      ]);
      const result = await update.mutateAsync({
        kind,
        id,
        expected: data.images,
        reason: reason.trim(),
        photo: itemImage,
        invoice: invoiceImage,
      });
      saved(result);
      toast.success("تم تحديث الصور وحفظ التغيير في الأرشيف");
      close();
      void Promise.all([
        kind === "asset"
          ? utils.inventory.assets.invalidate()
          : utils.inventory.custody.invalidate(),
        utils.records.reports.groupReceipt.invalidate(),
        utils.records.tracking.invalidate(),
        utils.records.archive.invalidate(),
        utils.records.audit.invalidate(),
      ]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حفظ الصور");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !saving) close();
      }}
    >
      <DialogContent
        dir="rtl"
        showCloseButton={!saving}
        className="sm:max-w-2xl max-h-[92dvh] overflow-y-auto max-sm:p-4"
      >
        <DialogHeader className="pr-7 text-right sm:text-right">
          <DialogTitle>إدارة الصور</DialogTitle>
          <DialogDescription>
            {data
              ? [data.name, data.code].filter(Boolean).join(" · ")
              : "صور السجل المعتمد"}
          </DialogDescription>
        </DialogHeader>
        {isLoading && <p role="status">جارٍ تحميل الصور…</p>}
        {error && (
          <p role="alert" className="text-destructive">
            {error.message}
          </p>
        )}
        {data && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <ImageField
                title={itemTitle}
                current={data.images.assetImagePath}
                file={photo}
                choose={setPhoto}
                zoom={setZoom}
                disabled={saving}
              />
              <ImageField
                title="صورة الفاتورة"
                current={data.images.invoiceImagePath}
                file={invoice}
                choose={setInvoice}
                zoom={setZoom}
                disabled={saving}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              JPG أو PNG أو WebP حتى 10 ميجابايت لكل صورة. تحتفظ المستندات
              المؤرشفة بصورها الأصلية.
            </p>
            <label className="space-y-2 text-sm font-medium">
              <span className="block">سبب التعديل (مطلوب)</span>
              <Textarea
                required
                disabled={saving}
                maxLength={500}
                placeholder="مثال، استبدال صورة الفاتورة بنسخة أوضح"
                value={reason}
                onChange={e => setReason(e.target.value)}
              />
            </label>
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer text-sm font-semibold">
                <History className="ml-1 inline size-4" />
                سجل الصور السابقة ({data.history.length})
              </summary>
              {!data.history.length && (
                <p className="mt-2 text-xs text-muted-foreground">
                  لم تتغير الصور بعد الاعتماد.
                </p>
              )}
              {data.history.map(change => (
                <div
                  key={change.id}
                  className="mt-3 space-y-2 border-t pt-3 text-sm"
                >
                  <div className="flex flex-wrap justify-between gap-2">
                    <b>{change.by || "—"}</b>
                    <span className="text-muted-foreground">
                      {new Date(change.at).toLocaleString(
                        "ar-SA-u-ca-gregory",
                        { timeZone: "Asia/Riyadh" }
                      )}
                    </span>
                  </div>
                  <p className="break-words">{change.reason}</p>
                  {(["assetImagePath", "invoiceImagePath"] as const).map(
                    key => {
                      if (change.previous[key] === change.images[key])
                        return null;
                      const title =
                        key === "assetImagePath" ? itemTitle : "صورة الفاتورة";
                      return (
                        <div key={key}>
                          <p className="font-medium">{title}</p>
                          <div className="grid grid-cols-2 gap-3 text-center text-xs">
                            <div>
                              قبل التعديل
                              <div className="mt-1 flex h-20 items-center justify-center bg-muted/30">
                                {preview(
                                  change.previous[key],
                                  title + " قبل التعديل",
                                  setZoom
                                )}
                              </div>
                            </div>
                            <div>
                              بعد التعديل
                              <div className="mt-1 flex h-20 items-center justify-center bg-muted/30">
                                {preview(
                                  change.images[key],
                                  title + " بعد التعديل",
                                  setZoom
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    }
                  )}
                </div>
              ))}
            </details>
            <div className="flex justify-end gap-2 sticky bottom-0 bg-background border-t pt-3">
              <Button variant="outline" onClick={close} disabled={saving}>
                إلغاء
              </Button>
              <Button disabled={!ready} onClick={save}>
                {saving ? (
                  <>
                    <Loader2 className="animate-spin" />
                    جارٍ الحفظ…
                  </>
                ) : (
                  "حفظ التغييرات"
                )}
              </Button>
            </div>
          </>
        )}
        {zoom && (
          <Dialog open onOpenChange={() => setZoom(undefined)}>
            <DialogContent dir="rtl" className="sm:max-w-3xl">
              <DialogTitle className="pr-7">معاينة الصورة</DialogTitle>
              <img
                className="max-h-[75vh] w-full object-contain"
                src={zoom}
                alt="معاينة الصورة"
              />
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
}

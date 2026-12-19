import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { escapeHtml as escape } from "@shared/html";
import { isDisplayImageUrl } from "@shared/imageUrls";
import { amount, money } from "@shared/depreciation";
import { formatSummaryMoney, summaryTypes } from "@shared/inventorySummary";
import styles from "./groupReceipt.css?raw";

export type Receipt =
  inferRouterOutputs<AppRouter>["records"]["reports"]["groupReceipt"];
type Row = Receipt["rows"][number];
export type Scope = keyof typeof summaryTypes;
export const printFields = {
  photo: "إظهار صورة الأصل أو العهدة",
  invoice: "إظهار صورة الفاتورة",
  unit: "إظهار قيمة الوحدة",
  total: "إظهار القيمة الإجمالية",
  notes: "إظهار الملاحظات",
  signatures: "إظهار التوقيعات",
  logo: "إظهار شعار المنشأة",
  pages: "إظهار ترقيم الصفحات",
};
export type PrintOptions = Record<keyof typeof printFields, boolean> & {
  organization: "auto" | "show" | "hide";
};
export const defaults: PrintOptions = {
  photo: true,
  invoice: false,
  unit: false,
  total: true,
  notes: false,
  signatures: true,
  organization: "auto",
  logo: true,
  pages: true,
};

export function scopeRows(rows: Row[], scope: Scope) {
  if (scope === "all") return rows;
  return rows.filter(
    row => row.kind === (scope === "assets" ? "asset" : "custody")
  );
}

const dimensions = { branch: "الفرع", department: "القسم", location: "الموقع" };
const keys = Object.keys(dimensions) as (keyof typeof dimensions)[];
const value = (text: string | null) => escape(text || "—");
const numeric = (text: string | number) =>
  `<bdi dir="ltr">${escape(text)}</bdi>`;
const field = (name: string, content: string) =>
  `<div><small>${name}</small><b>${content}</b></div>`;
const image = (url: string | null, label: string) =>
  url && isDisplayImageUrl(url)
    ? `<img src="${escape(url)}" alt="${label}" referrerpolicy="no-referrer">`
    : "";

function signature(title: string, name: string) {
  return `<div><strong>${title}</strong> ${escape(name)}
    <div class="line">التوقيع<i></i> التاريخ<i></i></div></div>`;
}

export function receiptHTML(
  data: Receipt,
  scope: Scope,
  options: PrintOptions
) {
  const { identity, employee } = data;
  const rows = scopeRows(data.rows, scope);
  if (!rows.length) throw new Error("لا توجد عناصر للطباعة");
  const title = options.photo
    ? "إقرار استلام جماعي مصوّر"
    : "إقرار استلام جماعي";
  const date = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(data.asOf));

  // Common details belong in the heading. Varying details stay with their items.
  const visible = keys.filter(
    key =>
      options.organization === "show" ||
      (options.organization === "auto" && rows.some(row => row[key]))
  );
  const common = visible.filter(key =>
    rows.every(row => row[key] === rows[0][key])
  );
  const varying = visible.filter(key => !common.includes(key));
  const head = (heading: string) => `<header><div class="brand">
    ${options.logo ? image(identity.logoUrl, "شعار المنشأة") : ""}
    <b>${escape(identity.systemName)}</b></div>
    <div class="date">تاريخ الإقرار<b>${escape(date)}</b></div></header>
    <div class="title"><h1>${heading}</h1><span>${summaryTypes[scope]}</span></div>
    <div class="recipient">${field("المستلم", value(employee.name))}
      ${field("الرقم الوظيفي", value(employee.code || employee.fingerprintId))}
      ${common.map(key => field(dimensions[key], value(rows[0][key]))).join("")}
    </div>`;
  const footer = `<footer><span>إدارة الأصول والعُهد</span><span>${title}</span>${options.pages ? '<span class="page"></span>' : ""}</footer>`;

  const columns: [string, number, (r: Row, i: number) => string][] = [
    ["م", 5, (_, i) => numeric(i + 1)],
  ];
  if (options.photo)
    columns.push(["الصورة", 10, r => image(r.photo, "صورة الصنف") || "—"]);
  columns.push(
    [
      "البيان",
      20,
      r => {
        const details = varying.map(
          key => dimensions[key] + " " + value(r[key])
        );
        return `<div class="item"><b>${value(r.name)}</b>
        ${details.length ? `<small>${details.join(" · ")}</small>` : ""}
        ${options.notes && r.notes ? `<small class="notes">${escape(r.notes)}</small>` : ""}</div>`;
      },
    ],
    ["الرمز", 16, r => numeric(r.code || "—")],
    ["النوع", 8, r => (r.kind === "asset" ? "أصل" : "عهدة")],
    ["الكمية", 8, r => numeric(r.count)],
    ["الحالة", 12, r => value(r.condition)]
  );
  if (options.unit)
    columns.push([
      "قيمة الوحدة",
      12,
      r => numeric(formatSummaryMoney(r.price)),
    ]);
  if (options.total)
    columns.push(["الإجمالي", 12, r => numeric(formatSummaryMoney(r.total))]);
  columns.push([
    "ملاحظات الاستلام",
    options.unit || options.total ? 16 : 21,
    () => '<div class="blank"></div>',
  ]);

  const width = columns.reduce((n, c) => n + c[1], 0);
  const table = `<table class="${options.photo ? "photos" : ""} ${options.unit && options.total ? "compact" : ""}">
    <colgroup>${columns.map(([, w]) => `<col style="width:${(100 * w) / width}%">`).join("")}</colgroup>
    <thead><tr>${columns.map(([label]) => `<th>${label}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((row, i) => `<tr>${columns.map(([, , cell]) => `<td>${cell(row, i)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

  const quantity = rows.reduce((n, r) => n + r.count, 0);
  const total = amount(rows.reduce((n, r) => n + money(r.total), 0n));
  const end = `<div class="end">
    ${options.total ? `<div class="sum"><strong>القيمة الإجمالية</strong><b>${numeric(formatSummaryMoney(total))} ريال سعودي</b></div>` : ""}
    <div class="statement"><strong>إقرار المستلم</strong>
      <p>أقرّ باستلام جميع الأصناف المبيّنة في هذا الإقرار، بالحالة الموضّحة لكل بند، مع مراعاة الملاحظات المدوّنة عند الاستلام.</p>
      <small>عدد السجلات ${numeric(rows.length)} &nbsp; / &nbsp; إجمالي الوحدات ${numeric(quantity)}${options.unit && !options.total ? " &nbsp; / &nbsp; القيم بالريال السعودي" : ""}</small>
    </div>
    ${options.signatures ? `<div class="signatures">${signature("المستلم", employee.name)}${signature("مسؤول العُهد", identity.custodyOfficerName)}</div>` : ""}
    </div>`;

  const invoices = options.invoice
    ? rows.flatMap((row, i) => {
        const img = image(row.invoice, "صورة الفاتورة");
        return img
          ? [
              `<figure>${img}<figcaption>${numeric(i + 1)} · ${value(row.name)} · ${numeric(row.code || "—")}</figcaption></figure>`,
            ]
          : [];
      })
    : [];
  const annex = [];
  for (let i = 0; i < invoices.length; i += 4) {
    annex.push(`<section>${head("ملحق صور الفواتير")}
      <div class="invoices">${invoices.slice(i, i + 4).join("")}</div>${footer}</section>`);
  }
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
    <title>${title} - ${value(employee.name)}</title><style>${styles}</style></head>
    <body><section>${head(title)}<main>${table}${end}</main>${footer}</section>${annex.join("")}</body></html>`;
}

// Measure real rows after images and fonts load. A4 pages use the same layout on screen and paper.
export function paginateReceipt(doc: Document) {
  doc.body.style.removeProperty("--scale");
  let sheet = doc.querySelector("section")!;
  const end = sheet.querySelector<HTMLElement>(".end")!;
  const rows = Array.from(sheet.querySelectorAll("tbody tr"));
  const failed = Array.from(doc.images).filter(img => !img.naturalWidth);
  failed.forEach(img => img.replaceWith("تعذّر عرض الصورة"));
  end.remove();
  sheet.querySelector("tbody")!.replaceChildren();
  const template = sheet.cloneNode(true) as HTMLElement;
  const next = () => {
    const copy = template.cloneNode(true) as HTMLElement;
    sheet.after(copy);
    sheet = copy;
  };
  const fits = () =>
    sheet.querySelector("main")!.getBoundingClientRect().bottom <=
    sheet.querySelector("footer")!.getBoundingClientRect().top - 6;
  for (const row of rows) {
    sheet.querySelector("tbody")!.append(row);
    if (!fits() && sheet.querySelector("tbody")!.children.length > 1) {
      next();
      sheet.querySelector("tbody")!.append(row);
    }
    if (!fits())
      throw new Error(
        "بيانات أحد البنود أطول من الصفحة. جرّب إخفاء الملاحظات أو القيم."
      );
  }
  sheet.querySelector("main")!.append(end);
  if (!fits()) {
    const last = rows[rows.length - 1];
    end.remove();
    const moveLast = sheet.querySelector("tbody")!.children.length > 1;
    next();
    if (moveLast) sheet.querySelector("tbody")!.append(last);
    else sheet.querySelector("table")!.remove();
    sheet.querySelector("main")!.append(end);
    if (!fits()) throw new Error("تعذّر تنسيق الإقرار. جرّب إخفاء الملاحظات.");
  }
  const sheets = doc.querySelectorAll("section");
  sheets.forEach((page, i) => {
    const invoices = page.querySelector<HTMLElement>(".invoices");
    if (invoices) {
      const available =
        page.querySelector("footer")!.getBoundingClientRect().top -
        invoices.getBoundingClientRect().top -
        12;
      invoices.style.height = `${available}px`;
    }
    const number = page.querySelector(".page");
    if (number) number.textContent = `صفحة ${i + 1} من ${sheets.length}`;
  });
  return { pages: sheets.length, failed: failed.length };
}

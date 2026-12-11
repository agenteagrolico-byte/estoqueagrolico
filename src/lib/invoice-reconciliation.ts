import type { InvoiceDetail, InvoiceDocumentFields, InvoiceItemFields } from "../types";

type Field = { key: string; label: string; kind?: string; stockCritical?: boolean };
export type InvoiceConflict = {
  itemId?: string;
  field: string;
  label: string;
  mine: unknown;
  current: unknown;
  locked: boolean;
};

function comparable(value: unknown, field: Field) {
  if (value == null || value === "") return "";
  if (field.kind === "number" && Number.isFinite(Number(value))) return String(Number(value));
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function reconcileInvoice(
  original: InvoiceDetail, latest: InvoiceDetail, documentForm: InvoiceDocumentFields,
  itemForms: InvoiceItemFields[], headers: Field[], fields: Field[],
) {
  const document = {...latest.document};
  const items = latest.items.map(row => ({...row}));
  const conflicts: InvoiceConflict[] = [];
  let dirty = false;

  function merge(
    base: Record<string, unknown>, draft: Record<string, unknown>,
    target: Record<string, unknown> | undefined, editable: Field[], itemId?: string,
  ) {
    for (const field of editable) {
      const key = field.key;
      const mine = comparable(draft[key], field);
      if (mine === comparable(base[key], field) || (target && mine === comparable(target[key], field))) continue;
      const locked = latest.document.panel_validation_status !== "pending" ||
        !target || Boolean(field.stockCritical && target.stock_registered);
      if (locked || comparable(target?.[key], field) !== comparable(base[key], field)) {
        conflicts.push({
          itemId, field:key, label: itemId ? `Item ${base.item_index} · ${field.label}` : field.label,
          mine:draft[key], current:target ? target[key] : "Item removido da nota", locked,
        });
      } else if (target) {
        target[key] = draft[key];
        dirty = true;
      }
    }
  }
  merge(original.document, documentForm, document, headers);
  const originals = new Map(original.items.map(row => [row.id, row]));
  const latestById = new Map(items.map(row => [row.id, row]));
  for (const draft of itemForms) {
    const base = originals.get(draft.id);
    if (base) merge(base, draft, latestById.get(draft.id), fields, draft.id);
  }
  return {document, items, conflicts, dirty};
}

export function showInvoiceValue(value: unknown) {
  if (value == null || value === "") return "Em branco";
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

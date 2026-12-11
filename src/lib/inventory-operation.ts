import type { ItemForm, StockItem } from "../types";

export type Direction = "in" | "out" | "set";
type Attachment = { id: string; file: File; uploaded: boolean; attached: boolean };
export type InventoryOperation = {
  scope: string;
  id: string;
  form: ItemForm;
  payload: Record<string, unknown>;
  stockItemId: string | null;
  attachments: Attachment[];
};

// File objects and the exact submitted payload survive a reload, including a
// disconnected response after the server has already committed the mutation.
async function journal<T>(
  mode: IDBTransactionMode,
  perform: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("agrolico-inventory-operations", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("pending", { keyPath: "scope" });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("pending", mode);
      const request = perform(tx.objectStore("pending"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error("Falha ao guardar a operação neste navegador."));
    });
  } finally {
    db.close();
  }
}

export function pendingOperation(scope: string): Promise<InventoryOperation | undefined> {
  return journal("readonly", store => store.get(scope));
}

export function retainOperation(operation: InventoryOperation, first = false) {
  return journal("readwrite", store => first ? store.add(operation) : store.put(operation));
}

export function releaseOperation(scope: string) {
  return journal("readwrite", store => store.delete(scope));
}

export function adjustmentPackage(item: StockItem | null) {
  if (!item) return null;
  const native = item.unit.trim().toUpperCase();
  if (native === "L" || native === "KG") return null;
  const volume = item.package_volume_liters ?? item.gallon_volume_liters ?? 0;
  const mass = item.package_mass_kg ?? 0;
  if (volume > 0 && mass <= 0) return { size: volume, unit: "L" };
  if (mass > 0 && volume <= 0) return { size: mass, unit: "KG" };
  return null;
}

export function adjustmentPreview(balance: number, value: string, factor: number, direction: Direction) {
  if (!value.trim()) return null;
  const input = Number(value);
  const raw = input / factor;
  const amount = Math.round(raw * 10000) / 10000;
  const result = direction === "set" ? amount : balance + (direction === "out" ? -amount : amount);
  let error = "";
  if (!Number.isFinite(input) || input < 0 || (input === 0 && direction !== "set"))
    error = "Informe uma quantidade válida para a movimentação.";
  else if (Math.abs(amount * factor - input) > Number.EPSILON * Math.max(1, input) * 8)
    error = "Use uma quantidade que corresponda a até quatro casas decimais na unidade do lote.";
  else if (result < 0)
    error = "A saída é maior que o saldo disponível.";
  return { amount, result: Math.round(result * 10000) / 10000, error };
}

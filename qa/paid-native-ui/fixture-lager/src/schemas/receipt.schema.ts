import { HttpsError } from "firebase-functions/v2/https";
import type { InventoryUnit } from "./inventory.schema";

const inventoryUnits: InventoryUnit[] = ["pcs", "kg", "g", "l", "ml", "box", "case"];

export interface CreateReceiptDraftRequest {
  companyId: string;
  locationId: string;
  supplierId?: string;
  receivedAt?: Date;
  note?: string;
  documentIds: string[];
}

export interface UpdateReceiptDraftRequest {
  companyId: string;
  receiptId: string;
  patch: {
    supplierId?: string | null;
    receivedAt?: Date | null;
    note?: string | null;
    documentIds?: string[];
  };
}

export interface ReceiptLineRequest {
  companyId: string;
  receiptId: string;
  itemId: string;
  quantity: number;
  unit: InventoryUnit;
  unitCost?: number;
  expiryDate?: Date;
  batchNo?: string;
}

export interface ReceiptEntityRequest {
  companyId: string;
  receiptId: string;
}

export interface RemoveReceiptLineRequest extends ReceiptEntityRequest {
  lineId: string;
}

export function parseCreateReceiptDraftRequest(data: unknown): CreateReceiptDraftRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    locationId: requiredString(object.locationId, "locationId"),
    supplierId: optionalString(object.supplierId, "supplierId"),
    receivedAt: optionalDate(object.receivedAt, "receivedAt"),
    note: optionalString(object.note, "note"),
    documentIds: optionalStringArray(object.documentIds, "documentIds"),
  };
}

export function parseUpdateReceiptDraftRequest(data: unknown): UpdateReceiptDraftRequest {
  const object = objectValue(data);
  const patch: UpdateReceiptDraftRequest["patch"] = {};

  if ("supplierId" in object) {
    patch.supplierId = optionalNullableString(object.supplierId, "supplierId");
  }

  if ("receivedAt" in object) {
    patch.receivedAt = optionalNullableDate(object.receivedAt, "receivedAt");
  }

  if ("note" in object) {
    patch.note = optionalNullableString(object.note, "note");
  }

  if ("documentIds" in object) {
    patch.documentIds = optionalStringArray(object.documentIds, "documentIds");
  }

  if (Object.keys(patch).length === 0) {
    throw new HttpsError("invalid-argument", "At least one draft field is required.");
  }

  return {
    companyId: requiredString(object.companyId, "companyId"),
    receiptId: requiredString(object.receiptId, "receiptId"),
    patch,
  };
}

export function parseAddReceiptLineRequest(data: unknown): ReceiptLineRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    receiptId: requiredString(object.receiptId, "receiptId"),
    itemId: requiredString(object.itemId, "itemId"),
    quantity: positiveNumber(object.quantity, "quantity"),
    unit: requiredUnit(object.unit, "unit"),
    unitCost: optionalNonNegativeNumber(object.unitCost, "unitCost"),
    expiryDate: optionalDate(object.expiryDate, "expiryDate"),
    batchNo: optionalString(object.batchNo, "batchNo"),
  };
}

export function parseRemoveReceiptLineRequest(data: unknown): RemoveReceiptLineRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    receiptId: requiredString(object.receiptId, "receiptId"),
    lineId: requiredString(object.lineId, "lineId"),
  };
}

export function parseReceiptEntityRequest(data: unknown): ReceiptEntityRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    receiptId: requiredString(object.receiptId, "receiptId"),
  };
}

function objectValue(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpsError("invalid-argument", "Request data must be an object.");
  }

  return data as Record<string, unknown>;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HttpsError("invalid-argument", `${field} is required.`);
  }

  return value.trim();
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new HttpsError("invalid-argument", `${field} must be a string.`);
  }

  return value.trim();
}

function optionalNullableString(value: unknown, field: string): string | null | undefined {
  if (value === null) {
    return null;
  }

  return optionalString(value, field);
}

function optionalStringArray(value: unknown, field: string): string[] {
  if (value === undefined || value === null) {
    return [];
  }

  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim().length > 0)) {
    throw new HttpsError("invalid-argument", `${field} must be an array of strings.`);
  }

  return value.map((item) => item.trim());
}

function requiredUnit(value: unknown, field: string): InventoryUnit {
  if (typeof value !== "string" || !inventoryUnits.includes(value as InventoryUnit)) {
    throw new HttpsError("invalid-argument", `${field} is invalid.`);
  }

  return value as InventoryUnit;
}

function positiveNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new HttpsError("invalid-argument", `${field} must be greater than 0.`);
  }

  return value;
}

function optionalNonNegativeNumber(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new HttpsError("invalid-argument", `${field} must be a non-negative number.`);
  }

  return value;
}

function optionalDate(value: unknown, field: string): Date | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  return dateValue(value, field);
}

function optionalNullableDate(value: unknown, field: string): Date | null | undefined {
  if (value === null) {
    return null;
  }

  return optionalDate(value, field);
}

function dateValue(value: unknown, field: string): Date {
  const date = value instanceof Date ? value : new Date(String(value));

  if (Number.isNaN(date.getTime())) {
    throw new HttpsError("invalid-argument", `${field} must be a valid date.`);
  }

  return date;
}

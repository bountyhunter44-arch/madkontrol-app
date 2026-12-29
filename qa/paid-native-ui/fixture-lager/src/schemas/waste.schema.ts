import { HttpsError } from "firebase-functions/v2/https";
import type { InventoryUnit } from "./inventory.schema";

export type WasteReason = "expired" | "damaged" | "productionWaste" | "theft" | "unknown" | "other";

const wasteReasons: WasteReason[] = ["expired", "damaged", "productionWaste", "theft", "unknown", "other"];
const inventoryUnits: InventoryUnit[] = ["pcs", "kg", "g", "l", "ml", "box", "case"];

export interface CreateWasteDraftRequest {
  companyId: string;
  locationId: string;
  reason: WasteReason;
  occurredAt?: Date;
  note?: string;
}

export interface UpdateWasteDraftRequest {
  companyId: string;
  wasteId: string;
  patch: {
    occurredAt?: Date | null;
    reason?: WasteReason;
    note?: string | null;
  };
}

export interface WasteLineRequest {
  companyId: string;
  wasteId: string;
  itemId: string;
  quantity: number;
  unit: InventoryUnit;
  note?: string;
}

export interface WasteEntityRequest {
  companyId: string;
  wasteId: string;
}

export interface RemoveWasteLineRequest extends WasteEntityRequest {
  lineId: string;
}

export function parseCreateWasteDraftRequest(data: unknown): CreateWasteDraftRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    locationId: requiredString(object.locationId, "locationId"),
    reason: requiredWasteReason(object.reason, "reason"),
    occurredAt: optionalDate(object.occurredAt, "occurredAt"),
    note: optionalString(object.note, "note"),
  };
}

export function parseUpdateWasteDraftRequest(data: unknown): UpdateWasteDraftRequest {
  const object = objectValue(data);
  const patch: UpdateWasteDraftRequest["patch"] = {};

  if ("occurredAt" in object) {
    patch.occurredAt = optionalNullableDate(object.occurredAt, "occurredAt");
  }

  if ("reason" in object) {
    patch.reason = requiredWasteReason(object.reason, "reason");
  }

  if ("note" in object) {
    patch.note = optionalNullableString(object.note, "note");
  }

  if (Object.keys(patch).length === 0) {
    throw new HttpsError("invalid-argument", "At least one draft field is required.");
  }

  return {
    companyId: requiredString(object.companyId, "companyId"),
    wasteId: requiredString(object.wasteId, "wasteId"),
    patch,
  };
}

export function parseAddWasteLineRequest(data: unknown): WasteLineRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    wasteId: requiredString(object.wasteId, "wasteId"),
    itemId: requiredString(object.itemId, "itemId"),
    quantity: positiveNumber(object.quantity, "quantity"),
    unit: requiredUnit(object.unit, "unit"),
    note: optionalString(object.note, "note"),
  };
}

export function parseRemoveWasteLineRequest(data: unknown): RemoveWasteLineRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    wasteId: requiredString(object.wasteId, "wasteId"),
    lineId: requiredString(object.lineId, "lineId"),
  };
}

export function parseWasteEntityRequest(data: unknown): WasteEntityRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    wasteId: requiredString(object.wasteId, "wasteId"),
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

function requiredWasteReason(value: unknown, field: string): WasteReason {
  if (typeof value !== "string" || !wasteReasons.includes(value as WasteReason)) {
    throw new HttpsError("invalid-argument", `${field} is invalid.`);
  }

  return value as WasteReason;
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

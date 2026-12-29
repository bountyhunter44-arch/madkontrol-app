import { HttpsError } from "firebase-functions/v2/https";

export interface CreateStockCountRequest {
  companyId: string;
  locationId: string;
  countedAt?: Date;
  note?: string;
}

export interface UpdateStockCountRequest {
  companyId: string;
  countId: string;
  patch: {
    countedAt?: Date | null;
    note?: string | null;
  };
}

export interface StockCountLineRequest {
  companyId: string;
  countId: string;
  itemId: string;
  countedQuantity: number;
}

export interface StockCountEntityRequest {
  companyId: string;
  countId: string;
}

export interface RemoveStockCountLineRequest extends StockCountEntityRequest {
  lineId: string;
}

export function parseCreateStockCountRequest(data: unknown): CreateStockCountRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    locationId: requiredString(object.locationId, "locationId"),
    countedAt: optionalDate(object.countedAt, "countedAt"),
    note: optionalString(object.note, "note"),
  };
}

export function parseUpdateStockCountRequest(data: unknown): UpdateStockCountRequest {
  const object = objectValue(data);
  const patch: UpdateStockCountRequest["patch"] = {};

  if ("countedAt" in object) {
    patch.countedAt = optionalNullableDate(object.countedAt, "countedAt");
  }

  if ("note" in object) {
    patch.note = optionalNullableString(object.note, "note");
  }

  if (Object.keys(patch).length === 0) {
    throw new HttpsError("invalid-argument", "At least one draft field is required.");
  }

  return {
    companyId: requiredString(object.companyId, "companyId"),
    countId: requiredString(object.countId, "countId"),
    patch,
  };
}

export function parseAddStockCountLineRequest(data: unknown): StockCountLineRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    countId: requiredString(object.countId, "countId"),
    itemId: requiredString(object.itemId, "itemId"),
    countedQuantity: nonNegativeNumber(object.countedQuantity, "countedQuantity"),
  };
}

export function parseRemoveStockCountLineRequest(data: unknown): RemoveStockCountLineRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    countId: requiredString(object.countId, "countId"),
    lineId: requiredString(object.lineId, "lineId"),
  };
}

export function parseStockCountEntityRequest(data: unknown): StockCountEntityRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    countId: requiredString(object.countId, "countId"),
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

function nonNegativeNumber(value: unknown, field: string): number {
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

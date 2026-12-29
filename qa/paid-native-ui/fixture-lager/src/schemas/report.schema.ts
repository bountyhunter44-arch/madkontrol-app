import { HttpsError } from "firebase-functions/v2/https";
import type { InventoryMovementSourceType, InventoryMovementType } from "./inventory.schema";

export interface LocationReportRequest {
  companyId: string;
  locationId: string;
  activeOnly?: boolean;
}

export interface InventoryItemReportRequest {
  companyId: string;
  locationId: string;
  itemId: string;
}

export interface MovementReportRequest {
  companyId: string;
  locationId: string;
  itemId?: string;
  type?: InventoryMovementType;
  sourceType?: InventoryMovementSourceType;
  dateFrom?: Date;
  dateTo?: Date;
  limit: number;
}

export interface DateRangeLocationReportRequest {
  companyId: string;
  locationId: string;
  dateFrom?: Date;
  dateTo?: Date;
}

const movementTypes: InventoryMovementType[] = [
  "receipt",
  "countAdjustment",
  "waste",
  "correction",
  "transferIn",
  "transferOut",
  "productionConsumption",
];
const sourceTypes: InventoryMovementSourceType[] = ["receiving", "stockCount", "waste", "manual", "import", "posKitchen"];

export function parseLocationReportRequest(data: unknown): LocationReportRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    locationId: requiredString(object.locationId, "locationId"),
    activeOnly: optionalBoolean(object.activeOnly, "activeOnly"),
  };
}

export function parseInventoryItemReportRequest(data: unknown): InventoryItemReportRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    locationId: requiredString(object.locationId, "locationId"),
    itemId: requiredString(object.itemId, "itemId"),
  };
}

export function parseMovementReportRequest(data: unknown): MovementReportRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    locationId: requiredString(object.locationId, "locationId"),
    itemId: optionalString(object.itemId, "itemId"),
    type: optionalMovementType(object.type, "type"),
    sourceType: optionalSourceType(object.sourceType, "sourceType"),
    dateFrom: optionalDate(object.dateFrom, "dateFrom"),
    dateTo: optionalDate(object.dateTo, "dateTo"),
    limit: cappedLimit(object.limit),
  };
}

export function parseDateRangeLocationReportRequest(data: unknown): DateRangeLocationReportRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    locationId: requiredString(object.locationId, "locationId"),
    dateFrom: optionalDate(object.dateFrom, "dateFrom"),
    dateTo: optionalDate(object.dateTo, "dateTo"),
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

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "boolean") {
    throw new HttpsError("invalid-argument", `${field} must be a boolean.`);
  }

  return value;
}

function optionalMovementType(value: unknown, field: string): InventoryMovementType | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "string" || !movementTypes.includes(value as InventoryMovementType)) {
    throw new HttpsError("invalid-argument", `${field} is invalid.`);
  }

  return value as InventoryMovementType;
}

function optionalSourceType(value: unknown, field: string): InventoryMovementSourceType | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== "string" || !sourceTypes.includes(value as InventoryMovementSourceType)) {
    throw new HttpsError("invalid-argument", `${field} is invalid.`);
  }

  return value as InventoryMovementSourceType;
}

function optionalDate(value: unknown, field: string): Date | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  const date = value instanceof Date ? value : new Date(String(value));

  if (Number.isNaN(date.getTime())) {
    throw new HttpsError("invalid-argument", `${field} must be a valid date.`);
  }

  return date;
}

function cappedLimit(value: unknown): number {
  if (value === undefined || value === null) {
    return 50;
  }

  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new HttpsError("invalid-argument", "limit must be a positive integer.");
  }

  return Math.min(value, 200);
}

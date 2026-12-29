import { HttpsError } from "firebase-functions/v2/https";

export type InventoryUnit = "pcs" | "kg" | "g" | "l" | "ml" | "box" | "case";

export type InventoryMovementType =
  | "receipt"
  | "countAdjustment"
  | "waste"
  | "correction"
  | "transferIn"
  | "transferOut"
  | "productionConsumption";

export type InventoryMovementSourceType =
  | "receiving"
  | "stockCount"
  | "waste"
  | "manual"
  | "import"
  | "posKitchen";

export interface InventorySnapshot {
  itemId: string;
  locationId: string;
  quantityOnHand: number;
  reservedQuantity: number;
  averageCost?: number;
}

export interface InventoryMovementInput {
  companyId: string;
  itemId: string;
  locationId: string;
  type: InventoryMovementType;
  quantityDelta: number;
  unit: InventoryUnit;
  sourceType: InventoryMovementSourceType;
  createdBy: string;
  reason?: string;
  sourceId?: string;
  documentId?: string;
  supplierId?: string;
}

export interface AdjustInventoryRequest {
  companyId: string;
  locationId: string;
  itemId: string;
  quantityDelta: number;
  unit: InventoryUnit;
  reason?: string;
}

const inventoryUnits: InventoryUnit[] = ["pcs", "kg", "g", "l", "ml", "box", "case"];

export function parseAdjustInventoryRequest(data: unknown): AdjustInventoryRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    locationId: requiredString(object.locationId, "locationId"),
    itemId: requiredString(object.itemId, "itemId"),
    quantityDelta: requiredQuantityDelta(object.quantityDelta),
    unit: requiredUnit(object.unit, "unit"),
    reason: optionalString(object.reason, "reason"),
  };
}

export function assertValidQuantityDelta(quantityDelta: number): void {
  if (!Number.isFinite(quantityDelta) || quantityDelta === 0) {
    throw new HttpsError("invalid-argument", "quantityDelta must be a non-zero finite number.");
  }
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

function requiredUnit(value: unknown, field: string): InventoryUnit {
  if (typeof value !== "string" || !inventoryUnits.includes(value as InventoryUnit)) {
    throw new HttpsError("invalid-argument", `${field} is invalid.`);
  }

  return value as InventoryUnit;
}

function requiredQuantityDelta(value: unknown): number {
  if (typeof value !== "number") {
    throw new HttpsError("invalid-argument", "quantityDelta must be a number.");
  }

  assertValidQuantityDelta(value);
  return value;
}

import { HttpsError } from "firebase-functions/v2/https";
import type { InventoryUnit } from "./inventory.schema";

const inventoryUnits: InventoryUnit[] = ["pcs", "kg", "g", "l", "ml", "box", "case"];

export interface CreateItemRequest {
  companyId: string;
  item: ItemWriteData;
}

export interface UpdateItemRequest {
  companyId: string;
  itemId: string;
  patch: Partial<ItemWriteData>;
}

export interface CreateSupplierRequest {
  companyId: string;
  supplier: SupplierWriteData;
}

export interface UpdateSupplierRequest {
  companyId: string;
  supplierId: string;
  patch: Partial<SupplierWriteData>;
}

export interface ArchiveRequest {
  companyId: string;
  entityId: string;
  archiveReason?: string;
}

export interface RestoreRequest {
  companyId: string;
  entityId: string;
}

export interface ItemWriteData {
  name: string;
  unit: InventoryUnit;
  libraryItemId?: string;
  sku?: string;
  barcode?: string;
  category?: string;
  supplierIds: string[];
  minStockByLocation?: Record<string, number>;
}

export interface SupplierWriteData {
  name: string;
  cvr?: string;
  email?: string;
  phone?: string;
  address?: string;
  contactPerson?: string;
}

export function parseCreateItemRequest(data: unknown): CreateItemRequest {
  const object = objectValue(data);
  const companyId = requiredString(object.companyId, "companyId");

  return {
    companyId,
    item: parseItemPayload(requiredObject(object.item, "item"), false),
  };
}

export function parseUpdateItemRequest(data: unknown): UpdateItemRequest {
  const object = objectValue(data);
  const companyId = requiredString(object.companyId, "companyId");
  const itemId = requiredString(object.itemId, "itemId");
  const patch = parseItemPayload(requiredObject(object.patch, "patch"), true);

  ensurePatchHasFields(patch);

  return {
    companyId,
    itemId,
    patch,
  };
}

export function parseCreateSupplierRequest(data: unknown): CreateSupplierRequest {
  const object = objectValue(data);
  const companyId = requiredString(object.companyId, "companyId");

  return {
    companyId,
    supplier: parseSupplierPayload(requiredObject(object.supplier, "supplier"), false),
  };
}

export function parseUpdateSupplierRequest(data: unknown): UpdateSupplierRequest {
  const object = objectValue(data);
  const companyId = requiredString(object.companyId, "companyId");
  const supplierId = requiredString(object.supplierId, "supplierId");
  const patch = parseSupplierPayload(requiredObject(object.patch, "patch"), true);

  ensurePatchHasFields(patch);

  return {
    companyId,
    supplierId,
    patch,
  };
}

export function parseArchiveRequest(data: unknown, idField: "itemId" | "supplierId"): ArchiveRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    entityId: requiredString(object[idField], idField),
    archiveReason: optionalString(object.archiveReason, "archiveReason"),
  };
}

export function parseRestoreRequest(data: unknown, idField: "itemId" | "supplierId"): RestoreRequest {
  const object = objectValue(data);

  return {
    companyId: requiredString(object.companyId, "companyId"),
    entityId: requiredString(object[idField], idField),
  };
}

function parseItemPayload(object: Record<string, unknown>, partial: false): ItemWriteData;
function parseItemPayload(object: Record<string, unknown>, partial: true): Partial<ItemWriteData>;
function parseItemPayload(object: Record<string, unknown>, partial: boolean): Partial<ItemWriteData> {
  rejectManagedFields(object);
  const item: Partial<ItemWriteData> = {};

  if (!partial || "name" in object) {
    item.name = requiredString(object.name, "item.name");
  }

  if (!partial || "unit" in object) {
    item.unit = requiredUnit(object.unit, "item.unit");
  }

  for (const field of ["libraryItemId", "sku", "barcode", "category"] as const) {
    if (field in object) {
      const value = optionalString(object[field], `item.${field}`);

      if (value !== undefined) {
        item[field] = value;
      }
    }
  }

  if (!partial || "supplierIds" in object) {
    item.supplierIds = optionalStringArray(object.supplierIds, "item.supplierIds");
  }

  if ("minStockByLocation" in object) {
    item.minStockByLocation = optionalNumberMap(object.minStockByLocation, "item.minStockByLocation");
  }

  return item;
}

function parseSupplierPayload(object: Record<string, unknown>, partial: false): SupplierWriteData;
function parseSupplierPayload(object: Record<string, unknown>, partial: true): Partial<SupplierWriteData>;
function parseSupplierPayload(object: Record<string, unknown>, partial: boolean): Partial<SupplierWriteData> {
  rejectManagedFields(object);
  const supplier: Partial<SupplierWriteData> = {};

  if (!partial || "name" in object) {
    supplier.name = requiredString(object.name, "supplier.name");
  }

  for (const field of ["cvr", "email", "phone", "address", "contactPerson"] as const) {
    if (field in object) {
      const value = optionalString(object[field], `supplier.${field}`);

      if (value !== undefined) {
        supplier[field] = value;
      }
    }
  }

  return supplier;
}

function rejectManagedFields(object: Record<string, unknown>): void {
  const managedFields = [
    "active",
    "archivedAt",
    "archivedBy",
    "archiveReason",
    "createdAt",
    "createdBy",
    "deletedAt",
    "deletedBy",
    "restoredAt",
    "restoredBy",
    "updatedAt",
    "updatedBy",
  ];

  for (const field of managedFields) {
    if (field in object) {
      throw new HttpsError("invalid-argument", `${field} is managed by the backend.`);
    }
  }
}

function objectValue(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpsError("invalid-argument", "Request data must be an object.");
  }

  return data as Record<string, unknown>;
}

function requiredObject(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpsError("invalid-argument", `${field} must be an object.`);
  }

  return value as Record<string, unknown>;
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

function optionalStringArray(value: unknown, field: string): string[] {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim().length > 0)) {
    throw new HttpsError("invalid-argument", `${field} must be an array of strings.`);
  }

  return value.map((item) => item.trim());
}

function optionalNumberMap(value: unknown, field: string): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpsError("invalid-argument", `${field} must be a map.`);
  }

  const entries = Object.entries(value as Record<string, unknown>);

  for (const [key, numberValue] of entries) {
    if (key.trim().length === 0 || typeof numberValue !== "number" || numberValue < 0 || !Number.isFinite(numberValue)) {
      throw new HttpsError("invalid-argument", `${field} must contain non-negative finite numbers.`);
    }
  }

  return value as Record<string, number>;
}

function ensurePatchHasFields(patch: Record<string, unknown>): void {
  if (Object.keys(patch).length === 0) {
    throw new HttpsError("invalid-argument", "Patch must contain at least one field.");
  }
}

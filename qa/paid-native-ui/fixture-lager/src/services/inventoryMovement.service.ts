import type { DocumentData, Firestore, Transaction } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import type {
  InventoryMovementInput,
  InventorySnapshot,
} from "../schemas/inventory.schema";
import { HttpsError } from "firebase-functions/v2/https";
import { writeAuditLogInTransaction } from "./auditLog.service";

export function inventoryDocumentId(locationId: string, itemId: string): string {
  return `${locationId}_${itemId}`;
}

export function createInventoryMovementData(
  input: InventoryMovementInput,
  snapshot: InventorySnapshot,
): Record<string, unknown> {
  const quantityAfter = snapshot.quantityOnHand + input.quantityDelta;

  return {
    itemId: input.itemId,
    locationId: input.locationId,
    type: input.type,
    quantityDelta: input.quantityDelta,
    quantityBefore: snapshot.quantityOnHand,
    quantityAfter,
    unit: input.unit,
    reason: input.reason ?? null,
    sourceType: input.sourceType,
    sourceId: input.sourceId ?? null,
    documentId: input.documentId ?? null,
    supplierId: input.supplierId ?? null,
    createdBy: input.createdBy,
    createdAt: FieldValue.serverTimestamp(),
  };
}

export interface InventoryMovementResult {
  inventoryId: string;
  movementId: string;
  quantityBefore: number;
  quantityAfter: number;
}

export async function recordInventoryMovement(
  db: Firestore,
  input: InventoryMovementInput,
): Promise<InventoryMovementResult> {
  const inventoryId = inventoryDocumentId(input.locationId, input.itemId);
  const inventoryRef = db
    .collection("companies")
    .doc(input.companyId)
    .collection("inventory")
    .doc(inventoryId);
  const movementRef = db
    .collection("companies")
    .doc(input.companyId)
    .collection("inventoryMovements")
    .doc();

  return db.runTransaction(async (transaction) => {
    const inventorySnapshot = await transaction.get(inventoryRef);
    const currentInventory = readInventorySnapshot(input, inventorySnapshot.data());
    const result = writeInventoryMovementInTransaction(db, transaction, input, currentInventory, movementRef.id);

    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: input.createdBy,
      action: "inventory.adjust",
      entityType: "inventory",
      entityId: inventoryId,
      before: {
        quantityOnHand: currentInventory.quantityOnHand,
        reservedQuantity: currentInventory.reservedQuantity,
      },
      after: {
        quantityOnHand: result.quantityAfter,
        movementId: movementRef.id,
      },
      metadata: {
        itemId: input.itemId,
        locationId: input.locationId,
        movementType: input.type,
        sourceType: input.sourceType,
        reason: input.reason ?? null,
      },
    });

    return result;
  });
}

export function writeInventoryMovementInTransaction(
  db: Firestore,
  transaction: Transaction,
  input: InventoryMovementInput,
  snapshot: InventorySnapshot,
  movementId?: string,
): InventoryMovementResult {
  const inventoryId = inventoryDocumentId(input.locationId, input.itemId);
  const inventoryRef = db
    .collection("companies")
    .doc(input.companyId)
    .collection("inventory")
    .doc(inventoryId);
  const movementRef = movementId
    ? db.collection("companies").doc(input.companyId).collection("inventoryMovements").doc(movementId)
    : db.collection("companies").doc(input.companyId).collection("inventoryMovements").doc();
  const quantityAfter = snapshot.quantityOnHand + input.quantityDelta;

  if (quantityAfter < 0) {
    throw new HttpsError(
      "failed-precondition",
      "Inventory adjustment denied because stock cannot become negative.",
    );
  }

  transaction.set(movementRef, createInventoryMovementData(input, snapshot));
  transaction.set(
    inventoryRef,
    {
      itemId: input.itemId,
      locationId: input.locationId,
      quantityOnHand: quantityAfter,
      reservedQuantity: snapshot.reservedQuantity,
      averageCost: snapshot.averageCost ?? null,
      lastMovementAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: input.createdBy,
    },
    { merge: true },
  );

  return {
    inventoryId,
    movementId: movementRef.id,
    quantityBefore: snapshot.quantityOnHand,
    quantityAfter,
  };
}

export function readInventorySnapshot(
  input: InventoryMovementInput,
  data: DocumentData | undefined,
): InventorySnapshot {
  if (!data) {
    return {
      itemId: input.itemId,
      locationId: input.locationId,
      quantityOnHand: 0,
      reservedQuantity: 0,
    };
  }

  return {
    itemId: input.itemId,
    locationId: input.locationId,
    quantityOnHand: numberOrDefault(data.quantityOnHand, 0),
    reservedQuantity: numberOrDefault(data.reservedQuantity, 0),
    averageCost: typeof data.averageCost === "number" ? data.averageCost : undefined,
  };
}

function numberOrDefault(value: unknown, defaultValue: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : defaultValue;
}

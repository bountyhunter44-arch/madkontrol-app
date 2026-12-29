import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { HttpsError } from "firebase-functions/v2/https";
import {
  parseAddStockCountLineRequest,
  parseCreateStockCountRequest,
  parseRemoveStockCountLineRequest,
  parseStockCountEntityRequest,
  parseUpdateStockCountRequest,
} from "../schemas/stockCount.schema";
import type { InventoryUnit } from "../schemas/inventory.schema";
import {
  inventoryDocumentId,
  readInventorySnapshot,
  writeInventoryMovementInTransaction,
} from "../services/inventoryMovement.service";
import { writeAuditLogInTransaction } from "../services/auditLog.service";
import {
  assertLocationAccess,
  requireCompanyRole,
} from "../services/permissions.service";

type StockCountRequest = Pick<CallableRequest, "auth" | "data">;

const draftRoles = ["owner", "admin", "manager", "staff"] as const;
const postingRoles = ["owner", "admin", "manager"] as const;

export async function createStockCountHandler(
  db: Firestore,
  request: StockCountRequest,
): Promise<{ countId: string }> {
  const input = parseCreateStockCountRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  assertLocationAccess(member, input.locationId);

  const countRef = db.collection("companies").doc(input.companyId).collection("stockCounts").doc();

  await countRef.set({
    locationId: input.locationId,
    status: "draft",
    countedAt: input.countedAt ?? null,
    note: input.note ?? null,
    createdBy: member.uid,
    updatedBy: member.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { countId: countRef.id };
}

export async function updateStockCountHandler(
  db: Firestore,
  request: StockCountRequest,
): Promise<{ countId: string }> {
  const input = parseUpdateStockCountRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  const countRef = db.collection("companies").doc(input.companyId).collection("stockCounts").doc(input.countId);

  await db.runTransaction(async (transaction) => {
    const count = await transaction.get(countRef);
    const countData = requireDraftStockCount(count.data());
    assertLocationAccess(member, String(countData.locationId));

    transaction.update(countRef, {
      ...input.patch,
      updatedBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return { countId: input.countId };
}

export async function addStockCountLineHandler(
  db: Firestore,
  request: StockCountRequest,
): Promise<{ lineId: string }> {
  const input = parseAddStockCountLineRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  const companyRef = db.collection("companies").doc(input.companyId);
  const countRef = companyRef.collection("stockCounts").doc(input.countId);
  const itemRef = companyRef.collection("items").doc(input.itemId);
  const lineRef = countRef.collection("lines").doc();

  await db.runTransaction(async (transaction) => {
    const [count, item] = await Promise.all([
      transaction.get(countRef),
      transaction.get(itemRef),
    ]);
    const countData = requireDraftStockCount(count.data());
    assertLocationAccess(member, String(countData.locationId));

    if (!item.exists || item.get("active") === false) {
      throw new HttpsError("failed-precondition", "Stock count line item must exist and be active.");
    }

    const unit = item.get("unit");
    if (!isInventoryUnit(unit)) {
      throw new HttpsError("failed-precondition", "Stock count line item unit is invalid.");
    }

    const inventoryId = inventoryDocumentId(String(countData.locationId), input.itemId);
    const inventory = await transaction.get(companyRef.collection("inventory").doc(inventoryId));
    const expectedQuantityAtStart = inventory.exists && typeof inventory.get("quantityOnHand") === "number"
      ? inventory.get("quantityOnHand")
      : 0;

    transaction.set(lineRef, {
      itemId: input.itemId,
      countedQuantity: input.countedQuantity,
      expectedQuantityAtStart,
      unit,
      active: true,
      createdBy: member.uid,
      updatedBy: member.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return { lineId: lineRef.id };
}

export async function removeStockCountLineHandler(
  db: Firestore,
  request: StockCountRequest,
): Promise<{ lineId: string }> {
  const input = parseRemoveStockCountLineRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  const countRef = db.collection("companies").doc(input.companyId).collection("stockCounts").doc(input.countId);
  const lineRef = countRef.collection("lines").doc(input.lineId);

  await db.runTransaction(async (transaction) => {
    const [count, line] = await Promise.all([
      transaction.get(countRef),
      transaction.get(lineRef),
    ]);
    const countData = requireDraftStockCount(count.data());
    assertLocationAccess(member, String(countData.locationId));

    if (!line.exists) {
      throw new HttpsError("not-found", "Stock count line was not found.");
    }

    transaction.update(lineRef, {
      active: false,
      removedAt: FieldValue.serverTimestamp(),
      removedBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: member.uid,
    });
  });

  return { lineId: input.lineId };
}

export async function postStockCountHandler(
  db: Firestore,
  request: StockCountRequest,
): Promise<{ countId: string; movementIds: string[] }> {
  const input = parseStockCountEntityRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...postingRoles]);
  const companyRef = db.collection("companies").doc(input.companyId);
  const countRef = companyRef.collection("stockCounts").doc(input.countId);

  return db.runTransaction(async (transaction) => {
    const count = await transaction.get(countRef);
    const countData = requireDraftStockCount(count.data());
    assertLocationAccess(member, String(countData.locationId));

    const lineSnapshot = await transaction.get(countRef.collection("lines").where("active", "==", true));

    if (lineSnapshot.empty) {
      throw new HttpsError("failed-precondition", "Stock count must have at least one active line before posting.");
    }

    const lines = lineSnapshot.docs.map((line) => validateStockCountLine(line.data()));
    const inventoryIds = [...new Set(lines.map((line) => inventoryDocumentId(String(countData.locationId), line.itemId)))];
    const inventoryRefs = inventoryIds.map((inventoryId) => companyRef.collection("inventory").doc(inventoryId));
    const inventorySnapshots = await Promise.all(inventoryRefs.map((ref) => transaction.get(ref)));
    const inventoryById = new Map(
      inventorySnapshots.map((snapshot, index) => [inventoryIds[index], snapshot.data()]),
    );
    const movementIds: string[] = [];

    lines.forEach((lineData) => {
      const currentInventoryId = inventoryDocumentId(String(countData.locationId), lineData.itemId);
      const currentSnapshot = readInventorySnapshot(
        {
          companyId: input.companyId,
          itemId: lineData.itemId,
          locationId: String(countData.locationId),
          type: "countAdjustment",
          quantityDelta: 0,
          unit: lineData.unit,
          sourceType: "stockCount",
          sourceId: input.countId,
          createdBy: member.uid,
        },
        inventoryById.get(currentInventoryId),
      );
      const quantityDelta = lineData.countedQuantity - currentSnapshot.quantityOnHand;
      const movement = writeInventoryMovementInTransaction(
        db,
        transaction,
        {
          companyId: input.companyId,
          itemId: lineData.itemId,
          locationId: String(countData.locationId),
          type: "countAdjustment",
          quantityDelta,
          unit: lineData.unit,
          sourceType: "stockCount",
          sourceId: input.countId,
          createdBy: member.uid,
        },
        currentSnapshot,
      );
      inventoryById.set(currentInventoryId, {
        itemId: lineData.itemId,
        locationId: String(countData.locationId),
        quantityOnHand: movement.quantityAfter,
        reservedQuantity: currentSnapshot.reservedQuantity,
        averageCost: currentSnapshot.averageCost,
      });
      movementIds.push(movement.movementId);
    });

    transaction.update(countRef, {
      status: "posted",
      postedAt: FieldValue.serverTimestamp(),
      postedBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: member.uid,
    });
    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: member.uid,
      action: "stockCount.post",
      entityType: "stockCount",
      entityId: input.countId,
      before: {
        status: "draft",
      },
      after: {
        status: "posted",
        movementIds,
      },
      metadata: {
        locationId: countData.locationId,
        lineCount: lineSnapshot.size,
      },
    });

    return {
      countId: input.countId,
      movementIds,
    };
  });
}

export async function cancelStockCountHandler(
  db: Firestore,
  request: StockCountRequest,
): Promise<{ countId: string }> {
  const input = parseStockCountEntityRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...postingRoles]);
  const countRef = db.collection("companies").doc(input.companyId).collection("stockCounts").doc(input.countId);

  await db.runTransaction(async (transaction) => {
    const count = await transaction.get(countRef);
    const countData = requireDraftStockCount(count.data());
    assertLocationAccess(member, String(countData.locationId));

    transaction.update(countRef, {
      status: "cancelled",
      cancelledAt: FieldValue.serverTimestamp(),
      cancelledBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: member.uid,
    });
  });

  return { countId: input.countId };
}

function requireDraftStockCount(data: DocumentData | undefined): DocumentData {
  if (!data) {
    throw new HttpsError("not-found", "Stock count was not found.");
  }

  if (data.status !== "draft") {
    throw new HttpsError("failed-precondition", "Stock count must be draft.");
  }

  if (typeof data.locationId !== "string" || data.locationId.length === 0) {
    throw new HttpsError("failed-precondition", "Stock count locationId is invalid.");
  }

  return data;
}

function validateStockCountLine(data: DocumentData): {
  itemId: string;
  countedQuantity: number;
  unit: InventoryUnit;
} {
  if (typeof data.itemId !== "string" || data.itemId.length === 0) {
    throw new HttpsError("failed-precondition", "Stock count line itemId is invalid.");
  }

  if (typeof data.countedQuantity !== "number" || !Number.isFinite(data.countedQuantity) || data.countedQuantity < 0) {
    throw new HttpsError("failed-precondition", "Stock count line countedQuantity must be non-negative.");
  }

  if (!isInventoryUnit(data.unit)) {
    throw new HttpsError("failed-precondition", "Stock count line unit is invalid.");
  }

  return {
    itemId: data.itemId,
    countedQuantity: data.countedQuantity,
    unit: data.unit,
  };
}

function isInventoryUnit(value: unknown): value is InventoryUnit {
  return (
    value === "pcs"
    || value === "kg"
    || value === "g"
    || value === "l"
    || value === "ml"
    || value === "box"
    || value === "case"
  );
}

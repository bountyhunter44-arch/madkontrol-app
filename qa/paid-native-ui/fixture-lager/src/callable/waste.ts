import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { HttpsError } from "firebase-functions/v2/https";
import {
  parseAddWasteLineRequest,
  parseCreateWasteDraftRequest,
  parseRemoveWasteLineRequest,
  parseUpdateWasteDraftRequest,
  parseWasteEntityRequest,
} from "../schemas/waste.schema";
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

type WasteRequest = Pick<CallableRequest, "auth" | "data">;

const draftRoles = ["owner", "admin", "manager", "staff"] as const;
const postingRoles = ["owner", "admin", "manager"] as const;

export async function createWasteDraftHandler(
  db: Firestore,
  request: WasteRequest,
): Promise<{ wasteId: string }> {
  const input = parseCreateWasteDraftRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  assertLocationAccess(member, input.locationId);

  const wasteRef = db.collection("companies").doc(input.companyId).collection("wasteEvents").doc();

  await wasteRef.set({
    locationId: input.locationId,
    status: "draft",
    reason: input.reason,
    occurredAt: input.occurredAt ?? null,
    note: input.note ?? null,
    createdBy: member.uid,
    updatedBy: member.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { wasteId: wasteRef.id };
}

export async function updateWasteDraftHandler(
  db: Firestore,
  request: WasteRequest,
): Promise<{ wasteId: string }> {
  const input = parseUpdateWasteDraftRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  const wasteRef = db.collection("companies").doc(input.companyId).collection("wasteEvents").doc(input.wasteId);

  await db.runTransaction(async (transaction) => {
    const waste = await transaction.get(wasteRef);
    const wasteData = requireDraftWaste(waste.data());
    assertLocationAccess(member, String(wasteData.locationId));

    transaction.update(wasteRef, {
      ...input.patch,
      updatedBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return { wasteId: input.wasteId };
}

export async function addWasteLineHandler(
  db: Firestore,
  request: WasteRequest,
): Promise<{ lineId: string }> {
  const input = parseAddWasteLineRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  const companyRef = db.collection("companies").doc(input.companyId);
  const wasteRef = companyRef.collection("wasteEvents").doc(input.wasteId);
  const itemRef = companyRef.collection("items").doc(input.itemId);
  const lineRef = wasteRef.collection("lines").doc();

  await db.runTransaction(async (transaction) => {
    const [waste, item] = await Promise.all([
      transaction.get(wasteRef),
      transaction.get(itemRef),
    ]);
    const wasteData = requireDraftWaste(waste.data());
    assertLocationAccess(member, String(wasteData.locationId));

    if (!item.exists || item.get("active") === false) {
      throw new HttpsError("failed-precondition", "Waste line item must exist and be active.");
    }

    transaction.set(lineRef, {
      itemId: input.itemId,
      quantity: input.quantity,
      unit: input.unit,
      note: input.note ?? null,
      active: true,
      createdBy: member.uid,
      updatedBy: member.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return { lineId: lineRef.id };
}

export async function removeWasteLineHandler(
  db: Firestore,
  request: WasteRequest,
): Promise<{ lineId: string }> {
  const input = parseRemoveWasteLineRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  const wasteRef = db.collection("companies").doc(input.companyId).collection("wasteEvents").doc(input.wasteId);
  const lineRef = wasteRef.collection("lines").doc(input.lineId);

  await db.runTransaction(async (transaction) => {
    const [waste, line] = await Promise.all([
      transaction.get(wasteRef),
      transaction.get(lineRef),
    ]);
    const wasteData = requireDraftWaste(waste.data());
    assertLocationAccess(member, String(wasteData.locationId));

    if (!line.exists) {
      throw new HttpsError("not-found", "Waste line was not found.");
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

export async function postWasteHandler(
  db: Firestore,
  request: WasteRequest,
): Promise<{ wasteId: string; movementIds: string[] }> {
  const input = parseWasteEntityRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...postingRoles]);
  const companyRef = db.collection("companies").doc(input.companyId);
  const wasteRef = companyRef.collection("wasteEvents").doc(input.wasteId);

  return db.runTransaction(async (transaction) => {
    const waste = await transaction.get(wasteRef);
    const wasteData = requireDraftWaste(waste.data());
    assertLocationAccess(member, String(wasteData.locationId));

    const lineSnapshot = await transaction.get(wasteRef.collection("lines").where("active", "==", true));

    if (lineSnapshot.empty) {
      throw new HttpsError("failed-precondition", "Waste event must have at least one active line before posting.");
    }

    const lines = lineSnapshot.docs.map((line) => validateWasteLine(line.data()));
    const inventoryIds = [...new Set(lines.map((line) => inventoryDocumentId(String(wasteData.locationId), line.itemId)))];
    const inventoryRefs = inventoryIds.map((inventoryId) => companyRef.collection("inventory").doc(inventoryId));
    const inventorySnapshots = await Promise.all(inventoryRefs.map((ref) => transaction.get(ref)));
    const inventoryById = new Map(
      inventorySnapshots.map((snapshot, index) => [inventoryIds[index], snapshot.data()]),
    );
    const movementIds: string[] = [];

    lines.forEach((lineData) => {
      const currentInventoryId = inventoryDocumentId(String(wasteData.locationId), lineData.itemId);
      const currentSnapshot = readInventorySnapshot(
        {
          companyId: input.companyId,
          itemId: lineData.itemId,
          locationId: String(wasteData.locationId),
          type: "waste",
          quantityDelta: -lineData.quantity,
          unit: lineData.unit,
          sourceType: "waste",
          sourceId: input.wasteId,
          createdBy: member.uid,
        },
        inventoryById.get(currentInventoryId),
      );
      const movement = writeInventoryMovementInTransaction(
        db,
        transaction,
        {
          companyId: input.companyId,
          itemId: lineData.itemId,
          locationId: String(wasteData.locationId),
          type: "waste",
          quantityDelta: -lineData.quantity,
          unit: lineData.unit,
          reason: typeof wasteData.reason === "string" ? wasteData.reason : undefined,
          sourceType: "waste",
          sourceId: input.wasteId,
          createdBy: member.uid,
        },
        currentSnapshot,
      );
      inventoryById.set(currentInventoryId, {
        itemId: lineData.itemId,
        locationId: String(wasteData.locationId),
        quantityOnHand: movement.quantityAfter,
        reservedQuantity: currentSnapshot.reservedQuantity,
        averageCost: currentSnapshot.averageCost,
      });
      movementIds.push(movement.movementId);
    });

    transaction.update(wasteRef, {
      status: "posted",
      postedAt: FieldValue.serverTimestamp(),
      postedBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: member.uid,
    });
    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: member.uid,
      action: "waste.post",
      entityType: "waste",
      entityId: input.wasteId,
      before: {
        status: "draft",
      },
      after: {
        status: "posted",
        movementIds,
      },
      metadata: {
        locationId: wasteData.locationId,
        lineCount: lineSnapshot.size,
        reason: wasteData.reason ?? null,
      },
    });

    return {
      wasteId: input.wasteId,
      movementIds,
    };
  });
}

export async function cancelWasteHandler(
  db: Firestore,
  request: WasteRequest,
): Promise<{ wasteId: string }> {
  const input = parseWasteEntityRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...postingRoles]);
  const wasteRef = db.collection("companies").doc(input.companyId).collection("wasteEvents").doc(input.wasteId);

  await db.runTransaction(async (transaction) => {
    const waste = await transaction.get(wasteRef);
    const wasteData = requireDraftWaste(waste.data());
    assertLocationAccess(member, String(wasteData.locationId));

    transaction.update(wasteRef, {
      status: "cancelled",
      cancelledAt: FieldValue.serverTimestamp(),
      cancelledBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: member.uid,
    });
  });

  return { wasteId: input.wasteId };
}

function requireDraftWaste(data: DocumentData | undefined): DocumentData {
  if (!data) {
    throw new HttpsError("not-found", "Waste event was not found.");
  }

  if (data.status !== "draft") {
    throw new HttpsError("failed-precondition", "Waste event must be draft.");
  }

  if (typeof data.locationId !== "string" || data.locationId.length === 0) {
    throw new HttpsError("failed-precondition", "Waste event locationId is invalid.");
  }

  return data;
}

function validateWasteLine(data: DocumentData): {
  itemId: string;
  quantity: number;
  unit: InventoryUnit;
} {
  if (typeof data.itemId !== "string" || data.itemId.length === 0) {
    throw new HttpsError("failed-precondition", "Waste line itemId is invalid.");
  }

  if (typeof data.quantity !== "number" || !Number.isFinite(data.quantity) || data.quantity <= 0) {
    throw new HttpsError("failed-precondition", "Waste line quantity must be greater than 0.");
  }

  if (!isInventoryUnit(data.unit)) {
    throw new HttpsError("failed-precondition", "Waste line unit is invalid.");
  }

  return {
    itemId: data.itemId,
    quantity: data.quantity,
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

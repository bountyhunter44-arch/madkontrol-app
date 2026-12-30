import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { HttpsError } from "firebase-functions/v2/https";
import {
  parseAddReceiptLineRequest,
  parseCreateReceiptDraftRequest,
  parseReceiptEntityRequest,
  parseRemoveReceiptLineRequest,
  parseUpdateReceiptDraftRequest,
} from "../schemas/receipt.schema";
import {
  inventoryDocumentId,
  readInventorySnapshot,
  writeInventoryMovementInTransaction,
} from "../services/inventoryMovement.service";
import { writeAuditLogInTransaction } from "../services/auditLog.service";
import { collectReceiptFacts, planReceiptAccounting, writeReceiptAccountingPlan } from "../services/receiptAccounting.service";
import {
  assertLocationAccess,
  requireCompanyRole,
} from "../services/permissions.service";

import { assertNativeReceiptPosting } from "./nativeReceiving";

type ReceiptRequest = Pick<CallableRequest, "auth" | "data">;

const draftRoles = ["owner", "admin", "manager", "staff"] as const;
const postingRoles = ["owner", "admin", "manager"] as const;

export async function createReceiptDraftHandler(
  db: Firestore,
  request: ReceiptRequest,
): Promise<{ receiptId: string }> {
  const input = parseCreateReceiptDraftRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  assertLocationAccess(member, input.locationId);

  const receiptRef = db.collection("companies").doc(input.companyId).collection("receipts").doc();

  await receiptRef.set({
    locationId: input.locationId,
    supplierId: input.supplierId ?? null,
    status: "draft",
    receivedAt: input.receivedAt ?? null,
    note: input.note ?? null,
    documentIds: input.documentIds,
    createdBy: member.uid,
    updatedBy: member.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { receiptId: receiptRef.id };
}

export async function updateReceiptDraftHandler(
  db: Firestore,
  request: ReceiptRequest,
): Promise<{ receiptId: string }> {
  const input = parseUpdateReceiptDraftRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  const receiptRef = db.collection("companies").doc(input.companyId).collection("receipts").doc(input.receiptId);

  await db.runTransaction(async (transaction) => {
    const receipt = await transaction.get(receiptRef);
    const receiptData = requireEditableDraftReceipt(receipt.data());
    assertLocationAccess(member, String(receiptData.locationId));

    transaction.update(receiptRef, {
      ...input.patch,
      updatedBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return { receiptId: input.receiptId };
}

export async function addReceiptLineHandler(
  db: Firestore,
  request: ReceiptRequest,
): Promise<{ lineId: string }> {
  const input = parseAddReceiptLineRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  const companyRef = db.collection("companies").doc(input.companyId);
  const receiptRef = companyRef.collection("receipts").doc(input.receiptId);
  const itemRef = companyRef.collection("items").doc(input.itemId);
  const lineRef = receiptRef.collection("lines").doc();

  await db.runTransaction(async (transaction) => {
    const [receipt, item] = await Promise.all([
      transaction.get(receiptRef),
      transaction.get(itemRef),
    ]);
    const receiptData = requireEditableDraftReceipt(receipt.data());
    assertLocationAccess(member, String(receiptData.locationId));

    if (!item.exists || item.get("active") === false) {
      throw new HttpsError("failed-precondition", "Receipt line item must exist and be active.");
    }

    transaction.set(lineRef, {
      itemId: input.itemId,
      quantity: input.quantity,
      unit: input.unit,
      unitCost: input.unitCost ?? null,
      expiryDate: input.expiryDate ?? null,
      batchNo: input.batchNo ?? null,
      active: true,
      createdBy: member.uid,
      updatedBy: member.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return { lineId: lineRef.id };
}

export async function removeReceiptLineHandler(
  db: Firestore,
  request: ReceiptRequest,
): Promise<{ lineId: string }> {
  const input = parseRemoveReceiptLineRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...draftRoles]);
  const receiptRef = db.collection("companies").doc(input.companyId).collection("receipts").doc(input.receiptId);
  const lineRef = receiptRef.collection("lines").doc(input.lineId);

  await db.runTransaction(async (transaction) => {
    const [receipt, line] = await Promise.all([
      transaction.get(receiptRef),
      transaction.get(lineRef),
    ]);
    const receiptData = requireEditableDraftReceipt(receipt.data());
    assertLocationAccess(member, String(receiptData.locationId));

    if (!line.exists) {
      throw new HttpsError("not-found", "Receipt line was not found.");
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

export async function postReceiptHandler(
  db: Firestore,
  request: ReceiptRequest,
): Promise<{ receiptId: string; movementIds: string[] }> {
  const input = parseReceiptEntityRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...postingRoles]);
  const companyRef = db.collection("companies").doc(input.companyId);
  const receiptRef = companyRef.collection("receipts").doc(input.receiptId);

  return db.runTransaction(async (transaction) => {
    const receipt = await transaction.get(receiptRef);
    const receiptData = requireDraftReceipt(receipt.data());
    assertLocationAccess(member, String(receiptData.locationId));
    await assertNativeReceiptPosting(db, transaction, input.companyId, input.receiptId, receiptData, member.uid);

    const lineSnapshot = await transaction.get(receiptRef.collection("lines").where("active", "==", true));

    if (lineSnapshot.empty) {
      throw new HttpsError("failed-precondition", "Receipt must have at least one active line before posting.");
    }

    const lines = lineSnapshot.docs.map((line) => validateReceiptLine(line.data()));
    const inventoryIds = [...new Set(lines.map((line) => inventoryDocumentId(String(receiptData.locationId), line.itemId)))];
    const inventoryRefs = inventoryIds.map((inventoryId) => companyRef.collection("inventory").doc(inventoryId));
    const inventorySnapshots = await Promise.all(inventoryRefs.map((ref) => transaction.get(ref)));
    const inventoryById = new Map(
      inventorySnapshots.map((snapshot, index) => [inventoryIds[index], snapshot.data()]),
    );
    const movementIds: string[] = [];
    // All reads occur before the existing inventory writes. Missing bridge/evidence never invents an invoice.
    const accountingPlan = await planReceiptAccounting(db, transaction, collectReceiptFacts({
      companyId: input.companyId, receiptId: input.receiptId, receipt: receiptData,
      actorUid: member.uid, lines: lineSnapshot.docs.map(d => ({ id: d.id, data: d.data() })),
    }));

    lines.forEach((lineData) => {
      const currentInventoryId = inventoryDocumentId(String(receiptData.locationId), lineData.itemId);
      const currentSnapshot = readInventorySnapshot(
        {
          companyId: input.companyId,
          itemId: lineData.itemId,
          locationId: String(receiptData.locationId),
          type: "receipt",
          quantityDelta: lineData.quantity,
          unit: lineData.unit,
          sourceType: "receiving",
          sourceId: input.receiptId,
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
          locationId: String(receiptData.locationId),
          type: "receipt",
          quantityDelta: lineData.quantity,
          unit: lineData.unit,
          sourceType: "receiving",
          sourceId: input.receiptId,
          supplierId: typeof receiptData.supplierId === "string" ? receiptData.supplierId : undefined,
          createdBy: member.uid,
        },
        currentSnapshot,
      );
      inventoryById.set(currentInventoryId, {
        itemId: lineData.itemId,
        locationId: String(receiptData.locationId),
        quantityOnHand: movement.quantityAfter,
        reservedQuantity: currentSnapshot.reservedQuantity,
        averageCost: currentSnapshot.averageCost,
      });
      movementIds.push(movement.movementId);
    });

    transaction.update(receiptRef, {
      status: "posted",
      postedAt: FieldValue.serverTimestamp(),
      postedBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: member.uid,
    });
    writeReceiptAccountingPlan(db, transaction, accountingPlan);
    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: member.uid,
      action: "receipt.post",
      entityType: "receipt",
      entityId: input.receiptId,
      before: {
        status: "draft",
      },
      after: {
        status: "posted",
        movementIds,
      },
      metadata: {
        locationId: receiptData.locationId,
        lineCount: lineSnapshot.size,
      },
    });

    return {
      receiptId: input.receiptId,
      movementIds,
    };
  });
}

export async function cancelReceiptHandler(
  db: Firestore,
  request: ReceiptRequest,
): Promise<{ receiptId: string }> {
  const input = parseReceiptEntityRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...postingRoles]);
  const receiptRef = db.collection("companies").doc(input.companyId).collection("receipts").doc(input.receiptId);

  await db.runTransaction(async (transaction) => {
    const receipt = await transaction.get(receiptRef);
    const receiptData = requireEditableDraftReceipt(receipt.data());
    assertLocationAccess(member, String(receiptData.locationId));

    transaction.update(receiptRef, {
      status: "cancelled",
      cancelledAt: FieldValue.serverTimestamp(),
      cancelledBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: member.uid,
    });
  });

  return { receiptId: input.receiptId };
}

function requireEditableDraftReceipt(data: DocumentData | undefined): DocumentData {
  const r = requireDraftReceipt(data);
  if (r.nativeReceivingIntent) throw new HttpsError("failed-precondition","Use the original native receipt action.");
  return r;
}

function requireDraftReceipt(data: DocumentData | undefined): DocumentData {
  if (!data) {
    throw new HttpsError("not-found", "Receipt was not found.");
  }

  if (data.status !== "draft") {
    throw new HttpsError("failed-precondition", "Receipt must be draft.");
  }

  if (typeof data.locationId !== "string" || data.locationId.length === 0) {
    throw new HttpsError("failed-precondition", "Receipt locationId is invalid.");
  }

  return data;
}

function validateReceiptLine(data: DocumentData): {
  itemId: string;
  quantity: number;
  unit: "pcs" | "kg" | "g" | "l" | "ml" | "box" | "case";
} {
  if (typeof data.itemId !== "string" || data.itemId.length === 0) {
    throw new HttpsError("failed-precondition", "Receipt line itemId is invalid.");
  }

  if (typeof data.quantity !== "number" || !Number.isFinite(data.quantity) || data.quantity <= 0) {
    throw new HttpsError("failed-precondition", "Receipt line quantity must be greater than 0.");
  }

  if (
    data.unit !== "pcs"
    && data.unit !== "kg"
    && data.unit !== "g"
    && data.unit !== "l"
    && data.unit !== "ml"
    && data.unit !== "box"
    && data.unit !== "case"
  ) {
    throw new HttpsError("failed-precondition", "Receipt line unit is invalid.");
  }

  return {
    itemId: data.itemId,
    quantity: data.quantity,
    unit: data.unit,
  };
}

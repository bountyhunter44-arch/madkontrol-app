import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { HttpsError } from "firebase-functions/v2/https";
import {
  parseArchiveRequest,
  parseCreateItemRequest,
  parseCreateSupplierRequest,
  parseRestoreRequest,
  parseUpdateItemRequest,
  parseUpdateSupplierRequest,
} from "../schemas/masterdata.schema";
import { writeAuditLogInTransaction } from "../services/auditLog.service";
import { requireCompanyRole } from "../services/permissions.service";

type MasterdataRequest = Pick<CallableRequest, "auth" | "data">;

const masterdataRoles = ["owner", "admin", "manager"] as const;

export async function createItemHandler(
  db: Firestore,
  request: MasterdataRequest,
): Promise<{ itemId: string }> {
  const input = parseCreateItemRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...masterdataRoles]);
  const itemRef = db.collection("companies").doc(input.companyId).collection("items").doc();
  const writeData = {
    ...input.item,
    active: true,
    createdBy: member.uid,
    updatedBy: member.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await db.runTransaction(async (transaction) => {
    transaction.set(itemRef, writeData);
    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: member.uid,
      action: "item.create",
      entityType: "item",
      entityId: itemRef.id,
      after: { ...input.item },
    });
  });

  return { itemId: itemRef.id };
}

export async function updateItemHandler(
  db: Firestore,
  request: MasterdataRequest,
): Promise<{ itemId: string }> {
  const input = parseUpdateItemRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...masterdataRoles]);
  const itemRef = db.collection("companies").doc(input.companyId).collection("items").doc(input.itemId);

  await db.runTransaction(async (transaction) => {
    const before = await transaction.get(itemRef);

    if (!before.exists) {
      throw new HttpsError("not-found", "Item was not found.");
    }

    transaction.update(itemRef, {
      ...input.patch,
      updatedBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: member.uid,
      action: "item.update",
      entityType: "item",
      entityId: input.itemId,
      before: before.data(),
      after: input.patch,
    });
  });

  return { itemId: input.itemId };
}

export async function archiveItemHandler(
  db: Firestore,
  request: MasterdataRequest,
): Promise<{ itemId: string }> {
  const input = parseArchiveRequest(request.data, "itemId");
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...masterdataRoles]);
  const itemRef = db.collection("companies").doc(input.companyId).collection("items").doc(input.entityId);

  await archiveMasterdataDocument(db, {
    ref: itemRef,
    companyId: input.companyId,
    actorUid: member.uid,
    entityType: "item",
    entityId: input.entityId,
    reason: input.archiveReason,
  });

  return { itemId: input.entityId };
}

export async function restoreItemHandler(
  db: Firestore,
  request: MasterdataRequest,
): Promise<{ itemId: string }> {
  const input = parseRestoreRequest(request.data, "itemId");
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...masterdataRoles]);
  const itemRef = db.collection("companies").doc(input.companyId).collection("items").doc(input.entityId);

  await restoreMasterdataDocument(db, {
    ref: itemRef,
    companyId: input.companyId,
    actorUid: member.uid,
    entityType: "item",
    entityId: input.entityId,
  });

  return { itemId: input.entityId };
}

export async function createSupplierHandler(
  db: Firestore,
  request: MasterdataRequest,
): Promise<{ supplierId: string }> {
  const input = parseCreateSupplierRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...masterdataRoles]);
  const supplierRef = db.collection("companies").doc(input.companyId).collection("suppliers").doc();
  const writeData = {
    ...input.supplier,
    active: true,
    createdBy: member.uid,
    updatedBy: member.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await db.runTransaction(async (transaction) => {
    transaction.set(supplierRef, writeData);
    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: member.uid,
      action: "supplier.create",
      entityType: "supplier",
      entityId: supplierRef.id,
      after: { ...input.supplier },
    });
  });

  return { supplierId: supplierRef.id };
}

export async function updateSupplierHandler(
  db: Firestore,
  request: MasterdataRequest,
): Promise<{ supplierId: string }> {
  const input = parseUpdateSupplierRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...masterdataRoles]);
  const supplierRef = db.collection("companies").doc(input.companyId).collection("suppliers").doc(input.supplierId);

  await db.runTransaction(async (transaction) => {
    const before = await transaction.get(supplierRef);

    if (!before.exists) {
      throw new HttpsError("not-found", "Supplier was not found.");
    }

    transaction.update(supplierRef, {
      ...input.patch,
      updatedBy: member.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: member.uid,
      action: "supplier.update",
      entityType: "supplier",
      entityId: input.supplierId,
      before: before.data(),
      after: input.patch,
    });
  });

  return { supplierId: input.supplierId };
}

export async function archiveSupplierHandler(
  db: Firestore,
  request: MasterdataRequest,
): Promise<{ supplierId: string }> {
  const input = parseArchiveRequest(request.data, "supplierId");
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...masterdataRoles]);
  const supplierRef = db.collection("companies").doc(input.companyId).collection("suppliers").doc(input.entityId);

  await archiveMasterdataDocument(db, {
    ref: supplierRef,
    companyId: input.companyId,
    actorUid: member.uid,
    entityType: "supplier",
    entityId: input.entityId,
    reason: input.archiveReason,
  });

  return { supplierId: input.entityId };
}

interface ArchiveRestoreInput {
  ref: DocumentReference;
  companyId: string;
  actorUid: string;
  entityType: "item" | "supplier";
  entityId: string;
  reason?: string;
}

async function archiveMasterdataDocument(db: Firestore, input: ArchiveRestoreInput): Promise<void> {
  await db.runTransaction(async (transaction) => {
    const before = await transaction.get(input.ref);

    if (!before.exists) {
      throw new HttpsError("not-found", `${input.entityType} was not found.`);
    }

    const patch = {
      active: false,
      archivedAt: FieldValue.serverTimestamp(),
      archivedBy: input.actorUid,
      archiveReason: input.reason ?? null,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: input.actorUid,
    };

    transaction.update(input.ref, patch);
    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: input.actorUid,
      action: `${input.entityType}.archive`,
      entityType: input.entityType,
      entityId: input.entityId,
      before: before.data(),
      after: {
        active: false,
        archivedBy: input.actorUid,
        archiveReason: input.reason ?? null,
      },
    });
  });
}

async function restoreMasterdataDocument(db: Firestore, input: ArchiveRestoreInput): Promise<void> {
  await db.runTransaction(async (transaction) => {
    const before = await transaction.get(input.ref);

    if (!before.exists) {
      throw new HttpsError("not-found", `${input.entityType} was not found.`);
    }

    transaction.update(input.ref, {
      active: true,
      restoredAt: FieldValue.serverTimestamp(),
      restoredBy: input.actorUid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: input.actorUid,
    });
    writeAuditLogInTransaction(db, transaction, {
      companyId: input.companyId,
      actorUid: input.actorUid,
      action: `${input.entityType}.restore`,
      entityType: input.entityType,
      entityId: input.entityId,
      before: before.data(),
      after: {
        active: true,
        restoredBy: input.actorUid,
      },
    });
  });
}

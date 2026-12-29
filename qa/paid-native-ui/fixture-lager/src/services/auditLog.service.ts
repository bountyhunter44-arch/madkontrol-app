import type { Firestore, Transaction } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";

export interface AuditLogInput {
  companyId: string;
  actorUid: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export function createAuditLogData(input: AuditLogInput): Record<string, unknown> {
  return {
    actorUid: input.actorUid,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    before: input.before ?? null,
    after: input.after ?? null,
    metadata: input.metadata ?? null,
    createdAt: FieldValue.serverTimestamp(),
  };
}

export async function writeAuditLog(db: Firestore, input: AuditLogInput): Promise<string> {
  const ref = db.collection("companies").doc(input.companyId).collection("auditLogs").doc();
  await ref.set(createAuditLogData(input));
  return ref.id;
}

export function writeAuditLogInTransaction(
  db: Firestore,
  transaction: Transaction,
  input: AuditLogInput,
): string {
  const ref = db.collection("companies").doc(input.companyId).collection("auditLogs").doc();
  transaction.set(ref, createAuditLogData(input));
  return ref.id;
}

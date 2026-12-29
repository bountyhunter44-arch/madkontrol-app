import type { DocumentData, Firestore, Query } from "firebase-admin/firestore";
import { Timestamp } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import {
  parseDateRangeLocationReportRequest,
  parseInventoryItemReportRequest,
  parseLocationReportRequest,
  parseMovementReportRequest,
} from "../schemas/report.schema";
import { inventoryDocumentId } from "../services/inventoryMovement.service";
import {
  assertLocationAccess,
  requireCompanyMember,
} from "../services/permissions.service";

type ReportRequest = Pick<CallableRequest, "auth" | "data">;

export async function getInventoryByLocationHandler(
  db: Firestore,
  request: ReportRequest,
): Promise<{ inventory: Array<Record<string, unknown>> }> {
  const input = parseLocationReportRequest(request.data);
  const member = await requireCompanyMember(db, request.auth, input.companyId);
  assertLocationAccess(member, input.locationId);

  const snapshot = await db
    .collection("companies")
    .doc(input.companyId)
    .collection("inventory")
    .where("locationId", "==", input.locationId)
    .get();
  const itemIds = snapshot.docs.map((doc) => String(doc.get("itemId")));
  const itemsById = await readItemsById(db, input.companyId, itemIds);
  const inventory = snapshot.docs
    .map((doc) => inventoryResponse(doc.id, doc.data(), itemsById.get(String(doc.get("itemId")))))
    .filter((row) => input.activeOnly !== true || row.item == null || row.item.active !== false);

  return { inventory };
}

export async function getInventoryItemHandler(
  db: Firestore,
  request: ReportRequest,
): Promise<{ inventory: Record<string, unknown> | null }> {
  const input = parseInventoryItemReportRequest(request.data);
  const member = await requireCompanyMember(db, request.auth, input.companyId);
  assertLocationAccess(member, input.locationId);

  const inventoryId = inventoryDocumentId(input.locationId, input.itemId);
  const inventory = await db
    .collection("companies")
    .doc(input.companyId)
    .collection("inventory")
    .doc(inventoryId)
    .get();

  if (!inventory.exists) {
    return { inventory: null };
  }

  const item = await db.collection("companies").doc(input.companyId).collection("items").doc(input.itemId).get();
  return {
    inventory: inventoryResponse(inventory.id, inventory.data() ?? {}, item.exists ? item.data() : undefined),
  };
}

export async function getInventoryMovementsHandler(
  db: Firestore,
  request: ReportRequest,
): Promise<{ movements: Array<Record<string, unknown>>; limit: number }> {
  const input = parseMovementReportRequest(request.data);
  const member = await requireCompanyMember(db, request.auth, input.companyId);
  assertLocationAccess(member, input.locationId);

  let query: Query<DocumentData> = db
    .collection("companies")
    .doc(input.companyId)
    .collection("inventoryMovements")
    .where("locationId", "==", input.locationId);

  if (input.itemId) {
    query = query.where("itemId", "==", input.itemId);
  }

  if (input.type) {
    query = query.where("type", "==", input.type);
  }

  if (input.sourceType) {
    query = query.where("sourceType", "==", input.sourceType);
  }

  query = applyDateRange(query, "createdAt", input.dateFrom, input.dateTo)
    .orderBy("createdAt", "desc")
    .limit(input.limit);

  const snapshot = await query.get();

  return {
    movements: snapshot.docs.map((doc) => withId(doc.id, doc.data())),
    limit: input.limit,
  };
}

export async function getLowStockReportHandler(
  db: Firestore,
  request: ReportRequest,
): Promise<{ items: Array<Record<string, unknown>> }> {
  const input = parseLocationReportRequest(request.data);
  const member = await requireCompanyMember(db, request.auth, input.companyId);
  assertLocationAccess(member, input.locationId);

  const inventorySnapshot = await db
    .collection("companies")
    .doc(input.companyId)
    .collection("inventory")
    .where("locationId", "==", input.locationId)
    .get();
  const itemIds = inventorySnapshot.docs.map((doc) => String(doc.get("itemId")));
  const itemsById = await readItemsById(db, input.companyId, itemIds);
  const items = inventorySnapshot.docs.flatMap((doc) => {
    const inventory = doc.data();
    const item = itemsById.get(String(inventory.itemId));

    if (!item) {
      return [];
    }

    const minStock = item.minStockByLocation?.[input.locationId];

    if (typeof minStock !== "number") {
      return [];
    }

    if (typeof inventory.quantityOnHand !== "number" || inventory.quantityOnHand > minStock) {
      return [];
    }

    return [{
      itemId: inventory.itemId,
      locationId: input.locationId,
      quantityOnHand: inventory.quantityOnHand,
      minStock,
      item: itemSnapshot(item),
    }];
  });

  return { items };
}

export async function getWasteReportHandler(
  db: Firestore,
  request: ReportRequest,
): Promise<{ totalsByItem: Array<Record<string, unknown>>; totalQuantity: number }> {
  const input = parseDateRangeLocationReportRequest(request.data);
  const member = await requireCompanyMember(db, request.auth, input.companyId);
  assertLocationAccess(member, input.locationId);

  const snapshot = await applyDateRange(
    db
      .collection("companies")
      .doc(input.companyId)
      .collection("inventoryMovements")
      .where("locationId", "==", input.locationId)
      .where("type", "==", "waste"),
    "createdAt",
    input.dateFrom,
    input.dateTo,
  ).get();

  return movementTotals(snapshot.docs.map((doc) => doc.data()), true);
}

export async function getReceivingReportHandler(
  db: Firestore,
  request: ReportRequest,
): Promise<{
  receipts: Array<Record<string, unknown>>;
  totalsByItem: Array<Record<string, unknown>>;
  totalQuantity: number;
}> {
  const input = parseDateRangeLocationReportRequest(request.data);
  const member = await requireCompanyMember(db, request.auth, input.companyId);
  assertLocationAccess(member, input.locationId);

  const companyRef = db.collection("companies").doc(input.companyId);
  const receiptSnapshot = await applyDateRange(
    companyRef
      .collection("receipts")
      .where("locationId", "==", input.locationId)
      .where("status", "==", "posted"),
    "postedAt",
    input.dateFrom,
    input.dateTo,
  ).get();
  const movementSnapshot = await applyDateRange(
    companyRef
      .collection("inventoryMovements")
      .where("locationId", "==", input.locationId)
      .where("type", "==", "receipt"),
    "createdAt",
    input.dateFrom,
    input.dateTo,
  ).get();
  const totals = movementTotals(movementSnapshot.docs.map((doc) => doc.data()), false);

  return {
    receipts: receiptSnapshot.docs.map((doc) => withId(doc.id, doc.data())),
    totalsByItem: totals.totalsByItem,
    totalQuantity: totals.totalQuantity,
  };
}

function applyDateRange(
  query: Query<DocumentData>,
  field: string,
  dateFrom?: Date,
  dateTo?: Date,
): Query<DocumentData> {
  let nextQuery = query;

  if (dateFrom) {
    nextQuery = nextQuery.where(field, ">=", Timestamp.fromDate(dateFrom));
  }

  if (dateTo) {
    nextQuery = nextQuery.where(field, "<=", Timestamp.fromDate(dateTo));
  }

  return nextQuery;
}

async function readItemsById(
  db: Firestore,
  companyId: string,
  itemIds: string[],
): Promise<Map<string, DocumentData>> {
  const uniqueItemIds = [...new Set(itemIds)].filter(Boolean);
  const itemSnapshots = await Promise.all(
    uniqueItemIds.map((itemId) => db.collection("companies").doc(companyId).collection("items").doc(itemId).get()),
  );

  return new Map(
    itemSnapshots
      .filter((snapshot) => snapshot.exists)
      .map((snapshot) => [snapshot.id, snapshot.data() ?? {}]),
  );
}

function inventoryResponse(
  inventoryId: string,
  inventory: DocumentData,
  item?: DocumentData,
): Record<string, unknown> & { item?: Record<string, unknown> } {
  return {
    inventoryId,
    ...inventory,
    item: item ? itemSnapshot(item) : undefined,
  };
}

function itemSnapshot(item: DocumentData): Record<string, unknown> {
  return {
    name: item.name,
    sku: item.sku ?? null,
    barcode: item.barcode ?? null,
    category: item.category ?? null,
    unit: item.unit ?? null,
    active: item.active ?? true,
    minStockByLocation: item.minStockByLocation ?? null,
  };
}

function withId(id: string, data: DocumentData): Record<string, unknown> {
  return {
    id,
    ...data,
  };
}

function movementTotals(
  movements: DocumentData[],
  absoluteQuantity: boolean,
): { totalsByItem: Array<Record<string, unknown>>; totalQuantity: number } {
  const totals = new Map<string, number>();

  for (const movement of movements) {
    const itemId = String(movement.itemId);
    const quantityDelta = typeof movement.quantityDelta === "number" ? movement.quantityDelta : 0;
    const quantity = absoluteQuantity ? Math.abs(quantityDelta) : quantityDelta;
    totals.set(itemId, (totals.get(itemId) ?? 0) + quantity);
  }

  const totalsByItem = [...totals.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([itemId, totalQuantity]) => ({
      itemId,
      totalQuantity,
    }));

  return {
    totalsByItem,
    totalQuantity: totalsByItem.reduce((sum, item) => sum + Number(item.totalQuantity), 0),
  };
}

import type { Firestore } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { parseAdjustInventoryRequest } from "../schemas/inventory.schema";
import { recordInventoryMovement } from "../services/inventoryMovement.service";
import {
  assertLocationAccess,
  requireCompanyRole,
} from "../services/permissions.service";

type InventoryRequest = Pick<CallableRequest, "auth" | "data">;

const inventoryAdjustRoles = ["owner", "admin", "manager"] as const;

export async function adjustInventoryHandler(
  db: Firestore,
  request: InventoryRequest,
): Promise<{
  inventoryId: string;
  movementId: string;
  quantityBefore: number;
  quantityAfter: number;
}> {
  const input = parseAdjustInventoryRequest(request.data);
  const member = await requireCompanyRole(db, request.auth, input.companyId, [...inventoryAdjustRoles]);
  assertLocationAccess(member, input.locationId);

  return recordInventoryMovement(db, {
    companyId: input.companyId,
    itemId: input.itemId,
    locationId: input.locationId,
    type: "correction",
    quantityDelta: input.quantityDelta,
    unit: input.unit,
    sourceType: "manual",
    reason: input.reason,
    createdBy: member.uid,
  });
}

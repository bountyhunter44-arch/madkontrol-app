import type { Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { HttpsError } from "firebase-functions/v2/https";
import {
  parseCompanyContextRequest,
  parseCreateInitialCompanyRequest,
} from "../schemas/company.schema";
import { writeAuditLogInTransaction } from "../services/auditLog.service";
import {
  assertAuthenticated,
  requireCompanyMember,
} from "../services/permissions.service";

type CompanyRequest = Pick<CallableRequest, "auth" | "data">;

interface ListedCompany {
  companyId: string;
  companyName: string;
  role: unknown;
  active: unknown;
  defaultLocationId: string | null;
  locationId: string | null;
}

export async function getCompanyContextHandler(
  db: Firestore,
  request: CompanyRequest,
): Promise<Record<string, unknown>> {
  const input = parseCompanyContextRequest(request.data);
  const member = await requireCompanyMember(db, request.auth, input.companyId);

  return {
    companyId: input.companyId,
    uid: member.uid,
    role: member.role,
    locationIds: member.locationIds,
    active: member.active,
  };
}

export async function listMyCompaniesHandler(
  db: Firestore,
  request: CompanyRequest,
): Promise<{ companies: ListedCompany[] }> {
  const uid = assertAuthenticated(request.auth);
  const membershipSnapshot = await db
    .collectionGroup("members")
    .where("uid", "==", uid)
    .where("active", "==", true)
    .get();

  const companies = await Promise.all(
    membershipSnapshot.docs.map(async (memberDoc) => {
      const companyRef = memberDoc.ref.parent.parent;

      if (!companyRef) {
        return null;
      }

      const company = await companyRef.get();

      if (!company.exists) {
        return null;
      }

      const member = memberDoc.data();
      const companyData = company.data() ?? {};
      const defaultLocationId = typeof companyData.defaultLocationId === "string"
        ? companyData.defaultLocationId
        : null;
      const locationId = resolveLocationId(member.locationIds, defaultLocationId);

      return {
        companyId: company.id,
        companyName: typeof companyData.name === "string" ? companyData.name : company.id,
        role: member.role,
        active: member.active,
        defaultLocationId,
        locationId,
      };
    }),
  );

  const activeCompanies = companies.filter((company): company is ListedCompany => company !== null);

  return {
    companies: activeCompanies.sort((left, right) => left.companyName.localeCompare(right.companyName)),
  };
}

export async function createInitialCompanyHandler(
  db: Firestore,
  request: CompanyRequest,
): Promise<{ companyId: string; locationId: string; role: "owner" }> {
  const uid = assertAuthenticated(request.auth);
  const input = parseCreateInitialCompanyRequest(request.data);
  const companyRef = db.collection("companies").doc();
  const locationRef = companyRef.collection("locations").doc();
  const memberRef = companyRef.collection("members").doc(uid);
  const locationName = input.locationName ?? "Hovedlager";

  await db.runTransaction(async (transaction) => {
    const existingMemberships = await transaction.get(
      db
        .collectionGroup("members")
        .where("uid", "==", uid)
        .where("active", "==", true)
        .limit(1),
    );

    if (!existingMemberships.empty) {
      throw new HttpsError("failed-precondition", "Initial company already exists for this user.");
    }

    transaction.set(companyRef, {
      name: input.companyName,
      active: true,
      defaultLocationId: locationRef.id,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdByUid: uid,
    });
    transaction.set(locationRef, {
      name: locationName,
      active: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdByUid: uid,
    });
    transaction.set(memberRef, {
      uid,
      role: "owner",
      active: true,
      locationIds: "all",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdByUid: uid,
    });
    writeAuditLogInTransaction(db, transaction, {
      companyId: companyRef.id,
      actorUid: uid,
      action: "company.bootstrap",
      entityType: "company",
      entityId: companyRef.id,
      after: {
        companyName: input.companyName,
        locationId: locationRef.id,
        locationName,
        role: "owner",
      },
    });
  });

  return {
    companyId: companyRef.id,
    locationId: locationRef.id,
    role: "owner",
  };
}

function resolveLocationId(locationIds: unknown, defaultLocationId: string | null): string | null {
  if (locationIds === "all") {
    return defaultLocationId;
  }

  if (Array.isArray(locationIds) && typeof locationIds[0] === "string") {
    return locationIds[0];
  }

  return defaultLocationId;
}

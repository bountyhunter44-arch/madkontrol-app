import type { CallableRequest } from "firebase-functions/v2/https";
import { HttpsError } from "firebase-functions/v2/https";
import type { Firestore } from "firebase-admin/firestore";

export type CompanyRole = "owner" | "admin" | "manager" | "staff" | "readOnly";
export type CallableAuth = CallableRequest["auth"];

export interface CompanyMember {
  uid: string;
  role: CompanyRole;
  active: boolean;
  locationIds: string[] | "all";
}

export function assertAuthenticated(auth: CallableAuth): string {
  if (!auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }

  return auth.uid;
}

export async function requireCompanyMember(
  db: Firestore,
  auth: CallableAuth,
  companyId: string,
): Promise<CompanyMember> {
  const uid = assertAuthenticated(auth);
  const snapshot = await db
    .collection("companies")
    .doc(companyId)
    .collection("members")
    .doc(uid)
    .get();

  if (!snapshot.exists) {
    throw new HttpsError("permission-denied", "Company membership is required.");
  }

  const member = snapshot.data() as Partial<CompanyMember>;

  if (member.active !== true) {
    throw new HttpsError("permission-denied", "Company membership is inactive.");
  }

  if (!isCompanyRole(member.role) || !isLocationGrant(member.locationIds)) {
    throw new HttpsError("failed-precondition", "Company membership is invalid.");
  }

  return {
    uid,
    role: member.role,
    active: true,
    locationIds: member.locationIds,
  };
}

export async function requireCompanyRole(
  db: Firestore,
  auth: CallableAuth,
  companyId: string,
  allowedRoles: CompanyRole[],
): Promise<CompanyMember> {
  const member = await requireCompanyMember(db, auth, companyId);

  if (!allowedRoles.includes(member.role)) {
    throw new HttpsError("permission-denied", "Insufficient company role.");
  }

  return member;
}

export async function requireLocationAccess(
  db: Firestore,
  auth: CallableAuth,
  companyId: string,
  locationId: string,
): Promise<CompanyMember> {
  const member = await requireCompanyMember(db, auth, companyId);

  if (member.locationIds !== "all" && !member.locationIds.includes(locationId)) {
    throw new HttpsError("permission-denied", "Location access is required.");
  }

  return member;
}

export function assertLocationAccess(member: CompanyMember, locationId: string): void {
  if (member.locationIds !== "all" && !member.locationIds.includes(locationId)) {
    throw new HttpsError("permission-denied", "Location access is required.");
  }
}

function isCompanyRole(value: unknown): value is CompanyRole {
  return (
    value === "owner"
    || value === "admin"
    || value === "manager"
    || value === "staff"
    || value === "readOnly"
  );
}

function isLocationGrant(value: unknown): value is string[] | "all" {
  return value === "all" || (Array.isArray(value) && value.every((id) => typeof id === "string"));
}

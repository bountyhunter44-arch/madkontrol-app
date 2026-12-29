import { HttpsError } from "firebase-functions/v2/https";

export interface CreateInitialCompanyRequest {
  companyName: string;
  locationName?: string;
}

export interface CompanyContextRequest {
  companyId: string;
}

export function parseCreateInitialCompanyRequest(data: unknown): CreateInitialCompanyRequest {
  const object = objectValue(data);

  return {
    companyName: requiredTrimmedString(object.companyName, "companyName", 120),
    locationName: optionalTrimmedString(object.locationName, "locationName", 120),
  };
}

export function parseCompanyContextRequest(data: unknown): CompanyContextRequest {
  const object = objectValue(data);

  return {
    companyId: requiredTrimmedString(object.companyId, "companyId", 200),
  };
}

function objectValue(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpsError("invalid-argument", "Request data must be an object.");
  }

  return data as Record<string, unknown>;
}

function requiredTrimmedString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HttpsError("invalid-argument", `${field} is required.`);
  }

  const trimmed = value.trim();

  if (trimmed.length > maxLength) {
    throw new HttpsError("invalid-argument", `${field} is too long.`);
  }

  return trimmed;
}

function optionalTrimmedString(value: unknown, field: string, maxLength: number): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new HttpsError("invalid-argument", `${field} must be a string.`);
  }

  const trimmed = value.trim();

  if (trimmed.length === 0) {
    return undefined;
  }

  if (trimmed.length > maxLength) {
    throw new HttpsError("invalid-argument", `${field} is too long.`);
  }

  return trimmed;
}

export const healthCheckCorsOrigins = [
  "https://madkontrollen-inventory.web.app",
  "https://madkontrollen-inventory.firebaseapp.com",
  "http://localhost:5000",
  "http://localhost:5173",
];

export interface HealthCheckResponse {
  ok: true;
  service: "lagerkontrol-pro";
  projectId: "madkontrollen-inventory";
  region: "us-central1";
  timestamp: string;
}

export function healthCheckHandler(): HealthCheckResponse {
  return {
    ok: true,
    service: "lagerkontrol-pro",
    projectId: "madkontrollen-inventory",
    region: "us-central1",
    timestamp: new Date().toISOString(),
  };
}

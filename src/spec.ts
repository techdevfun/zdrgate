export type DataClass = "public" | "internal" | "confidential" | "regulated";

export type Assurance =
  | "verified-zdr"
  | "standard-zdr"
  | "self-attested"
  | "safety-retention"
  | "provisional"
  | "unknown";

export type Fallback = "deny" | "same-assurance" | "any";

export interface Provider {
  name: string;
  assurance: Assurance;
  auditDate?: string;
  auditSummaryUrl?: string;
  tee?: boolean;
  retentionDays?: number;
}

export interface RouteLogging {
  endpoint?: boolean;
  model?: boolean;
  provider?: boolean;
}

export interface AllowEntry {
  rule: string;
  route?: string;
  provider?: string;
  owner?: string;
  expiry?: string;
  rationale?: string;
}

export interface Route {
  name: string;
  dataClass: DataClass;
  gateway: string;
  apiKeyScope?: string;
  providers: Provider[];
  fallback: Fallback;
  logging?: RouteLogging;
  zdr?: boolean;
  allow?: AllowEntry[];
}

export interface RoutesSpec {
  routes: Route[];
  allow?: AllowEntry[];
}

const DATA_CLASSES: DataClass[] = [
  "public",
  "internal",
  "confidential",
  "regulated",
];
const ASSURANCES: Assurance[] = [
  "verified-zdr",
  "standard-zdr",
  "self-attested",
  "safety-retention",
  "provisional",
  "unknown",
];
const FALLBACKS: Fallback[] = ["deny", "same-assurance", "any"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(path: string, message: string): never {
  throw new Error(`${path}: ${message}`);
}

function reqString(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): string {
  const value = obj[key];
  if (typeof value !== "string" || value.trim() === "") {
    fail(`${path}.${key}`, "must be a non-empty string");
  }
  return value as string;
}

function optString(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): string | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") fail(`${path}.${key}`, "must be a string");
  return value as string;
}

function optBool(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): boolean | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") fail(`${path}.${key}`, "must be a boolean");
  return value as boolean;
}

function parseAllow(value: unknown, path: string): AllowEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(path, "must be an array");
  return value.map((entry, i) => {
    const at = `${path}[${i}]`;
    if (!isRecord(entry)) fail(at, "must be an object");
    return {
      rule: reqString(entry, "rule", at),
      route: optString(entry, "route", at),
      provider: optString(entry, "provider", at),
      owner: optString(entry, "owner", at),
      expiry: optString(entry, "expiry", at),
      rationale: optString(entry, "rationale", at),
    };
  });
}

function parseProvider(value: unknown, path: string): Provider {
  if (!isRecord(value)) fail(path, "must be an object");
  const assurance = reqString(value, "assurance", path);
  if (!ASSURANCES.includes(assurance as Assurance)) {
    fail(
      `${path}.assurance`,
      `must be one of ${ASSURANCES.join(", ")} (got "${assurance}")`,
    );
  }
  const retention = value["retentionDays"];
  if (
    retention !== undefined &&
    (typeof retention !== "number" || retention < 0)
  ) {
    fail(`${path}.retentionDays`, "must be a non-negative number");
  }
  return {
    name: reqString(value, "name", path),
    assurance: assurance as Assurance,
    auditDate: optString(value, "auditDate", path),
    auditSummaryUrl: optString(value, "auditSummaryUrl", path),
    tee: optBool(value, "tee", path),
    retentionDays: retention as number | undefined,
  };
}

function parseRoute(value: unknown, path: string): Route {
  if (!isRecord(value)) fail(path, "must be an object");
  const dataClass = reqString(value, "dataClass", path);
  if (!DATA_CLASSES.includes(dataClass as DataClass)) {
    fail(
      `${path}.dataClass`,
      `must be one of ${DATA_CLASSES.join(", ")} (got "${dataClass}")`,
    );
  }
  const fallback = value["fallback"] ?? "deny";
  if (!FALLBACKS.includes(fallback as Fallback)) {
    fail(`${path}.fallback`, `must be one of ${FALLBACKS.join(", ")}`);
  }
  const providersRaw = value["providers"];
  if (!Array.isArray(providersRaw)) {
    fail(`${path}.providers`, "must be an array");
  }
  let logging: RouteLogging | undefined;
  const loggingRaw = value["logging"];
  if (loggingRaw !== undefined) {
    if (!isRecord(loggingRaw)) fail(`${path}.logging`, "must be an object");
    logging = {
      endpoint: optBool(loggingRaw, "endpoint", `${path}.logging`),
      model: optBool(loggingRaw, "model", `${path}.logging`),
      provider: optBool(loggingRaw, "provider", `${path}.logging`),
    };
  }
  return {
    name: reqString(value, "name", path),
    dataClass: dataClass as DataClass,
    gateway: reqString(value, "gateway", path),
    apiKeyScope: optString(value, "apiKeyScope", path),
    providers: providersRaw.map((p, i) =>
      parseProvider(p, `${path}.providers[${i}]`),
    ),
    fallback: fallback as Fallback,
    logging,
    zdr: optBool(value, "zdr", path),
    allow: parseAllow(value["allow"], `${path}.allow`),
  };
}

export function parseSpec(text: string): RoutesSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(
      `invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  if (!isRecord(raw)) fail("spec", "must be a JSON object");
  const routesRaw = raw["routes"];
  if (!Array.isArray(routesRaw)) fail("spec.routes", "must be an array");
  if (routesRaw.length === 0) fail("spec.routes", "must not be empty");
  const routes = routesRaw.map((r, i) => parseRoute(r, `routes[${i}]`));
  const seen = new Set<string>();
  for (const route of routes) {
    if (seen.has(route.name)) {
      fail("spec.routes", `duplicate route name "${route.name}"`);
    }
    seen.add(route.name);
  }
  return { routes, allow: parseAllow(raw["allow"], "spec.allow") };
}

export const ASSURANCE_RANK: Record<Assurance, number> = {
  "verified-zdr": 6,
  "standard-zdr": 5,
  "self-attested": 4,
  "safety-retention": 3,
  provisional: 2,
  unknown: 1,
};

export function requiredAssurance(dataClass: DataClass): Assurance | null {
  if (dataClass === "confidential" || dataClass === "regulated") {
    return "verified-zdr";
  }
  if (dataClass === "internal") return "standard-zdr";
  return null;
}

export function parseDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  if (date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

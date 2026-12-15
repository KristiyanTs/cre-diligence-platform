import { parse } from "csv-parse/sync";
import { z } from "zod";

// Parses the structured registries. A bad row is skipped and reported, so one typo does not
// hide the rest. A file that cannot be read at all throws, because an empty lien registry
// would look the same as "no liens".

export const registryNames = [
  "parcels", "companies", "ownership", "company_relationships",
  "zoning_assignments", "permitted_uses", "liens",
] as const;
export type RegistryName = (typeof registryNames)[number];
export type RegistryFiles = Record<RegistryName, string>;

export interface RegistrySource {
  kind: "registry";
  file: RegistryName;
  /** Line number in a CSV file, position (from 1) in a JSON file. */
  row: number;
  recordId: string;
  /** The folder the file is in, when it is not the main one. */
  folder?: string;
}
export interface DocumentSource {
  kind: "document";
  docId: string;
  page: number;
  quote: string;
}
export type Source = RegistrySource | DocumentSource;

/** A problem found while loading. `row` is 0 when it concerns the whole file. */
export interface Issue {
  file: RegistryName | "documents";
  row: number;
  recordId: string | null;
  message: string;
}

export const uses = ["mixed_use", "multifamily_residential", "retail", "office", "light_industrial"] as const;
export type Use = (typeof uses)[number];

const id = z.string().trim().min(1);
const date = z.iso.date();
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" || value === undefined ? null : value), schema.nullable());
const amount = z.string().regex(/^\d+(\.\d+)?$/, "must be a plain number").transform(Number);

const endsAfterStart = (r: { valid_from: string; valid_to: string | null }) =>
  r.valid_to === null || r.valid_to > r.valid_from;
const intervalError = { message: "valid_to must be after valid_from" };

/** For query arguments. A malformed date would otherwise compare as text and match nothing. */
export const isIsoDate = (value: string) => date.safeParse(value).success;

const permission = z.enum(["by_right", "conditional", "prohibited"]);
export type Permission = z.infer<typeof permission>;

/** Degrees, or nothing. A column that is left out means the same. */
const coordinate = (limit: number) => optional(z.string().regex(/^-?\d+(\.\d+)?$/, "must be a plain number").transform(Number)
  .refine((n) => Math.abs(n) <= limit, `must be between -${limit} and ${limit}`));
const optionalColumns = ["latitude", "longitude"];

const schemas = {
  parcels: z.object({
    parcel_id: id, label: id, address: id, lot_area_sqft: amount, building_area_sqft: amount, existing_use: id,
    latitude: coordinate(90), longitude: coordinate(180),
  }),
  companies: z.object({
    company_id: id, legal_name: id, status: z.enum(["active", "dissolved"]),
    registered_address: id, officers: z.array(z.string()),
  }),
  ownership: z.object({
    record_id: id, parcel_id: id, owner_company_id: id, owner_name_as_recorded: id,
    valid_from: date, valid_to: optional(date), recorded_date: date, deed_ref: id,
  }).refine(endsAfterStart, intervalError),
  company_relationships: z.object({
    record_id: id, parent_company_id: id, child_company_id: id,
    ownership_percent: amount.refine((n) => n > 0 && n <= 100, "must be above 0 and at most 100"),
    valid_from: date, valid_to: optional(date),
  }).refine(endsAfterStart, intervalError),
  zoning_assignments: z.object({
    record_id: id, parcel_id: id, district_code: id, valid_from: date, valid_to: optional(date), ordinance_ref: id,
  }).refine(endsAfterStart, intervalError),
  // Strict, and `valid_to` must be present: a misspelled key would turn an expired rule into a current one.
  permitted_uses: z.strictObject({
    rule_id: id, district_code: id, district_name: id, valid_from: date, valid_to: date.nullable(),
    ordinance_ref: id, uses: z.record(z.enum(uses), permission),
  }).refine(endsAfterStart, intervalError),
  liens: z.object({
    lien_id: id, lien_type: id, holder: id, debtor_company_id: optional(id), debtor_name_as_recorded: id,
    secured_parcel_id: optional(id), amount_usd: amount, status: z.enum(["active", "released"]),
    recorded_date: date, released_date: optional(date), instrument_ref: id,
  }).refine((l) => (l.status === "released") === (l.released_date !== null), {
    message: "status and released_date disagree",
  }).refine((l) => l.released_date === null || l.released_date >= l.recorded_date, {
    message: "released_date is before recorded_date",
  }),
};

const idFields: Record<RegistryName, string> = {
  parcels: "parcel_id", companies: "company_id", ownership: "record_id", company_relationships: "record_id",
  zoning_assignments: "record_id", permitted_uses: "rule_id", liens: "lien_id",
};

export type Row<N extends RegistryName> = z.infer<(typeof schemas)[N]> & { source: RegistrySource };
export type Registries = { [N in RegistryName]: Row<N>[] } & { issues: Issue[] };

function rawRows(file: RegistryName, text: string): { row: number; value: unknown; error?: string }[] {
  if (file === "companies" || file === "permitted_uses") {
    const items: unknown = JSON.parse(text);
    if (!Array.isArray(items)) throw new Error("expected a JSON array");
    return items.map((value, index) => ({ row: index + 1, value }));
  }
  const parsed = parse(text, { info: true, relax_column_count: true, skip_empty_lines: true, bom: true }) as
    unknown as { record: string[]; info: { lines: number } }[];
  const header = parsed[0]?.record;
  const missing = Object.keys(schemas[file].shape).filter((column) => !header?.includes(column) && !optionalColumns.includes(column));
  if (!header || missing.length > 0) throw new Error(`missing columns: ${missing.join(", ")}`);
  return parsed.slice(1).map(({ record, info }) => ({
    row: info.lines,
    value: Object.fromEntries(header.map((column, i) => [column, record[i]])),
    // A stray comma shifts every later value, so the row cannot be trusted.
    ...(record.length !== header.length && { error: `expected ${header.length} columns, found ${record.length}` }),
  }));
}

/** Reads the registries of one folder. A file that is left out of `files` has no records. `folder` is named in every source. */
export function parseRegistries(files: Partial<RegistryFiles>, folder?: string): Registries {
  const issues: Issue[] = [];

  function load<N extends RegistryName>(file: N): Row<N>[] {
    const text = files[file];
    if (text === undefined) return [];
    let raw;
    try {
      raw = rawRows(file, text);
    } catch (error) {
      throw new Error(`Cannot read registry "${file}": ${error instanceof Error ? error.message : error}`);
    }
    if (raw.length === 0) issues.push({ file, row: 0, recordId: null, message: "file has no records" });
    const seen = new Set<string>();
    const rows: Row<N>[] = [];
    for (const { row, value, error } of raw) {
      const rawId = (value as Record<string, unknown> | null)?.[idFields[file]];
      const recordId = typeof rawId === "string" && rawId.trim() ? rawId.trim() : null;
      const result = schemas[file].safeParse(value);
      if (error || !result.success) {
        const message = error ?? result.error!.issues.map((i) => `${i.path.join(".")} ${i.message}`.trim()).join("; ");
        issues.push({ file, row, recordId, message });
        continue;
      }
      if (recordId === null || seen.has(recordId)) {
        issues.push({ file, row, recordId, message: `duplicate ID ${recordId}, first record kept` });
        continue;
      }
      seen.add(recordId);
      rows.push({ ...result.data, source: { kind: "registry", file, row, recordId, ...(folder && { folder }) } } as unknown as Row<N>);
    }
    return rows;
  }

  return {
    parcels: load("parcels"), companies: load("companies"), ownership: load("ownership"),
    company_relationships: load("company_relationships"), zoning_assignments: load("zoning_assignments"),
    permitted_uses: load("permitted_uses"), liens: load("liens"), issues,
  };
}

/** Adds the records of another folder. An ID already in use is reported and its first record kept. */
export function mergeRegistries(first: Registries, second: Registries): Registries {
  const issues = [...first.issues, ...second.issues];
  function merge<N extends RegistryName>(file: N): Registries[N] {
    const [kept, others] = [first[file], second[file]] as [{ source: RegistrySource }[], { source: RegistrySource }[]];
    const seen = new Set(kept.map((row) => row.source.recordId));
    const added = others.filter(({ source }) => {
      if (!seen.has(source.recordId)) return true;
      issues.push({ file, row: source.row, recordId: source.recordId, message: `duplicate ID ${source.recordId}, first record kept` });
      return false;
    });
    return [...kept, ...added] as unknown as Registries[N];
  }
  return {
    parcels: merge("parcels"), companies: merge("companies"), ownership: merge("ownership"), company_relationships: merge("company_relationships"),
    zoning_assignments: merge("zoning_assignments"), permitted_uses: merge("permitted_uses"), liens: merge("liens"), issues,
  };
}

/** Records dated after the registry extract. No answer uses them, so each one is reported. */
export function recordsAfter(registries: Registries, extractDate: string): Issue[] {
  const dated: { source: RegistrySource; dates: (string | null)[] }[] = [
    ...registries.ownership.map((r) => ({ source: r.source, dates: [r.valid_from, r.recorded_date] })),
    ...registries.company_relationships.map((r) => ({ source: r.source, dates: [r.valid_from] })),
    ...registries.zoning_assignments.map((r) => ({ source: r.source, dates: [r.valid_from] })),
    ...registries.permitted_uses.map((r) => ({ source: r.source, dates: [r.valid_from] })),
    ...registries.liens.map((r) => ({ source: r.source, dates: [r.recorded_date, r.released_date] })),
  ];
  return dated.flatMap(({ source: { file, row, recordId }, dates }) => {
    const late = dates.find((d) => d !== null && d > extractDate);
    return late ? [{ file, row, recordId, message: `dated ${late}, after the registry extract of ${extractDate}, so answers do not count it` }] : [];
  });
}

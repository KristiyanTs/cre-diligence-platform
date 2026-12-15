import { join } from "node:path";
import { buildGraph, type BuiltGraph } from "../src/core/graph.ts";
import { readRegistryFiles } from "../src/core/load-registries.ts";
import { parseRegistries, type RegistryFiles } from "../src/core/registry.ts";
import type { Workbench } from "../src/server/contract.ts";

export const today = "2026-12-01";
export const dataDir = join(import.meta.dirname, "..", "data");
export const seedFiles = () => readRegistryFiles(join(dataDir, "registries"));
/** What the page shows about the six hand-made properties. */
export const allSummaries = (workbench: Workbench) => ["PE-1001", "PE-1002", "PE-1003", "PE-1004", "PE-1005", "PE-1006"].map((id) => workbench.property(id)!.summary);
export const build = (files: RegistryFiles): BuiltGraph => buildGraph(parseRegistries(files));

/** Seed data with one exact text replaced. Fails if the text is not there. */
export function buildEdited(file: keyof RegistryFiles, from: string, to: string): BuiltGraph {
  const files = seedFiles();
  if (!files[file].includes(from)) throw new Error(`"${from}" is not in ${file}`);
  return build({ ...files, [file]: files[file].replace(from, to) });
}

const company = (id: string, name: string) =>
  ({ company_id: id, legal_name: name, status: "active", registered_address: "1 Test Street", officers: [] });

/**
 * A small registry with no relation to the seed data. T-1 owns P-1. Each file also has one record
 * about P-2 and T-8/T-9 that touches nothing else, so no file is empty.
 */
export function tinyFiles(rows: {
  companies?: [id: string, name: string][]; ownership?: string[]; relationships?: string[]; zoning?: string[]; liens?: string[];
} = {}): RegistryFiles {
  const csv = (header: string, lines: string[] = []) => [header, ...lines, ""].join("\n");
  return {
    parcels: csv("parcel_id,label,address,lot_area_sqft,building_area_sqft,existing_use",
      ["P-1,Parcel One,1 Test Street,1000,500,office", "P-2,Parcel Two,2 Test Street,1000,500,office"]),
    companies: JSON.stringify([
      company("T-1", "Alder Owner LLC"), company("T-2", "Birch Parent LP"), company("T-3", "Cedar Sister LLC"),
      company("T-8", "Quince Filler LLC"), company("T-9", "Yarrow Filler LLC"),
      ...(rows.companies ?? []).map(([id, name]) => company(id, name)),
    ]),
    ownership: csv("record_id,parcel_id,owner_company_id,owner_name_as_recorded,valid_from,valid_to,recorded_date,deed_ref",
      rows.ownership ?? ["O-1,P-1,T-1,Alder Owner LLC,2020-01-01,,2020-01-02,D-1"]),
    company_relationships: csv("record_id,parent_company_id,child_company_id,ownership_percent,valid_from,valid_to",
      ["R-0,T-8,T-9,100,2020-01-01,", ...(rows.relationships ?? [])]),
    zoning_assignments: csv("record_id,parcel_id,district_code,valid_from,valid_to,ordinance_ref",
      ["Z-0,P-2,D-1,2010-01-01,,X-1", ...(rows.zoning ?? [])]),
    permitted_uses: JSON.stringify([{
      rule_id: "U-1", district_code: "D-1", district_name: "Test", valid_from: "2010-01-01", valid_to: "2020-01-01", ordinance_ref: "X-1",
      uses: { mixed_use: "by_right", multifamily_residential: "prohibited", retail: "by_right", office: "by_right", light_industrial: "prohibited" },
    }]),
    liens: csv("lien_id,lien_type,holder,debtor_company_id,debtor_name_as_recorded,secured_parcel_id,amount_usd,status,recorded_date,released_date,instrument_ref",
      ["L-0,tax,City,T-9,Yarrow Filler LLC,P-2,1,active,2021-01-01,,I-0", ...(rows.liens ?? [])]),
  };
}

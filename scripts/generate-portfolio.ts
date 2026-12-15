import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nameDifference } from "../src/core/company-names.ts";
import { readRegistryFiles } from "../src/core/load-registries.ts";
import { parseRegistries } from "../src/core/registry.ts";

// Writes data/portfolio: fictional properties that bring the total to 5,000, so the app is used at the size it is
// meant for. The six in data/registries stay as they are, because the answer key and the saved answers rest on them.
// The same seed always gives the same files.

const TOTAL = 5000;
const root = join(import.meta.dirname, "..");
const output = join(root, "data", "portfolio");
const main = parseRegistries(readRegistryFiles(join(root, "data", "registries")));
const count = TOTAL - main.parcels.length;

// mulberry32, a small random generator with a fixed start
let state = 20261201;
function random(): number {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const chance = (share: number) => random() < share;
const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
const pad = (n: number) => String(n).padStart(2, "0");
const day = (firstYear: number, lastYear: number) => `${between(firstYear, lastYear)}-${pad(between(1, 12))}-${pad(between(1, 28))}`;

// None of these streets is one of the six's, so "Harbor Street" still means one property.
const streets = ["Cooper", "Chandler", "Orchard", "Ferry", "Granary", "Beacon", "Quarry", "Lantern", "Wharf", "Mason", "Juniper", "Canal", "Weaver", "Anchor",
  "Saddler", "Larch", "Depot", "Market", "Kiln", "Pilot", "Ropewalk", "Station", "Bridge", "Garnet", "Heron", "Ironside", "Linden", "Mercer", "Northgate", "Osprey",
  "Parade", "Quince", "Ridge", "Salter", "Thistle", "Umber", "Vintner", "Willow", "Yarrow", "Cutler"];
const streetTypes = ["Street", "Avenue", "Road", "Lane", "Court", "Row"];
const groupFirst = ["Alder", "Brightwater", "Calderstone", "Dunmore", "Eastwick", "Fairlead", "Grantham", "Holloway", "Inverness", "Kestrelmoor", "Lowell", "Marlowe", "Northbank",
  "Oakhurst", "Penrose", "Redfern", "Stanton", "Thornbury", "Underhill", "Westbrook", "Ashdown", "Blackthorn", "Copperfield", "Dovetail", "Elmsworth", "Foxglove"];
const groupSecond = ["Holdings", "Properties", "Estates", "Realty", "Land", "Partners", "Investments", "Development", "Commercial", "Equity"];
const surnames = ["Abernathy", "Balogun", "Castellanos", "Dimitriou", "Eriksson", "Fitzgerald", "Gunawardena", "Hashimoto", "Ivanova", "Johansson", "Kowalczyk", "Lindqvist", "Mbeki",
  "Nakamura", "Okonkwo", "Papadakis", "Quintero", "Rasmussen", "Szymanski", "Takahashi", "Ueda", "Villanueva", "Wojcik", "Yilmaz", "Zielinski"];
const lenders = ["Brackwater Savings Bank", "Third Coast Mutual", "Oriel Commercial Lending", "Pennant Trust Company", "Meridian Building Society"];
const trades = ["Copperline Plumbing Inc.", "Fenwick Electrical Ltd.", "Summit Scaffolding Inc.", "Verity Legal Services LLP"];
const inspectors = ["Northgate Site Assessment", "Brackwater Environmental Services", "Larkfield Building Surveyors"];

/** Existing use, the district it is usually in, and how often it occurs. */
const kinds = [
  { use: "offices", districts: ["CG-2", "MX-3"], weight: 24 }, { use: "retail", districts: ["CN-1", "MX-3", "CG-2"], weight: 26 },
  { use: "retail and offices", districts: ["CG-2", "MX-3"], weight: 18 }, { use: "warehouse", districts: ["LI-1"], weight: 16 },
  { use: "parking and storage", districts: ["CG-2", "LI-1"], weight: 7 }, { use: "vacant workshop", districts: ["LI-1"], weight: 9 },
].flatMap((kind) => Array.from({ length: kind.weight }, () => kind));
const ordinances: Record<string, [start: string, reference: string]> = {
  "CG-2": ["2004-03-01", "ORD-2004-11"], "LI-1": ["2004-03-01", "ORD-2004-11"], "CN-1": ["2008-05-01", "ORD-2008-09"], "MX-3": ["2015-06-01", "ORD-2015-18"],
};
const districtNames: Record<string, string> = { "CG-2": "General Commercial", "LI-1": "Light Industrial", "CN-1": "Neighborhood Commercial", "MX-3": "Mixed Use" };

/** Sentences the extraction rules read, each with the finding that calls for the work. */
const works = [
  { finding: "Solvent vapor was detected in soil gas beneath the floor slab.", order: "A vapor barrier must be installed before any residential occupancy of the building." },
  { finding: "Asbestos was confirmed in the boiler room pipe insulation.", order: "The asbestos must be removed by a licensed contractor before demolition or renovation of the building." },
  { finding: "The survey identified a buried steel tank beside the loading area.", order: "The tank must be removed before excavation on the parcel." },
  { finding: "The roof covering is worn and lets in water at two points.", order: "The roof must be repaired within 12 months of this report, and removal of the old covering is required first." },
];
const conditions = [
  "The building is in good condition for its age. No cracks or leaks were seen.", "The building is in fair condition. Paint and window seals are worn on the street side.",
  "The structure is sound. The heating system is old but was working during the visit.", "The building is well kept. The owner showed records of yearly upkeep.",
];

type Row = (string | number)[];
const parcels: Row[] = [], ownership: Row[] = [], zoning: Row[] = [], liens: Row[] = [], stakes: Row[] = [];
const companies: { company_id: string; legal_name: string; status: string; registered_address: string; officers: string[] }[] = [];
const documents: { docId: string; pages: string[] }[] = [];

const mainNames = [...main.companies.map((c) => c.legal_name), ...main.ownership.map((o) => o.owner_name_as_recorded), ...main.liens.flatMap((l) => [l.debtor_name_as_recorded, l.holder])];
const initial = () => String.fromCharCode(65 + between(0, 25));
const officers = new Set<string>();
function newOfficer(): string {
  for (;;) {
    const name = `${initial()}. ${initial()}. ${pick(surnames)}`;
    if (!officers.has(name)) { officers.add(name); return name; }
  }
}
function addCompany(legal_name: string): string {
  if (mainNames.some((name) => nameDifference(name, legal_name) !== null)) throw new Error(`"${legal_name}" looks like a company in the main registries`);
  const company_id = `C-${1001 + companies.length}`;
  companies.push({ company_id, legal_name, status: "active", registered_address: `${between(1, 400)} Larkspur Plaza, Port Ellery`, officers: [newOfficer()] });
  return company_id;
}
const legalName = (id: string) => companies[Number(id.slice(2)) - 1001]!.legal_name;

/** Laid out like the text of the PDFs, so the same code reads both. */
function addDocument(kind: "inspection" | "zoning-disclosure", parcelId: string, issuer: string, issuedOn: string, sections: [heading: string, text: string][]) {
  const title = kind === "inspection" ? "Property Inspection Report" : "Municipal Zoning Disclosure";
  const header = `FICTIONAL SAMPLE DATA. Not a real property, company or agency.\n${title}\n${issuer} | Issued ${issuedOn} | Parcel ${parcelId} | Page 1 of 1`;
  documents.push({ docId: `${kind}-${parcelId}${kind === "inspection" ? `-${issuedOn.slice(0, 4)}` : ""}`, pages: [[header, ...sections.map(([heading, text], i) => `${i + 1}. ${heading}\n${text}`)].join("\n")] });
}

// Owners of several properties. Some of them belong to a parent company.
const groups = [...groupFirst.flatMap((first) => groupSecond.map((second) => `${first} ${second}`))];
const owners: string[] = [];
while (owners.length < 190) {
  const [name] = groups.splice(Math.floor(random() * groups.length), 1);
  owners.push(addCompany(`${name} ${pick(["LLC", "LP", "Inc."])}`));
}
for (const parent of owners.slice(0, 30)) {
  for (let i = 0; i < 2; i++) {
    const child = owners[30 + stakes.length]!;
    stakes.push([`REL-${1001 + stakes.length}`, parent, child, pick([100, 80, 75, 60]), day(2010, 2017), ""]);
  }
}

const addresses = new Set(main.parcels.map((p) => p.address));
function newAddress(): string {
  for (;;) {
    const address = `${between(1, 480)} ${pick(streets)} ${pick(streetTypes)}`;
    if (!addresses.has(address)) { addresses.add(address); return address; }
  }
}

for (let i = 0; i < count; i++) {
  const number = 1001 + main.parcels.length + i, id = `PE-${number}`, address = newAddress(), kind = pick(kinds);
  const building = between(30, 900) * 100;
  // Inside one city, because made-up addresses have no real position.
  parcels.push([id, `Parcel ${number}`, address, Math.round(building * (0.6 + random() * 1.6) / 100) * 100, building, kind.use, (39.292 + random() * 0.03).toFixed(5), (-76.655 + random() * 0.06).toFixed(5)]);

  // Most buildings are held by a company of their own, named after the address.
  const inGroup = chance(0.14);
  const owner = inGroup ? pick(owners) : addCompany(`${address} ${pick(["LLC", "LLC", "LP"])}`);
  const bought = day(2018, 2024);
  // Sold, but the new owner's deed is not in the register yet.
  const ended = chance(0.03) ? day(2025, 2025) : "";
  ownership.push([`OWN-${1001 + i}`, id, owner, legalName(owner), bought, ended, bought, `DB-${bought.slice(0, 4)}-${number}`]);

  const district = pick(kind.districts), [start, reference] = ordinances[district]!;
  zoning.push([`ZON-${1001 + i}`, id, district, start, "", reference]);

  if (chance(inGroup ? 0.05 : 0.17)) {
    const type = pick(["mortgage", "mortgage", "mortgage", "tax", "judgment", "mechanics"]);
    const holder = type === "mortgage" ? pick(lenders) : type === "tax" ? "Ellery County Treasurer" : pick(trades);
    const amount = type === "mortgage" ? between(30, 600) * 10_000 : between(40, 2400) * 100;
    const released = chance(0.12), recorded = day(2024, 2025);
    liens.push([`LIEN-${1001 + liens.length}`, type, holder, owner, legalName(owner), id, amount, released ? "released" : "active", recorded, released ? day(2026, 2026).replace(/-1[12]-/, "-10-") : "", `INS-${recorded.slice(0, 4)}-${number}`]);
  }

  const disputed = chance(0.045), banned = chance(0.035);
  if (disputed || banned || chance(0.15)) {
    // A disclosure that names another district makes the two sources disagree.
    const stated = disputed ? pick(Object.keys(ordinances).filter((code) => code !== district)) : district;
    const sections: [string, string][] = [["Zoning status", `Parcel ${id}, ${address}, is in the ${stated} ${districtNames[stated]} district.`]];
    if (banned) sections.push(["Recorded restrictions", `A recorded covenant, instrument COV-${between(1990, 2024)}-${number}, prohibits ${pick(["residential", "residential", "retail"])} use of the parcel. The covenant runs with the land and has no expiry date.`]);
    addDocument("zoning-disclosure", id, "City of Port Ellery Planning Office", day(2026, 2026).replace(/-1[12]-/, "-09-"), sections);
  }

  if (!chance(0.075)) {
    const work = chance(0.12) ? pick(works) : null;
    addDocument("inspection", id, pick(inspectors), day(2023, 2025), [
      ["Scope", `Walk-through inspection of the building at ${address}, parcel ${id}.`],
      ["Findings", work ? work.finding : "No visible staining, odors or leaks were observed."],
      ...(work ? [["Required mitigation", work.order] as [string, string]] : []),
      ["General condition", pick(conditions)],
    ]);
  }
}

const cell = (value: string | number) => (/[",]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value));
const csv = (header: string, rows: Row[]) => `${header}\n${rows.map((row) => row.map(cell).join(",")).join("\n")}\n`;
const lines = (items: object[]) => items.map((item) => JSON.stringify(item));
const files: Record<string, string> = {
  "parcels.csv": csv("parcel_id,label,address,lot_area_sqft,building_area_sqft,existing_use,latitude,longitude", parcels),
  "ownership.csv": csv("record_id,parcel_id,owner_company_id,owner_name_as_recorded,valid_from,valid_to,recorded_date,deed_ref", ownership),
  "company_relationships.csv": csv("record_id,parent_company_id,child_company_id,ownership_percent,valid_from,valid_to", stakes),
  "zoning_assignments.csv": csv("record_id,parcel_id,district_code,valid_from,valid_to,ordinance_ref", zoning),
  "liens.csv": csv("lien_id,lien_type,holder,debtor_company_id,debtor_name_as_recorded,secured_parcel_id,amount_usd,status,recorded_date,released_date,instrument_ref", liens),
  "companies.json": `[\n${lines(companies).join(",\n")}\n]\n`,
  "documents.jsonl": `${lines(documents).join("\n")}\n`,
};
mkdirSync(output, { recursive: true });
for (const [name, text] of Object.entries(files)) writeFileSync(join(output, name), text);
console.log(`Wrote ${parcels.length} properties, ${companies.length} companies, ${liens.length} liens and ${documents.length} documents to ${output}`);

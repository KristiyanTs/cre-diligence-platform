import { readFileSync } from "node:fs";
import { join } from "node:path";
import { registryNames, type RegistryFiles, type RegistryName } from "./registry.ts";

const pathOf = (directory: string, name: RegistryName) =>
  join(/* turbopackIgnore: true */ directory, `${name}.${name === "companies" || name === "permitted_uses" ? "json" : "csv"}`);

export const readRegistryFiles = (directory: string) =>
  Object.fromEntries(registryNames.map((name) => [name, readFileSync(pathOf(directory, name), "utf8")])) as RegistryFiles;

/** For a folder that adds records to the main one. The rules on uses are the main folder's. Any other missing file stops the start, or its records would read as "nothing found". */
export const readExtraRegistryFiles = (directory: string): Partial<RegistryFiles> =>
  Object.fromEntries(registryNames.filter((name) => name !== "permitted_uses").map((name) => [name, readFileSync(pathOf(directory, name), "utf8")]));

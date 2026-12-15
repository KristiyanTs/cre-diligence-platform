import { debtName } from "../core/everyday-words.ts";
import type { PermissionResult } from "../core/queries.ts";
import type { Use } from "../core/registry.ts";
import type { DebtFinding, OwnerFinding, ProblemKind, PropertyRow, PropertySummary, StatedFinding, Topic, UseFinding } from "../server/contract.ts";
import type { IconName } from "./icons.tsx";
import { formatDate, formatLongDate, formatMoney } from "./wording.ts";

// Turns what the records say about a property into short answers in everyday words. Fixed rules only,
// so the same records always give the same answer. Nothing here comes from a model.

export type Tone = "good" | "bad" | "warn" | "plain";
export interface ShortAnswer { tone: Tone; text: string }
export interface LongAnswer { tone: Tone; icon: IconName; title: string; text: string; advice: string | null }

const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// What can be built

export const namesOfUses: Record<Use, { name: string; hint: string | null; icon: IconName; plural: boolean }> = {
  mixed_use: { name: "Homes above shops", hint: null, icon: "mixed", plural: true },
  multifamily_residential: { name: "Apartment building", hint: "Homes, no shops", icon: "apartments", plural: false },
  retail: { name: "Shops", hint: null, icon: "shop", plural: true },
  office: { name: "Offices", hint: null, icon: "office", plural: true },
  light_industrial: { name: "Light industry", hint: "Workshops, storage", icon: "factory", plural: false },
};
const isHome = (use: Use) => use === "mixed_use" || use === "multifamily_residential";

export const permissionLabel: Record<PermissionResult, ShortAnswer & { icon: IconName }> = {
  by_right: { tone: "good", icon: "check", text: "Allowed" },
  conditional: { tone: "warn", icon: "question", text: "Needs approval" },
  prohibited: { tone: "bad", icon: "cross", text: "Not allowed" },
  no_rule: { tone: "plain", icon: "question", text: "No rule on file" },
  contradictory: { tone: "warn", icon: "split", text: "Records disagree" },
};

/** Documents that would change the answer. One that names another zone with the same result does not. */
export const openDisputes = (finding: UseFinding) => finding.disputes.filter((d) => d.permission !== finding.permission);

export function labelOfUse(finding: UseFinding): ShortAnswer & { icon: IconName } {
  if (finding.banned) return permissionLabel.prohibited;
  if (openDisputes(finding).length > 0) return { tone: "warn", icon: "split", text: "Sources disagree" };
  // Nothing unread can turn the zoning's "no" into a "yes".
  if (finding.unsure && (finding.permission === "by_right" || finding.permission === "conditional")) return { tone: "warn", icon: "question", text: "Check first" };
  return permissionLabel[finding.permission];
}

/** The full answer for one use. Says "the zoning rules allow it", never that nothing else stands in the way. */
export function verdictOnUse(finding: UseFinding): LongAnswer {
  const { name, plural } = namesOfUses[finding.use];
  const label = labelOfUse(finding);
  const answer = (title: string, text: string, advice: string | null = null): LongAnswer => ({ tone: label.tone, icon: label.icon, title, text, advice });
  if (finding.banned) {
    return answer("Not allowed", `A ban recorded against this property rules it out${finding.permission === "prohibited" ? ", and so do the city's rules for this zone" : ", whatever the city's rules say"}.`);
  }
  if (openDisputes(finding).length > 0) {
    return answer("It's not clear yet", "Two sources give different answers. Both are shown below.", "ask the city planning office to confirm in writing which one is right.");
  }
  if (label.text === "Check first") {
    const zoning = `The city's rules for this zone ${finding.permission === "by_right" ? "allow it" : "allow it with a permit"}`;
    return finding.unsure === "records" ? answer("We can't be sure", `${zoning}, but some records could not be read.`, "ask the city planning office to confirm it.")
      : answer("Check the restriction first", `${zoning}, but a document on file may not. We couldn't work out what it rules out.`, "have a lawyer read the restriction before you commit.");
  }
  const current = finding.periods.at(-1);
  const earlier = finding.periods.at(-2);
  switch (finding.permission) {
    case "by_right": return answer("Allowed", "The city's rules for this zone allow it without a special permit.");
    case "conditional": return answer("Only with approval", "It is possible only if the city's planning board grants a permit.", "ask the planning board for approval before you commit.");
    case "prohibited": return current && earlier && (earlier.permission === "by_right" || earlier.permission === "conditional")
      ? answer("Not allowed anymore", `The rules for this property changed in ${current.from.slice(0, 4)}. ${name} ${plural ? "were" : "was"} ${earlier.permission === "by_right" ? "allowed" : "possible with approval"} before, but not now.`)
      : answer("Not allowed", "The city's rules for this zone don't allow it.");
    case "contradictory": return answer("It's not clear yet", "The zoning records contradict each other.", "ask the city planning office which rule applies.");
    case "no_rule": return answer("We can't tell", "No zoning rule on file covers this use here.", "ask the city planning office.");
  }
}

export function buildAnswer({ uses }: PropertySummary): ShortAnswer {
  const homes = uses.filter(({ use }) => isHome(use));
  const disputed = uses.filter((u) => !u.banned && openDisputes(u).length > 0);
  if (disputed.length === 1) return { tone: "warn", text: `${disputed[0]!.use === "multifamily_residential" ? "Apartments" : namesOfUses[disputed[0]!.use].name} unclear` };
  if (disputed.length > 1) return { tone: "warn", text: "Sources disagree" };
  if (homes.every((u) => labelOfUse(u).text === permissionLabel.prohibited.text)) return { tone: "bad", text: "No homes" };
  if (uses.some((u) => labelOfUse(u).text === "Check first")) return { tone: "warn", text: "Check first" };
  const allowed = uses.filter((u) => labelOfUse(u).text === permissionLabel.by_right.text).map((u) => u.use);
  if (allowed.length === 0) return uses.some((u) => u.permission === "conditional") ? { tone: "warn", text: "Only with approval" } : { tone: "plain", text: "We can't tell" };
  const words = [
    ...(homes.every(({ use }) => allowed.includes(use)) ? ["homes"] : allowed.filter(isHome).map((use) => namesOfUses[use].name.toLowerCase())),
    ...allowed.filter((use) => !isHome(use)).map((use) => namesOfUses[use].name.toLowerCase()),
  ];
  return { tone: "good", text: capital(words.length > 2 ? words.join(", ") : list(words)) };
}

export function buildAdvice(property: PropertySummary): string | null {
  if (property.covenants.length > 0) return "read the recorded ban below. It applies whatever the city's rules allow.";
  if (property.uses.some((u) => openDisputes(u).length > 0)) return "ask the city planning office which source is right. Two of them disagree.";
  const unsure = property.uses.find((u) => labelOfUse(u).text === "Check first");
  if (unsure) return verdictOnUse(unsure).advice;
  if (property.missing.includes("zoning")) return "ask the city for its zoning document. It's missing here, so we have only one source.";
  const needsPermit = property.uses.filter((u) => labelOfUse(u).text === permissionLabel.conditional.text).map((u) => namesOfUses[u.use].name.toLowerCase());
  return needsPermit.length > 0 ? `if you want ${list(needsPermit).replace(" and ", " or ")}, ask the city planning board for approval first.` : null;
}

// What is owed

const owedHere = ({ debts }: PropertySummary) => debts.filter((d) => d.active && d.on === "property");
export const totalOwed = (property: PropertySummary) => owedHere(property).reduce((sum, d) => sum + d.amountUsd, 0);

/** Statements on one subject that the app could not interpret. */
export const unreadAbout = (property: PropertySummary, ...topics: PropertySummary["unread"][number]["topic"][]) => property.unread.filter((u) => topics.includes(u.topic));
/** More may be owed than the records we could read add up to. */
const mayOweMore = (property: PropertySummary) => property.incomplete.debts || unreadAbout(property, "lien").length > 0;
const owedText = (property: PropertySummary) => `${mayOweMore(property) ? "At least " : ""}${formatMoney(totalOwed(property))}`;

export function debtAnswer(property: PropertySummary): ShortAnswer {
  const active = property.debts.filter((d) => d.active);
  if (totalOwed(property) > 0) return { tone: "bad", text: owedText(property) };
  if (active.some((d) => d.on === "former_owner")) return { tone: "warn", text: "A past owner's debt" };
  if (property.incomplete.debts || property.owners.length === 0) return { tone: "plain", text: "We can't tell" };
  if (active.some((d) => d.on === "possible") || unreadAbout(property, "lien").length > 0) return { tone: "warn", text: "Possibly" };
  return { tone: "good", text: active.length > 0 ? "Not on this one" : "No" };
}

export function debtDetail(property: PropertySummary): LongAnswer {
  const { tone } = debtAnswer(property);
  const here = owedHere(property);
  const elsewhere = property.debts.filter((d) => d.active && d.on !== "property");
  const askSeller = property.untrueStatements.length > 0 ? "ask the seller to explain in writing why their statement doesn't match the register." : null;
  if (here.length > 0) {
    const isTax = here.every((d) => d.lienType === "tax");
    const hasPossible = elsewhere.some((d) => d.on === "possible");
    return {
      tone, icon: "coin", title: `${owedText(property)} is owed`,
      text: `Whoever is owed the money may be able to claim the property if it isn't paid.${mayOweMore(property) ? " Some records could not be read or understood, so there may be more." : ""}`,
      advice: askSeller ?? `ask for proof that the ${isTax ? "tax" : "debt"} will be paid off at or before the sale${hasPossible ? ", and whether the other debt is the owner's" : ""}.`,
    };
  }
  if (tone === "plain") {
    return { tone, icon: "question", title: "We can't tell", advice: "ask a title company to search the official records.",
      text: property.owners.length === 0 ? "No owner is on record, so debts against the owner can't be checked." : "Some records could not be read, so a debt may be missing here." };
  }
  if (unreadAbout(property, "lien").length > 0) {
    return { tone, icon: "question", title: "There may be a debt", text: "A document says something about debts that we couldn't interpret. Read it below.", advice: "ask a title company to search the official records." };
  }
  if (elsewhere.length > 0) {
    const inGroup = elsewhere.every((d) => d.on === "group");
    return { tone, icon: inGroup ? "check" : "question", title: inGroup ? "No debt on this property" : "Nothing owed for certain",
      text: inGroup ? "But the owner's company group has a debt elsewhere." : "But the debts below may concern it.", advice: askSeller ?? "ask the seller about the debts below." };
  }
  return { tone, icon: "check", title: "Nothing is owed", text: "We found no open debt on this property in the register.", advice: askSeller };
}

export function debtLine(debt: DebtFinding): string {
  const where = debt.on === "possible" ? `Owed by "${debt.debtorName}". Only the name looks similar, so it may be another company.`
    : debt.on === "former_owner" ? "Recorded against a past owner. It may still affect the property."
    : debt.on === "group" ? `Owed by ${debt.debtorName}${debt.securedBy.length > 0 ? `, secured on ${list(debt.securedBy.map((s) => s.address))}` : ""}.` : "";
  const when = debt.active ? `Recorded ${formatLongDate(debt.recordedDate)}.` : `Recorded ${formatLongDate(debt.recordedDate)}, cleared ${debt.releasedDate ? formatLongDate(debt.releasedDate) : ""}.`;
  // "Ellery Glazing Ltd." already brings the period.
  return [`To ${debt.holder.replace(/\.$/, "")}.`, where, when].filter(Boolean).join(" ");
}

// Who owns it

export const shortCompanyName = (name: string) => name.replace(/,?\s+(LLC|L\.L\.C\.|LP|L\.P\.|Inc\.?|Co\.?|Corp\.?|Ltd\.?)$/i, "");

export function ownerAnswer({ owners, incomplete }: PropertySummary): ShortAnswer {
  if (owners.length === 0) return { tone: incomplete.owners ? "plain" : "warn", text: incomplete.owners ? "We can't tell" : "No owner on record" };
  return owners.length > 1 ? { tone: "warn", text: `${owners.length} owners on record` } : { tone: "plain", text: shortCompanyName(owners[0]!.name) };
}

/** Who is behind the owner. */
export function controlLine({ name, control }: OwnerFinding): string {
  const others = [...new Set(control.holdings.flatMap((h) => [h.parent, h.child]))].filter((other) => other !== name);
  switch (control.status) {
    case "controlled": return `${control.top!.name} controls it.`;
    case "circular": return `It and ${list(others)} own more than half of each other, so the records don't show who is really in charge.`;
    case "contradictory": return "The records name more than one company in control. They can't all be right.";
    case "independent": {
      const stakes = control.holdings.filter((h) => h.child === name);
      return stakes.length === 0 ? "No parent company is on record." : `${list(stakes.map((h) => `${h.parent} owns ${h.percent}%`))} of it, which isn't enough for control.`;
    }
  }
}

export function ownerAdvice({ owners }: PropertySummary): string | null {
  if (owners.length === 0) return "ask the seller to prove that they own the property.";
  if (owners.length > 1) return "have a lawyer check who owns it before you sign anything.";
  const [owner] = owners;
  if (owner!.companyStatus !== "active") return "ask who can act for the owner. The company register doesn't list it as active.";
  return owner!.control.status === "circular" || owner!.control.status === "contradictory" ? "ask the seller who has the authority to sign the sale." : null;
}

// What needs work

interface WorkKind { match: RegExp; street: string; tile: string; meaning: string; advice: string }
const workKinds: WorkKind[] = [
  { match: /\b(vapou?r|soil gas|venting)\b/i, street: "Gas in the ground", tile: "gas protection",
    meaning: "This work stops harmful gas in the ground from getting into the building.", advice: "get a quote for this work, and ask whether the city has ordered it." },
  { match: /\basbestos\b/i, street: "Asbestos", tile: "asbestos",
    meaning: "Asbestos is a material that harms the lungs when it is cut or broken.", advice: "get a quote from a licensed asbestos contractor." },
  { match: /\btanks?\b/i, street: "Buried tank", tile: "buried tank",
    meaning: "An old tank in the ground may have leaked into the soil.", advice: "get a quote for removing the tank and testing the soil." },
  { match: /\bcap\b/i, street: "Yearly check needed", tile: "a yearly check",
    meaning: "The cap is a cover that keeps people away from polluted soil, which is still there.", advice: "ask for the latest inspection of the cap." },
  { match: /\broof\b/i, street: "Roof repairs", tile: "roof repairs",
    meaning: "A worn roof lets in water, which damages the rest of the building.", advice: "get a quote from a roofing contractor." },
];
const otherWork: Omit<WorkKind, "match"> = { street: "Work needed", tile: "see the report", meaning: "", advice: "get a quote for this work." };
/** "No asbestos was detected" is about asbestos and says there is none. */
const saysNothingFound = /^no\b|\bnot? (detect|observ|identif|found)|\bbelow\b/i;
/** "Neither measure has been installed" speaks of the work ordered in the sentence before it. */
const refersBack = /\b(neither|this|these|those|both|such|the) (measures?|works?|repairs?|requirements?|recommendations?)\b/i;

export const openWork = ({ work }: PropertySummary) => work.filter((w) => w.status !== "completed");

type Kind = Omit<WorkKind, "match">;

/** What one order is about. Only its own words count, and the finding it clearly refers to. */
function kindOf(order: StatedFinding, property: PropertySummary): Kind {
  const about = (text: string) => workKinds.find((kind) => kind.match.test(text));
  const own = about(order.quote);
  if (own) return own;
  // "The tile must be removed" can follow a finding that says what is in the tile.
  const object = /(\w+) (?:must|should|shall|needs?|has to|have to|requires?)\b/i.exec(order.quote)?.[1];
  const finding = object && property.findings.find((f) => f.docId === order.docId && !saysNothingFound.test(f.quote) && new RegExp(`\\b${object}\\b`, "i").test(f.quote) && about(f.quote));
  return (finding && about(finding.quote)) || otherWork;
}

/** Every kind of open work, each once. */
function kindsOfWork(property: PropertySummary): Kind[] {
  const open = openWork(property);
  const orders = open.filter((w) => !refersBack.test(w.quote));
  return [...new Set((orders.length > 0 ? orders : open).map((w) => kindOf(w, property)))];
}

export function workAnswer(property: PropertySummary): ShortAnswer {
  if (openWork(property).length > 0) {
    const tiles = kindsOfWork(property).map((kind) => kind.tile);
    return { tone: "warn", text: `Yes, ${tiles.length > 2 ? "several things" : list(tiles)}` };
  }
  if (unreadAbout(property, "work").length > 0) return { tone: "warn", text: "Read the report" };
  if (property.missing.includes("inspection") || property.incomplete.work) return { tone: "plain", text: "We can't tell" };
  return { tone: "good", text: "None found" };
}

/** "before any residential occupancy of the building" in everyday words. */
function plainDeadline(quote: string): string | null {
  if (/\b(once a year|every year|annually|yearly)\b/i.test(quote)) return "a check every year";
  const deadline = /\bbefore [^.;]+/i.exec(quote)?.[0];
  return deadline ? deadline.replace(/any residential occupancy( of the building)?/i, "anyone lives there").replace(/demolition or renovation of/i, "demolishing or renovating")
    .replace(/excavation on/i, "digging on").replace(/the parcel/i, "the property") : null;
}

export function workDetail(property: PropertySummary): LongAnswer {
  const { tone } = workAnswer(property);
  const open = openWork(property);
  if (open.length > 0) {
    const kinds = kindsOfWork(property);
    const notDone = open.some((w) => w.status === "outstanding");
    if (kinds.length > 1) {
      return { tone, icon: "tool", title: workAnswer(property).text, advice: "get a quote for each of these before you agree on a price.",
        text: [...kinds.map((kind) => kind.meaning), notDone ? "Not all of it was done when the report was written." : "Nothing on file shows that it was done."].filter(Boolean).join(" ") };
    }
    const { meaning, advice } = kinds[0]!;
    const deadline = open.map((w) => plainDeadline(w.quote)).find((d) => d !== null);
    const latest = open.map((w) => w.issuedOn).toSorted().at(-1)!;
    const standing = notDone ? `It wasn't done when the report was written on ${formatLongDate(latest)}.`
      : `The report is from ${formatLongDate(latest)}. Nothing on file shows that this was done since.`;
    return { tone, icon: "tool", title: deadline ? `Yes, ${deadline}` : "Yes, the report asks for work", text: [meaning, standing].filter(Boolean).join(" "), advice };
  }
  if (tone === "warn") return { tone, icon: "tool", title: "Read the report yourself", text: "It says something about work that we couldn't interpret.", advice: "ask the inspector what it means." };
  if (tone === "plain") {
    return { tone, icon: "question", title: "We can't tell", advice: "order an inspection of the building and the ground.",
      text: property.missing.includes("inspection") ? "There is no inspection report for this property, so we won't guess." : "Some documents could not be read, so required work may be missing here." };
  }
  return { tone, icon: "check", title: "No required work found", text: "The inspection report on file asks for none.", advice: null };
}

// One line per property

const shortMoney = (amount: number) =>
  `$${amount >= 1e6 ? `${Number((amount / 1e6).toFixed(2))}M` : amount >= 1e3 ? `${Math.floor(amount / 1e3)}K` : amount}`;

function banText({ uses }: PropertySummary): string {
  const banned = uses.filter((u) => u.banned).map((u) => u.use);
  const others = banned.filter((use) => !isHome(use)).map((use) => namesOfUses[use].name.toLowerCase());
  const words = [...(banned.some(isHome) ? ["homes"] : []), ...others];
  return words.length > 0 ? `${capital(list(words))} ${words.length === 1 && others[0] === "light industry" ? "is" : "are"} banned` : "Use is restricted";
}

type Problem = PropertyRow["problems"][number];

/** What to look at when nothing above applies, but something still is not as it should be. */
function otherProblem(property: PropertySummary): Problem | null {
  const about = (topic: Topic, text: string): Problem => ({ kind: null, text, topic });
  const active = property.debts.filter((d) => d.active);
  if (active.some((d) => d.on === "former_owner")) return about("debts", "A past owner's debt");
  if (active.some((d) => d.on === "possible")) return about("debts", "A debt that may be the owner's");
  if (active.length > 0) return about("debts", "The owner has a debt elsewhere");
  if (property.uses.some((u) => u.permission === "contradictory" || u.permission === "no_rule")) return about("build", "Zoning unclear");
  if (property.unread[0]) return about(topicOfUnread[property.unread[0].topic], "Read the documents yourself");
  const { uses, debts, owners, work } = property.incomplete;
  return uses || debts || owners || work ? about(uses ? "build" : debts ? "debts" : owners ? "owner" : "work", "Some records unreadable") : null;
}
const topicOfUnread: Record<PropertySummary["unread"][number]["topic"], Topic> = { restriction: "build", zoning: "build", lien: "debts", work: "work" };

/** Everything a buyer should hear about this property, the most serious first. Empty when nothing serious was found. */
export function problemsOf(property: PropertySummary): Problem[] {
  const here = owedHere(property);
  const work = openWork(property).length > 0 ? kindsOfWork(property) : [];
  const disputed = property.uses.some((u) => openDisputes(u).length > 0);
  const found: [ProblemKind, Topic, string | null | false | undefined][] = [
    ["debt", "debts", here.length > 0 && `${shortMoney(totalOwed(property))} ${here.length === 1 ? debtName(here[0]!.lienType) : "owed"}`],
    ["split", disputed ? "build" : "debts", disputed ? "Sources disagree on zoning" : property.untrueStatements.length > 0 && "Owner's statement is wrong"],
    ["ban", "build", property.covenants.length > 0 && banText(property)],
    ["work", "work", work.length > 1 ? "Several repairs needed" : work[0]?.street],
    ["inspection", "work", property.missing.includes("inspection") && "No inspection report"],
    ["owner", "owner", property.owners.length === 0 ? "No owner on record" : property.owners.length > 1 ? `${property.owners.length} owners on record` : ownerAdvice(property) !== null && "Unclear who is in charge"],
  ];
  const problems = found.flatMap(([kind, topic, text]) => (text ? [{ kind, text, topic }] : []));
  const other = problems.length === 0 ? otherProblem(property) : null;
  return other ? [other] : problems;
}

// Sources

export const reportPlace = ({ documentTitle, issuedOn, page }: Pick<StatedFinding, "documentTitle" | "issuedOn" | "page">) =>
  `${documentTitle}, ${formatDate(issuedOn)}, page ${page}`;

import { debtName } from "../core/everyday-words.ts";
import type { ReactNode } from "react";
import type { Use } from "../core/registry.ts";
import { topics, type Passage, type PropertyDetail, type PropertySummary, type StatedFinding, type Topic } from "../server/contract.ts";
import { Icon, type IconName } from "./icons.tsx";
import { MapCard } from "./map-card.tsx";
import { OwnershipChart } from "./ownership-chart.tsx";
import { ProofButtons, type OpenFact } from "./proof-button.tsx";
import {
  buildAdvice, buildAnswer, controlLine, debtAnswer, debtDetail, debtLine, openWork, ownerAdvice, ownerAnswer, reportPlace, totalOwed, labelOfUse, namesOfUses, unreadAbout,
  workAnswer, workDetail, type LongAnswer, type ShortAnswer,
} from "./property-wording.ts";
import { Advice, Notice, ToneIcon, buttonStyle, cardStyle, toneStyle } from "./ui.tsx";
import { formatLongDate, formatMoney, passagePlace } from "./wording.ts";

const questions: Record<Topic, { question: string; icon: IconName; answer: (property: PropertySummary) => ShortAnswer }> = {
  build: { question: "What can I build?", icon: "apartments", answer: buildAnswer },
  debts: { question: "Is money owed on it?", icon: "coin", answer: debtAnswer },
  owner: { question: "Who owns it?", icon: "office", answer: ownerAnswer },
  work: { question: "Does it need work?", icon: "tool", answer: workAnswer },
};

interface Props {
  property: PropertySummary;
  detail: PropertyDetail;
  topic: Topic;
  onTopic: (topic: Topic) => void;
  onOpenFact: OpenFact;
  onOpenPassage: (passage: Passage) => void;
  onOpenUse: (use: Use) => void;
}

/** Four short answers about one property, the details of the chosen one, and where the property is. */
export function PropertyPanel(props: Props) {
  const { property, detail: { location }, topic, onTopic } = props;
  const Body = bodies[topic];
  return (
    <>
      <div role="group" aria-label="Choose a question" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {topics.map((name) => {
          const { question, icon, answer } = questions[name];
          const { tone, text } = answer(property);
          const selected = name === topic;
          return (
            <button
              key={name} type="button" aria-pressed={selected} onClick={() => onTopic(name)}
              className={`flex flex-col items-start gap-2 rounded-[18px] border-2 p-3 text-left leading-tight hover:border-brand sm:flex-row sm:items-center sm:gap-3 ${selected ? "border-brand bg-brand text-white" : "border-line bg-white"}`}
            >
              {selected ? <span className="grid size-[42px] shrink-0 place-items-center rounded-[13px] bg-white text-brand"><Icon name={icon} /></span> : <ToneIcon icon={icon} tone={tone} />}
              <span className="min-w-0"><span className={`mb-0.5 block text-sm ${selected ? "text-white" : "text-soft"}`}>{question}</span><strong className="block wrap-anywhere">{text}</strong></span>
            </button>
          );
        })}
      </div>
      <div className={`mt-3.5 grid items-stretch gap-3.5 ${location ? "lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]" : ""}`}>
        <section aria-label={questions[topic].question} className={cardStyle}><Body {...props} /></section>
        {location && <MapCard key={property.parcel.id} location={location} address={property.parcel.address} />}
      </div>
    </>
  );
}

const Head = ({ tone, icon, title, children }: Pick<LongAnswer, "tone" | "icon" | "title"> & { children?: ReactNode }) => (
  <div className="flex items-start gap-4"><ToneIcon icon={icon} tone={tone} /><div><h3 className="text-[22px] leading-tight font-extrabold tracking-tight">{title}</h3>{children}</div></div>
);

function Build({ property, onOpenUse, onOpenFact }: Props) {
  const advice = buildAdvice(property);
  return (
    <>
      <h3 className="text-lg font-bold">Choose a use to see why</h3>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {property.uses.map((finding) => {
          const { name, hint, icon } = namesOfUses[finding.use];
          const label = labelOfUse(finding);
          return (
            <button
              key={finding.use} type="button" onClick={() => onOpenUse(finding.use)}
              className={`flex flex-col items-center rounded-[18px] border-2 border-transparent px-2 py-4 text-center leading-tight font-bold hover:border-current last:col-span-2 sm:last:col-span-1 ${toneStyle[label.tone]}`}
            >
              <Icon name={icon} className="mb-2 size-[34px]" />{name}
              {hint && <span className="block text-[13px] font-medium">{hint}</span>}
              <span className="mt-auto flex items-center gap-1 pt-1.5 text-[13px] font-semibold whitespace-nowrap sm:text-sm"><Icon name={label.icon} className="size-4" />{label.text}</span>
            </button>
          );
        })}
      </div>
      {advice && <Advice text={advice} />}
      {property.covenants.length > 0 && (
        <div className="mt-4"><h4 className="font-bold">A restriction recorded on this property</h4><Quotes statements={property.covenants} /></div>
      )}
      <Unread property={property} topics={["restriction", "zoning"]} />
      {property.missing.includes("zoning") && <p className="mt-4 text-soft">No zoning disclosure is on file, so this comes from the city&apos;s register alone.</p>}
      <ProofButtons facts={[...property.uses.flatMap((u) => u.facts).filter((f) => /^(zoning|claim):/.test(f.id)), ...unreadAbout(property, "restriction", "zoning").map((u) => u.fact)]} graph={property.graph} onOpen={onOpenFact} />
    </>
  );
}

function Debts({ property, detail: { debts }, onOpenFact }: Props) {
  const detail = debtDetail(property);
  const owed = totalOwed(property);
  return (
    <>
      <Head {...detail}><p className="text-soft">{detail.text}</p></Head>
      {property.debts.length > 0 && (
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {property.debts.map((debt) => (
            <li key={debt.lienId} className="flex items-start gap-3 py-3">
              <Icon name={debt.active ? "coin" : "check"} className={`mt-0.5 size-6 ${debt.active ? (debt.on === "property" ? "text-bad" : "text-warn") : "text-good"}`} />
              <div><strong>{formatMoney(debt.amountUsd)} {debtName(debt.lienType)}{!debt.active && ", cleared"}</strong><p className="text-[15px] text-soft">{debtLine(debt)}</p></div>
            </li>
          ))}
        </ul>
      )}
      {property.untrueStatements.map((statement) => (
        <div key={statement.fact.id} className="mt-4">
          <Notice tone="warning" title="The owner's statement doesn't match the register"><q>{statement.quote}</q><p className="mt-1 text-[15px]">{reportPlace(statement)}</p></Notice>
        </div>
      ))}
      <Unread property={property} topics={["lien"]} />
      {detail.advice && <Advice text={detail.advice} />}
      <ProofButtons facts={[...property.debts.map((d) => d.fact), ...[...property.untrueStatements, ...unreadAbout(property, "lien")].map((s) => s.fact)]} graph={property.graph} onOpen={onOpenFact} />
      {owed > 0 && debts && debts.count > 1 && (
        <div className="mt-6">
          <h3 className="text-lg font-bold">Compared with the {debts.count.toLocaleString("en-US")} properties that have a debt</h3>
          <ul className="mt-2 space-y-3">
            {[
              { name: "This property", amount: owed, isCurrent: true }, { name: "Half of them owe less than", amount: debts.typical, isCurrent: false },
              ...(debts.most.id === property.parcel.id ? [] : [{ name: `The most, ${debts.most.address}`, amount: debts.most.amount, isCurrent: false }]),
            ].map(({ name, amount, isCurrent }) => (
              <li key={name} className={isCurrent ? "font-bold" : "text-soft"}>
                <span className="flex justify-between gap-3"><span>{name}</span><span>{formatMoney(amount)}</span></span>
                <span aria-hidden="true" className={`mt-1 block h-5 rounded-r-lg ${isCurrent ? "bg-bad-strong" : "bg-kerb"}`} style={{ width: `${Math.max((amount / debts.most.amount) * 100, 1)}%` }} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Owner({ property, detail: { group }, onOpenFact }: Props) {
  const advice = ownerAdvice(property);
  return (
    <>
      {property.owners.length === 0 && <Head {...ownerAnswer(property)} icon="question" title={ownerAnswer(property).text}><p className="text-soft">The ownership register names no owner for today.</p></Head>}
      <div className="space-y-4">
        {property.owners.map((owner) => (
          <Head key={owner.companyId} tone="plain" icon="office" title={owner.name}>
            <p className="text-soft">
              Owner since {formatLongDate(owner.since)}. {controlLine(owner)}
              {owner.nameAsRecorded !== owner.name && ` The deed spells the name "${owner.nameAsRecorded}", but the company number shows it is the same company.`}
              {owner.companyStatus !== "active" && ` The company register lists it as ${owner.companyStatus}.`}
            </p>
          </Head>
        ))}
      </div>
      {advice && <Advice text={advice} />}
      {group && <div className="mt-6"><h3 className="text-lg font-bold">One company is behind {group.properties.length} of the properties on record</h3><OwnershipChart currentId={property.parcel.id} group={group} /></div>}
      <ProofButtons facts={property.owners.flatMap((o) => o.facts)} graph={property.graph} onOpen={onOpenFact} />
    </>
  );
}

const Quotes = ({ statements }: { statements: StatedFinding[] }) => (
  <ul className="mt-2 space-y-2">
    {statements.map((statement) => (
      <li key={statement.fact.id} className="rounded-2xl bg-paper px-4 py-3"><q>{statement.quote}</q><span className="mt-0.5 block text-sm text-soft">{reportPlace(statement)}</span></li>
    ))}
  </ul>
);

function Unread({ property, topics: about }: { property: PropertySummary; topics: PropertySummary["unread"][number]["topic"][] }) {
  const statements = unreadAbout(property, ...about);
  return statements.length > 0 && <div className="mt-4"><h4 className="font-bold">Read this yourself. We couldn&apos;t interpret it</h4><Quotes statements={statements} /></div>;
}

function Work({ property, onOpenFact, onOpenPassage }: Props) {
  const detail = workDetail(property);
  const open = openWork(property);
  const done = property.work.filter((w) => w.status === "completed");
  return (
    <>
      <Head {...detail}><p className="text-soft">{detail.text}</p></Head>
      {open.length > 0 && <div className="mt-4"><h4 className="font-bold">What the report asks for</h4><Quotes statements={open} /></div>}
      <Unread property={property} topics={["work"]} />
      {detail.advice && <Advice text={detail.advice} />}
      <ProofButtons facts={[...open, ...unreadAbout(property, "work")].map((w) => w.fact)} graph={property.graph} onOpen={onOpenFact} />
      {property.conditionNotes.length > 0 && (
        <div className="mt-5">
          <h4 className="font-bold">The building&apos;s condition, in the inspector&apos;s words</h4>
          <ul className="mt-2 space-y-2">
            {property.conditionNotes.map((note) => (
              <li key={note.id} className="rounded-2xl bg-paper px-4 py-3">
                <q>{note.text.replace(note.heading, "").replace(/\s+/g, " ").trim()}</q>
                <button type="button" className={`mt-2 ${buttonStyle}`} onClick={() => onOpenPassage(note)}><Icon name="document" className="size-5" />{passagePlace(note)}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {property.findings.length + done.length > 0 && (
        <details className="mt-5">
          <summary className="py-2 font-bold text-brand-text">Everything else the inspector found ({property.findings.length + done.length})</summary>
          <Quotes statements={[...done, ...property.findings]} />
          <ProofButtons facts={[...done, ...property.findings].map((f) => f.fact)} graph={property.graph} onOpen={onOpenFact} />
        </details>
      )}
    </>
  );
}

const bodies: Record<Topic, (props: Props) => ReactNode> = { build: Build, debts: Debts, owner: Owner, work: Work };

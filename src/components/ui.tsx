import type { ReactNode } from "react";
import { Icon, type IconName } from "./icons.tsx";
import type { Tone } from "./property-wording.ts";

export const primaryStyle = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-brand px-6 font-bold text-white hover:bg-brand-dark";
/** Every button that is not the main one on its card. */
export const buttonStyle =
  "inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-line bg-white px-4 py-1.5 text-left text-[15px] leading-tight font-semibold text-brand-text hover:border-brand";
export const linkStyle = "font-semibold text-brand-text underline underline-offset-2 hover:text-ink";
export const pageWidth = "mx-auto w-full max-w-[1160px] px-5";
export const cardStyle = "rounded-3xl bg-white p-5 shadow-[0_1px_0_#e7e6f1,0_8px_28px_#1b1a3a0d] sm:p-6";

export const toneStyle: Record<Tone, string> = {
  good: "bg-good-soft text-good", bad: "bg-bad-soft text-bad", warn: "bg-warn-soft text-warn", plain: "bg-plain-soft text-ink",
};
/** White marks on these need them dark enough to tell apart. */
export const strongToneStyle: Record<Tone, string> = { good: "bg-good-strong", bad: "bg-bad-strong", warn: "bg-warn-strong", plain: "bg-plain-strong" };

export const ToneIcon = ({ icon, tone }: { icon: IconName; tone: Tone | "brand" }) => (
  <span className={`grid size-[42px] shrink-0 place-items-center rounded-[13px] ${tone === "brand" ? "bg-brand-soft text-brand" : toneStyle[tone]}`}>
    <Icon name={icon} />
  </span>
);

export const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className={`${cardStyle} mt-5`}>
    <h2 className="mb-3 text-2xl leading-tight font-extrabold tracking-tight">{title}</h2>
    {children}
  </section>
);

const noticeStyles = { info: "bg-plain-soft", warning: "bg-warn-soft", error: "bg-bad-soft" };

export function Notice({ tone, title, children }: { tone: keyof typeof noticeStyles; title?: string; children: ReactNode }) {
  return (
    <div role={tone === "error" ? "alert" : undefined} className={`rounded-2xl p-4 text-base wrap-anywhere ${noticeStyles[tone]}`}>
      {title && <h3 className="mb-1 font-bold">{title}</h3>}
      {children}
    </div>
  );
}

export function TextList({ items }: { items: string[] }) {
  return <ul className="list-disc space-y-1 pl-5">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
}

/** Names and values in two columns. */
export function Fields({ fields, children }: { fields: [string, string][]; children?: ReactNode }) {
  return (
    <dl className="mt-2 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-1.5">
      {fields.map(([name, value]) => (
        <div key={`${name} ${value}`} className="contents">
          <dt className="text-soft">{name}</dt><dd className="font-semibold wrap-anywhere">{value}</dd>
        </div>
      ))}
      {children}
    </dl>
  );
}

export function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Notice tone="error">
      <p>{message}</p>
      <button type="button" className={`mt-3 ${buttonStyle}`} onClick={onRetry}>Try again</button>
    </Notice>
  );
}

/** The app's own general advice. It never comes from the records or a model. */
export const Advice = ({ text }: { text: string }) => (
  <p className="mt-5 flex items-start gap-3 rounded-2xl bg-brand-soft px-4 py-3.5">
    <Icon name="next" className="mt-0.5 size-6 text-brand" /><span><strong>What to do:</strong> {text}</span>
  </p>
);

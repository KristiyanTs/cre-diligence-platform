import { useSyncExternalStore } from "react";
import { topics, type Topic } from "../server/contract.ts";

/** The property on screen. Kept in the address, so the Back button and links work. Answers are not: reopening a link must not run a paid question. */
export interface Place {
  parcelId: string;
  topic: Topic;
  /** Which answer is shown. Each one has its own entry in the browser's history. */
  answer: string | null;
}

/** pushState tells nobody. A made-up "popstate" event would tell Next.js too, which can reload the page and lose the answer. */
const moved = "place-changed";
const events = ["hashchange", "popstate", moved];
const subscribe = (onChange: () => void) => {
  for (const event of events) window.addEventListener(event, onChange);
  return () => { for (const event of events) window.removeEventListener(event, onChange); };
};

/** Reads "#PE-1002/debts". Null is the list of all properties. Whether the property exists is for the server to say. */
export function readPlace(hash: string): Place | null {
  const [encoded, part] = hash.slice(1).split("/");
  let parcelId;
  try {
    parcelId = decodeURIComponent(encoded ?? "");
  } catch {
    return null;
  }
  return parcelId ? { parcelId, topic: topics.find((t) => t === part) ?? topics[0], answer: /^answer-(\w+)$/.exec(part ?? "")?.[1] ?? null } : null;
}

export const placeLink = (place: Place | null) =>
  (place ? `#${encodeURIComponent(place.parcelId)}/${place.answer ? `answer-${place.answer}` : place.topic}` : "#");

export function usePlace(): [Place | null, (place: Place | null) => void] {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => "");
  const go = (place: Place | null) => {
    const next = placeLink(place);
    if (next === (window.location.hash || "#")) return;
    window.history.pushState(null, "", place ? next : window.location.pathname);
    window.dispatchEvent(new Event(moved));
  };
  return [readPlace(hash), go];
}

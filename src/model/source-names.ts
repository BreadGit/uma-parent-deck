// How the page names where a skill comes from. The prioritized skills dialog, its skill tooltips and Target coverage
// all name a source with these, so one source reads the same in each.

/** The event a source is on: its label, its option's description, empty when the option makes no difference to the skill, and the option's place. */
export interface EventPlace { label: string; option: string; optionIndex: number }
/** The option a source is on, such as `option 2`, or null when the option makes no difference to the skill. */
export const optionName = (e: EventPlace) => e.option ? `option ${e.optionIndex + 1}` : null;
/** An event's label without its card's title, such as `Sweep Tosho's chain event 1 "…"`. */
export const eventName = (label: string) => label.replace(/^\[[^\]]*\] /, '');
/** An event under a heading that names `owner`: its label without the owner, such as `Chain event 1 "…"` under Sweep Tosho's card. */
export function eventUnder(label: string, owner: string) {
  const rest = [`${owner}'s `, `${owner}' `].find((head) => label.startsWith(head));
  const event = rest ? label.slice(rest.length) : label;
  return event.charAt(0).toUpperCase() + event.slice(1);
}
/** Where a source is where nothing around it names the event's owner, such as `Sweep Tosho's chain event 1 "…", option 2`; `event` names the event otherwise. */
export const placeText = (e: EventPlace, event = eventName(e.label)) => [event, optionName(e)].filter(Boolean).join(', ');
/** Where a source is under a heading that names `owner`, such as `Chain event 1 "…", option 2`. */
export const placeUnder = (e: EventPlace, owner: string) => placeText(e, eventUnder(e.label, owner));
/** Who offers a source: its card, else the scenario or the trainee. */
export const sourceOwner = (s: { cardName?: string; kind: string }, scenario: string, trainee: string | undefined) => s.cardName ?? (s.kind === 'scenario' ? scenario : trainee ?? '');
/** A source under a heading that names `owner`: its event and option, or its description for a source without an event, and what they leave out. */
export function sourcePlace(s: { event?: EventPlace; note?: string; detail: string }, owner: string): { place: string; note: string | null } {
  return s.event ? { place: placeUnder(s.event, owner), note: s.note ?? null } : { place: s.detail, note: null };
}
/** A source under a heading as one line of text, such as `Member outing 2 (one of 2 outcomes)`. */
export const sourcePlaceText = (s: Parameters<typeof sourcePlace>[0], owner: string) => { const { place, note } = sourcePlace(s, owner); return note ? `${place} (${note})` : place; };

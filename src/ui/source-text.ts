// Where a skill comes from and how likely it is, as the page writes them. The prioritized skills dialog, its skill
// tooltips and Target coverage all name a source with these, so one source reads the same in each. No DOM.
import { probability } from './chance-text.ts';

/** The event a source is on: its label, its option's description, empty for an event without a choice, and the option's place. */
export interface EventPlace { label: string; option: string; optionIndex: number }
/** A source's chance as the page writes it. */
export const sourceChance = probability;
/** The option a source is on, such as `option 2`, or null for an event without a choice of options. */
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
/** Who offers a source's event: its card, else the scenario or the trainee. */
export const eventOwner = (s: { cardName?: string; kind: string }, scenario: string, trainee: string | undefined) => s.cardName ?? (s.kind === 'scenario' ? scenario : trainee ?? '');

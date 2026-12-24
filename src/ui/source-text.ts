// Where a skill comes from and how likely it is, as the page writes them. No DOM.
import { probability } from '../model/chance-text.ts';

export { eventName, eventUnder, optionName, placeText, placeUnder, sourceOwner, sourcePlace, type EventPlace } from '../model/source-names.ts';
/** A source's chance as the page writes it. */
export const sourceChance = probability;

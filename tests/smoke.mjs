// Checks editor flows with search held pending, then completes a real search and checks six widths in both themes.
import assert from 'node:assert/strict';
import { applyAction, assertFieldsMatchState, BASE_URL as url, launchBrowser, openApp, settled, waitForPlan } from './browser-fields.mjs';
import { holdSearch, releaseSearch } from './browser-search.mjs';
import { scenarioLinkCardIds, STATE_KEY } from '../src/state.ts';
import { loadData } from '../src/data.ts';
import { STATS } from '../src/types.ts';
import { GRANDMASTERS, OUR_GRAND_CONCERT } from '../src/model/rules.ts';
import { checkMissions } from './missions-browser.mjs';
import { otherScenarioWording, SCENARIO_ONLY_WORDING } from './helpers.ts';
const data = loadData();
const [defaultPin] = scenarioLinkCardIds(data, GRANDMASTERS), [concertPin] = scenarioLinkCardIds(data, OUR_GRAND_CONCERT);
const defaultPinName = data.cardById.get(defaultPin).charName;
const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
const page = await context.newPage();
await holdSearch(page);
const errors = [];
// Edits save and render synchronously, so each wait below names the state the next assertion reads rather than a delay.
const savedState = (predicate) => page.waitForFunction(({ key, body }) => new Function('st', `return ${body}`)(JSON.parse(localStorage.getItem(key))), { key: STATE_KEY, body: predicate });
const fieldValue = (selector, value) => page.waitForFunction(({ selector, value }) => document.querySelector(selector)?.value === value, { selector, value });
// Card, character, event and skill names are data, shown whichever scenario is selected, even when they name a scenario's card.
const eventNames = (owner) => [owner.chainEvents, owner.randomEvents, owner.recreationEvents, owner.specialEvents, owner.events].flatMap((events) => (events ?? []).map((e) => e.name));
const scenarioNamedData = [...data.cards.flatMap((c) => [c.name, c.charName, c.title, ...eventNames(c)]), ...data.skills.flatMap((s) => [s.name, s.altName]), ...data.characters.flatMap((c) => [c.name, ...eventNames(c)])]
  .filter((name) => name && Object.values(SCENARIO_ONLY_WORDING).some((wording) => name.match(wording)));
/** Opens every collapsed section, so content rendered only when open is read too, then reads all the page can show for `scenarioId`. */
async function assertShowsOnlyScenario(scenarioId, where) {
  for (let pass = 0; pass < 3 && await page.evaluate(() => {
    const closed = [...document.querySelectorAll('#app details:not([open])')];
    window.__openedForScan = [...(window.__openedForScan ?? []), ...closed];
    for (const details of closed) details.open = true;
    return closed.length;
  }); pass++) await settled(page);
  const shown = await page.evaluate(() => {
    const picker = document.querySelector('select[data-setting="scenarioId"]'), tooltip = document.getElementById('tooltip');
    const outside = (node) => !picker.contains(node) && !tooltip.contains(node) && !node.parentElement?.closest('script, style');
    const parts = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (outside(node)) parts.push(node.data);
    for (const el of document.querySelectorAll('[data-tip], [aria-label], [title], [placeholder], [alt]')) {
      if (outside(el)) for (const name of ['data-tip', 'aria-label', 'title', 'placeholder', 'alt']) parts.push(el.getAttribute(name) ?? '');
    }
    const rich = [...document.querySelectorAll('#app [data-rich]')];
    for (const el of rich) {
      el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      parts.push(tooltip.textContent);
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    }
    return { text: parts.join('\n'), richTips: rich.length };
  });
  await page.evaluate(() => { for (const details of window.__openedForScan) details.open = false; window.__openedForScan = []; });
  await settled(page);
  assert.ok(shown.text.includes('Estimated SP') && shown.text.includes('Explore how each number above was reached') && shown.richTips > 0, `the scan reads the result panels and skill tooltips ${where}`);
  assert.deepEqual(otherScenarioWording(shown.text, scenarioId, scenarioNamedData), [], `the page shows another scenario's wording ${where}`);
}
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await openApp(page, url);
await page.waitForSelector('h1');
await page.evaluate(() => localStorage.clear());
await page.reload();
// Before a trainee is picked every result panel is dimmed, including the ones nested in the split, except the ranking
// (where the inventory lives) and the warnings, which say what is missing.
await page.waitForSelector('[data-waiting]');
const dimmed = await page.$$eval('.results section.panel', (panels) => panels.map((p) => [p.querySelector('h2').textContent, getComputedStyle(p).opacity]));
for (const [title, opacity] of dimmed) {
  const live = title.startsWith('Card ranking') || title.startsWith('Warnings');
  assert.equal(opacity, live ? '1' : '0.35', `${title} should be ${live ? 'live' : 'dimmed'} before a trainee is picked`);
}
assert.ok(dimmed.some(([title]) => title.startsWith('Prioritized skills')) && dimmed.some(([title]) => title.startsWith('Warnings')), 'the nested panels and the warnings are rendered while waiting');
assert.deepEqual(await page.$$eval('[data-inventory-override]', fields => fields.map(field => [field.dataset.inventoryOverride, field.value])), [['R', '4'], ['SR', ''], ['SSR', '']]);
assert.equal(await page.inputValue('select[data-setting="scenarioId"]'), String(GRANDMASTERS), 'a fresh browser plans Grandmasters');
assert.deepEqual(await page.$$eval('.pin-list [data-action="unpin-card"]', (els) => els.map((el) => Number(el.dataset.id))), [defaultPin], `${defaultPinName} starts pinned`);
// The editor flows below use a full owned inventory, independent of the fresh-browser rarity assumptions.
await page.setInputFiles('#import-file', { name: 'inventory.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(Object.fromEntries(data.cards.map(card => [card.id, 4])))) });
await assertFieldsMatchState(page, 'after importing the smoke inventory');
// The pinned input column ends inside the viewport on a fresh page, so its own scrolling reaches the last panel.
const column = await page.$eval('.inputs', (el) => ({ top: Math.round(el.getBoundingClientRect().top), bottom: Math.round(el.getBoundingClientRect().bottom), headerBottom: Math.round(document.querySelector('header').getBoundingClientRect().bottom) }));
assert.ok(column.top >= column.headerBottom && column.bottom <= 1100, `input column ${JSON.stringify(column)} should sit under the header and end inside the 1100px viewport`);

// A range input must stay mounted while it is dragged. Replacing it on each input event
// breaks pointer capture and prevents the thumb from reaching the pointer.
const threshold = page.locator('input[data-setting="winThreshold"]');
await threshold.scrollIntoViewIfNeeded();
const thresholdBox = await threshold.boundingBox();
await page.evaluate(() => {
  const app = document.querySelector('#app');
  globalThis.__rangeSlider = document.querySelector('input[data-setting="winThreshold"]');
  globalThis.__rangeMutations = 0;
  globalThis.__rangeObserver = new MutationObserver((records) => {
    globalThis.__rangeMutations += records.reduce((count, record) => count + record.addedNodes.length + record.removedNodes.length, 0);
  });
  globalThis.__rangeObserver.observe(app, { childList: true });
});
await page.mouse.move(thresholdBox.x + thresholdBox.width * 0.8, thresholdBox.y + thresholdBox.height / 2);
await page.mouse.down();
await page.mouse.move(thresholdBox.x + thresholdBox.width * 0.2, thresholdBox.y + thresholdBox.height / 2, { steps: 12 });
const duringDrag = await page.evaluate(() => ({
  connected: globalThis.__rangeSlider.isConnected,
  mutations: globalThis.__rangeMutations,
  value: Number(document.querySelector('input[data-setting="winThreshold"]').value),
}));
await page.mouse.up();
assert.equal(duringDrag.connected, true, 'range input was replaced during drag');
assert.equal(duringDrag.mutations, 0, 'app rerendered during drag');
assert.ok(duringDrag.value <= 0.3, `drag toward 20% stopped at ${duringDrag.value * 100}%`);
await page.waitForFunction(() => document.querySelector('output[data-setting-output="winThreshold"]').value === `${Math.round(Number(document.querySelector('input[data-setting="winThreshold"]').value) * 100)}%`);
await page.evaluate(() => globalThis.__rangeObserver.disconnect());
await page.$eval('input[data-setting="winThreshold"]', (el) => {
  el.value = '0.8';
  el.dispatchEvent(new Event('change', { bubbles: true }));
});
assert.deepEqual(await page.$$eval('select[data-setting="focus"] option', (options) => options.map((option) => option.textContent)), ['Balanced', 'Stamina', 'Sprint']);

await page.fill('#trainee-search', 'special dreamer');
await page.waitForSelector('li[data-action="pick-trainee"]');
await page.click('li[data-action="pick-trainee"]');
// the legacy screen mirrors the game: aptitude overrides and per-parent start gains live there, not in the Trainee panel
const legacyPlacement = await page.evaluate(() => {
  const panelOf = (title) => [...document.querySelectorAll('section.panel')].find((panel) => panel.querySelector('h2')?.textContent.startsWith(title));
  return { traineeApts: panelOf('Trainee').querySelectorAll('select[data-apt]').length, legacyApts: panelOf('Legacy').querySelectorAll('select[data-apt]').length, gains: panelOf('Legacy').querySelectorAll('select[data-gain]').length, styleSelects: [...panelOf('Legacy').querySelectorAll('select[data-apt]')].filter((s) => ['front', 'pace', 'late', 'end'].includes(s.dataset.apt)).length };
});
assert.deepEqual(legacyPlacement, { traineeApts: 0, legacyApts: 10, gains: 10, styleSelects: 4 });
assert.deepEqual(await page.$$eval('select[data-gain]', (els) => els.map((s) => s.value)), Array(10).fill('0'), 'a fresh run starts with no entered gains');
await assertFieldsMatchState(page, 'after choosing the first trainee');
const baseTurf = await page.inputValue('select[data-apt="turf"]');
await page.selectOption('select[data-apt="end"]', 'A');
await assertFieldsMatchState(page, 'after increasing End Closer');
const pickTrainee = async (q) => {
  await page.click('button[data-action="clear-trainee"]');
  await page.fill('#trainee-search', q);
  await page.waitForSelector('li[data-action="pick-trainee"]');
  await page.click('li[data-action="pick-trainee"]');
};
await pickTrainee('special week hopp');
assert.equal(await page.inputValue('select[data-apt="turf"]'), baseTurf, 'selecting a trainee did not restore her default aptitude');
// the star count belongs to the trainee: 1★ set on a 1★ uma is clamped up to a 3★ uma's rarity when she is picked
await pickTrainee('haru urara');
await page.selectOption('select[data-select="trainee-stars"]', '1');
await savedState('st.run.traineeStars === 1');
await assertFieldsMatchState(page, 'after setting 1★ on Haru Urara');
await pickTrainee('special dreamer');
await savedState('st.run.traineeCardId === 100101');
const starsAfterSwitch = await page.evaluate((key) => ({ shown: document.querySelector('select[data-select="trainee-stars"]').value, saved: JSON.parse(localStorage.getItem(key)).run.traineeStars }), STATE_KEY);
assert.deepEqual(starsAfterSwitch, { shown: '3', saved: 3 }, 'a 3★ trainee cannot keep a 1★ count');
await assertFieldsMatchState(page, 'after switching trainee');
const searchWidths = await page.$$eval('input[type=search]', (els) => els.map((el) => ({ id: el.id, input: el.getBoundingClientRect().width, panel: el.closest('section.panel').getBoundingClientRect().width })));
for (const w of searchWidths) assert.ok(w.input > w.panel * 0.8, `${w.id} is ${w.input}px wide in a ${w.panel}px panel`);
await page.click('details[data-details="advanced"] > summary');
const advancedOverflow = await page.$eval('details[data-details="advanced"]', (details) => {
  const panelRight = details.closest('section.panel').getBoundingClientRect().right;
  return Math.max(0, ...[...details.querySelectorAll('label, input, select')].map((el) => el.getBoundingClientRect().right - panelRight));
});
assert.ok(advancedOverflow <= 0.5, `advanced settings overflow their panel by ${advancedOverflow}px`);
await page.selectOption('[data-inventory-override="R"]', '');
await assertFieldsMatchState(page, 'after enabling individual edits for the full smoke inventory');
for (const q of ['Corner Recovery', 'Groundwork', 'Pace Strategy']) {
  await page.fill('#target-search-preferred', q);
  await page.waitForSelector('li[data-action="add-target"]');
  await page.click('li[data-action="add-target"]');
}
await savedState('st.run.targets.length === 3');
await page.fill('#card-search', 'kitasan');
await page.waitForSelector('li[data-action="pin-card"]');
await page.click('li[data-action="pin-card"]');
await savedState('st.run.pinnedIds.includes(30028)');
const rankingPin = page.locator('.ranking-table button[data-action="toggle-card-pin"][data-id="30028"]');
const deckPin = page.locator('.deck .slot button[data-action="toggle-card-pin"][data-id="30028"]');
assert.equal(await rankingPin.getAttribute('aria-pressed'), 'true');
assert.equal(await deckPin.getAttribute('aria-pressed'), 'true', 'the deck slot carries the same pin button');
assert.ok((await page.$$eval('.deck .slot .name', (n) => n.map((x) => x.textContent))).some((n) => n.includes('Kitasan Black')), 'pinned card should be in the deck');
// Pins take the leftmost slots in pin order and the top ranking rows, then the rest of the deck, whatever the sort.
const runState = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).run, STATE_KEY);
const deckIds = () => page.$$eval('.deck .slot button[data-action="toggle-card-pin"]', (els) => els.map((el) => Number(el.dataset.id)));
const rankingIds = () => page.$$eval('[data-ranking-row]', (rows) => rows.map((r) => Number(r.dataset.rankingRow)));
const assertOrdering = async (where, direction = 'descending') => {
  const st = await runState(), deck = await deckIds();
  const pins = st.pinnedIds.filter((id) => deck.includes(id));
  assert.deepEqual(deck.slice(0, pins.length), pins, `pinned cards take the first slots in pin order ${where}: ${deck}`);
  const borrowed = await page.$$eval('.deck .slot', (slots) => slots.map((s) => !!s.querySelector('.tag.borrow')));
  assert.deepEqual(borrowed.map(Number).join(''), '000001', `the friend's card is the last slot ${where}`);
  const rows = await rankingIds();
  const top = [...st.pinnedIds, ...deck.filter((id) => !st.pinnedIds.includes(id))].filter((id) => rows.includes(id));
  assert.deepEqual(rows.slice(0, top.length), top, `pins then the deck lead the ranking ${where}`);
  const divider = page.locator('[data-ranking-divider]');
  const split = top.length > 0 && rows.length > top.length;
  assert.equal(await divider.count(), Number(split), `mark the start of sorted cards ${where}`);
  if (split) {
    assert.equal(await divider.evaluate((tr) => tr.sectionRowIndex), top.length, `divider follows the visible pins and deck ${where}`);
    const active = page.locator('.ranking-table th:not([aria-sort="none"]) [data-sort]');
    assert.equal(await active.count(), 1);
    assert.equal(await active.evaluate((button) => button.closest('th').ariaSort), direction);
    assert.equal(await divider.locator('svg').evaluate((svg) => getComputedStyle(svg).transform !== 'none'), direction === 'ascending');
    const label = await active.innerText();
    assert.ok(label.endsWith(direction === 'ascending' ? '▴' : '▾'));
    assert.equal((await divider.textContent()).trim(), `Sorted by ${label.slice(0, -1).trim()}`);
  }
  assert.ok(deck.every((id) => !st.ignoredIds.includes(id)), `no ignored card is in the deck ${where}`);
};
await assertOrdering('after pinning by search');
assert.deepEqual((await deckIds()).slice(0, 2), [defaultPin, 30028], `${defaultPinName} was pinned first, Kitasan second`);
for (const key of ['stats', 'sp', ...STATS, 'score']) {
  const header = page.locator(`[data-sort="${key}"]`);
  const column = await header.evaluate((button) => button.closest('th').cellIndex);
  let descending;
  for (const direction of ['descending', 'ascending']) {
    await header.click();
    const ui = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).ui, STATE_KEY);
    assert.equal(ui.sortKey, key);
    assert.equal(ui.sortDirection, direction);
    await assertOrdering(`sorted by ${key} ${direction}`, direction);
    const values = await page.$$eval('[data-ranking-divider] ~ [data-ranking-row]', (rows, { key, column }) =>
      rows.map((row) => Number((key === 'score' ? row.querySelector('[data-card-stat-total]') : row.cells[column]).textContent)), { key, column });
    assert.ok(values.length > 1);
    if (direction === 'descending') {
      descending = values;
      if (key !== 'score') assert.deepEqual(values, values.toSorted((a, b) => b - a), `${key} starts highest first`);
    } else {
      assert.deepEqual(values, descending.toReversed(), `${key} reverses below the divider, including Total tie-breaks`);
    }
    await assertFieldsMatchState(page, `after sorting by ${key} ${direction}`);
  }
}
await page.click('[data-sort="score"]');
await assertOrdering('after restoring descending target chances');
await assertFieldsMatchState(page, 'after restoring descending target chances');
// The deck slot's button unpins too.
await deckPin.click();
await savedState('!st.run.pinnedIds.includes(30028)');
assert.equal(await rankingPin.getAttribute('aria-pressed'), 'false');
await assertFieldsMatchState(page, 'after unpinning from the deck slot');
// Pin directly from the ranking, then unpin with the keyboard.
assert.equal(await page.locator('.ranking-table button[data-action="toggle-card-pin"]').count(), await page.locator('[data-ranking-row]').count(), 'every ranked card has a pin button');
assert.equal(await page.locator('.ranking-table button[data-action="toggle-card-ignore"]').count(), await page.locator('[data-ranking-row]').count(), 'every ranked card has an ignore button');
await rankingPin.click();
assert.equal(await page.locator('#tooltip.show').count(), 0, 'clicking a button with a tip closes the tip');
await assertFieldsMatchState(page, 'with immediate deck estimates');
assert.equal(await rankingPin.getAttribute('aria-pressed'), 'true');
assert.equal(await page.locator('.pin-list [data-action="unpin-card"][data-id="30028"]').count(), 1);
assert.ok((await page.locator('.deck .slot .name').allTextContents()).some((name) => name.includes('Kitasan Black')), 'ranking pin adds the card to the deck');
await assertFieldsMatchState(page, 'after pinning from the ranking');
await rankingPin.press('Enter');
assert.equal(await rankingPin.getAttribute('aria-pressed'), 'false');
assert.equal(await page.locator('.pin-list [data-action="unpin-card"][data-id="30028"]').count(), 0);
await assertFieldsMatchState(page, 'after unpinning from the ranking');
// Ignoring a deck card from the ranking: it leaves the deck, stays ranked but dimmed, and is listed in the Run panel.
const victim = (await deckIds()).find((id) => id !== defaultPin);
const rankingIgnore = page.locator(`.ranking-table button[data-action="toggle-card-ignore"][data-id="${victim}"]`);
await rankingIgnore.click();
await savedState(`st.run.ignoredIds.includes(${victim})`);
assert.equal(await rankingIgnore.getAttribute('aria-pressed'), 'true');
assert.ok(!(await deckIds()).includes(victim), 'an ignored card leaves the deck');
assert.equal(await page.locator('.deck .slot').count(), 6, 'the deck refills around the ignored card');
assert.equal(await page.locator(`.ranking-table tr.ignored[data-ranking-row="${victim}"]`).count(), 1, 'the ignored card stays ranked, dimmed');
assert.equal(await page.locator(`[data-ignore-list] [data-action="unignore-card"][data-id="${victim}"]`).count(), 1, 'the Run panel lists the ignored card');
await assertFieldsMatchState(page, 'after ignoring from the ranking');
await assertOrdering('after ignoring a deck card');
// Pinning an ignored card stops ignoring it, and ignoring a pinned card unpins it.
await page.locator(`.ranking-table button[data-action="toggle-card-pin"][data-id="${victim}"]`).click();
await savedState(`st.run.pinnedIds.includes(${victim}) && !st.run.ignoredIds.includes(${victim})`);
assert.equal(await page.locator('[data-ignore-list] [data-action="unignore-card"]').count(), 0, 'the ignored list is empty again');
assert.deepEqual((await deckIds()).slice(0, 2), [defaultPin, victim], 'the new pin takes the second slot');
await assertFieldsMatchState(page, 'after pinning an ignored card');
await page.locator(`.deck .slot button[data-action="toggle-card-ignore"][data-id="${victim}"]`).click();
await savedState(`!st.run.pinnedIds.includes(${victim}) && st.run.ignoredIds.includes(${victim})`);
assert.ok(!(await deckIds()).includes(victim), 'ignoring from the deck slot removes the card');
await assertFieldsMatchState(page, 'after ignoring from the deck slot');
await page.click(`[data-ignore-list] [data-action="unignore-card"][data-id="${victim}"]`);
await savedState('st.run.ignoredIds.length === 0');
assert.equal(await rankingIgnore.getAttribute('aria-pressed'), 'false');
await assertFieldsMatchState(page, 'after un-ignoring from the run panel');
// The Run panel's own search ignores a card, and the flag lets ignored cards back into the friend's slot only.
await page.fill('#ignore-search', 'kitasan');
await page.waitForSelector('li[data-action="ignore-card"]');
await page.click('li[data-action="ignore-card"]');
await savedState('st.run.ignoredIds.includes(30028)');
assert.equal(await page.inputValue('#ignore-search'), '', 'the ignore search clears after a pick');
assert.ok(!(await deckIds()).includes(30028), 'a card ignored by search leaves the deck');
await page.check('[data-run="borrowIgnored"]');
await savedState('st.run.borrowIgnored === true');
await assertFieldsMatchState(page, 'after allowing ignored borrows');
await assertOrdering('after allowing ignored borrows');
await page.uncheck('[data-run="borrowIgnored"]');
await savedState('st.run.borrowIgnored === false');
await page.click('[data-ignore-list] [data-action="unignore-card"][data-id="30028"]');
await savedState('st.run.ignoredIds.length === 0');
await assertFieldsMatchState(page, 'after un-ignoring the searched card');
// Inventory edits one card at a time, as a user marks what they own, keep the pins in the first slots and on the top rows.
await rankingPin.click();
await savedState('st.run.pinnedIds.includes(30028)');
{
  const rankingLb = (id) => page.locator(`.ranking-table select[data-lb="${id}"]`);
  await rankingLb(30028).selectOption('3');
  await savedState('st.inventory["30028"] === 3');
  await assertOrdering('after lowering a pinned card\'s LB');
  const st = await runState(), deck = await deckIds();
  const unpinned = deck.filter((id) => !st.pinnedIds.includes(id));
  await rankingLb(unpinned[0]).selectOption('1');
  await savedState(`st.inventory["${unpinned[0]}"] === 1`);
  await assertOrdering('after lowering an unpinned deck card\'s LB');
  await rankingLb(unpinned[1]).selectOption('none');
  await savedState(`st.inventory["${unpinned[1]}"] === null`);
  assert.ok(!(await deckIds()).includes(unpinned[1]), 'a card marked not owned leaves the deck');
  await assertOrdering('after marking a deck card not owned');
  const outside = (await rankingIds()).find((id) => !deck.includes(id) && !st.pinnedIds.includes(id));
  await rankingLb(outside).selectOption('0');
  await savedState(`st.inventory["${outside}"] === 0`);
  await assertOrdering('after editing a card outside the deck');
  await assertFieldsMatchState(page, 'after one-at-a-time inventory edits');
  // Restoring MLB keeps an explicit inventory entry.
  for (const id of [30028, unpinned[0], unpinned[1], outside]) await rankingLb(id).selectOption('4');
  await savedState(`[30028, ${unpinned[0]}, ${unpinned[1]}, ${outside}].every((id) => st.inventory[id] === 4)`);
}
await rankingPin.click();
await savedState('!st.run.pinnedIds.includes(30028)');
await assertOrdering('after the inventory edits are undone');
assert.equal(await page.locator('[data-stat-breakdown]').count(), 0, 'the closed details panel renders no sections');
await page.click('details[data-prediction-details] > summary');
// Native details toggles dispatch asynchronously, after the click's default action.
await page.waitForSelector('[data-stat-breakdown] tbody tr');
const breakdownRows = await page.locator('[data-stat-breakdown] tbody tr').count();
assert.ok(breakdownRows >= 10, `breakdown should list cards, career, inheritance, base, final, spread; got ${breakdownRows}`);
await page.click('details[data-prediction-details] > summary');
await page.waitForSelector('[data-stat-breakdown]', { state: 'detached' });
// The input column hides behind a persisted flag; the run summary keeps the trainee and goal in view while it is hidden,
// and each toggle hands focus to the button that reverses it.
await page.focus('[data-action="hide-inputs"]');
await page.keyboard.press('Enter');
await savedState('st.ui.inputsHidden === true');
assert.equal(await page.locator('[data-inputs]').count(), 0, 'hiding removes the input column');
assert.match(await page.locator('[data-run-summary]').innerText(), /Blue\s+.*★\+/, 'the summary names the blue goal');
assert.equal(await page.locator('main').evaluate((el) => el.classList.contains('inputs-hidden')), true);
assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'show-inputs', 'hiding moves focus to the show button');
await assertFieldsMatchState(page, 'with the inputs hidden');
await page.keyboard.press('Enter');
await savedState('st.ui.inputsHidden === false');
assert.equal(await page.locator('[data-inputs]').count(), 1, 'showing restores the input column');
assert.equal(await page.locator('[data-run-summary]').count(), 0);
assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'hide-inputs', 'showing moves focus back to the hide button');
await assertFieldsMatchState(page, 'with the inputs shown again');
const bodyText = await page.textContent('body');
assert.ok(!bodyText.includes('blue spark 1★'), 'predicted run still shows blue spark odds');
assert.ok(!bodyText.includes('Card / event / inherited stats'), 'predicted run still shows stat-source totals');
assert.ok(!bodyText.includes("Blue spark stars depend on each stat's final value"), 'predicted run still shows the removed explanatory blurb');
assert.ok(!bodyText.includes('White spark stars'), 'predicted run still shows white spark odds');
assert.ok(bodyText.includes('Estimated SP'), 'predicted run should show the estimated SP');
assert.ok(!(await page.$$eval('select[data-apt] option', (o) => o.some((x) => x.value === 'S'))), 'S cannot be chosen as a pre-run aptitude');
assert.ok(!bodyText.includes('Default limit break for unmarked cards'), 'inventory settings still show default limit-break controls');
assert.ok(!bodyText.includes('Each parent carries up to'), 'parent blue sparks still show the removed explanatory blurb');
// picking a start gain fills the dropdown in its parent's colour and raises the start value
await page.selectOption('select[data-gain="1-2"]', '54');
await fieldValue('select[data-gain="1-2"]', '54');
const powerCell = await page.$eval('.legacy-stat:nth-child(3)', (el) => ({ start: Number(el.querySelector('.legacy-v').textContent), base: Number(el.querySelector('.legacy-sub').textContent.replace(/\D/g, '')), p1: Number(el.querySelector('select[data-gain="0-2"]').value), p2Class: el.querySelector('select[data-gain="1-2"]').className }));
assert.equal(powerCell.start, powerCell.base + powerCell.p1 + 54, 'the start value is base plus both parents');
assert.ok(/\bp2\b/.test(powerCell.p2Class) && /\bset\b/.test(powerCell.p2Class), 'a picked gain is shown filled in parent 2 colour');
assert.equal(await page.$eval('select[data-gain="1-0"]', (s) => s.value), '0', 'all three sparks are on Power on parent 2');
await assertFieldsMatchState(page, 'after picking a start gain');
// "By stars" opens the per-uma form; a spark set there shows up as the stat's "+XX" above
assert.equal(await page.$('[data-sparks-form]'), null, 'the spark form starts closed');
await page.click('button[data-action="toggle-sparks"]');
await page.waitForSelector('[data-sparks-form]');
assert.equal(await page.$$eval('select[data-spark-stat]', (s) => s.length), 6, 'two sides of three umas');
await page.selectOption('select[data-spark-stat="0-0"]', 'guts');
await fieldValue('select[data-spark-stat="0-0"]', 'guts');
await page.selectOption('select[data-spark-stars="0-0"]', '2');
await fieldValue('select[data-gain="0-3"]', '12');
const afterSpark = await page.evaluate(() => ({ speed: document.querySelector('select[data-gain="0-0"]').value, guts: document.querySelector('select[data-gain="0-3"]').value, guts2: document.querySelector('select[data-gain="1-3"]').value }));
assert.deepEqual(afterSpark, { speed: '0', guts: '12', guts2: '0' }, 'the parent has a 2★ Guts spark on her side only');
await assertFieldsMatchState(page, 'after editing a spark by stars');
await page.selectOption('select[data-gain="0-3"]', '0');
await fieldValue('select[data-gain="0-3"]', '0');
assert.equal(await page.$eval('select[data-spark-stat="0-0"]', (s) => s.value), '', 'setting the stat to +0 empties the uma\'s slot in the form');
await assertFieldsMatchState(page, 'after emptying a slot from the dropdown');
// +63 then +12 on one stat leaves two umas unentered: both of their selects show "—", not a stale star count
await page.selectOption('select[data-gain="0-3"]', '63');
await page.selectOption('select[data-gain="0-3"]', '12');
await fieldValue('select[data-gain="0-3"]', '12');
assert.deepEqual(await page.$$eval('.side.p1 select', (els) => els.map((s) => s.value)), ['guts', '2', '', '', '', ''], 'one 2★ Guts uma and two empty rows');
await assertFieldsMatchState(page, 'after shrinking a start gain');
// Editing an aggregate gain preserves an existing 1★ parent and changes only the 3★ grandparent.
for (const [selector, value] of [
  ['data-spark-stat="0-0"', 'speed'], ['data-spark-stars="0-0"', '1'],
  ['data-spark-stat="0-1"', 'speed'], ['data-spark-stars="0-1"', '3'],
  ['data-spark-stat="0-2"', 'power'], ['data-spark-stars="0-2"', '2'],
]) {
  await page.selectOption(`select[${selector}]`, value);
  await assertFieldsMatchState(page, `after entering ${selector}`);
}
assert.equal(await page.inputValue('select[data-gain="0-0"]'), '26');
await page.selectOption('select[data-gain="0-0"]', '17');
await assertFieldsMatchState(page, 'after reducing the grandparent spark through its gain');
assert.deepEqual(await page.$$eval('.side.p1 select', (els) => els.map((s) => s.value)), ['speed', '1', 'speed', '2', 'power', '2']);
assert.equal(await page.$$eval('.legacy-sparks', (els) => els.length), 1);
assert.ok(await page.evaluate(() => document.querySelector('.legacy-sparks').compareDocumentPosition(document.querySelector('.legacy-legend')) & Node.DOCUMENT_POSITION_FOLLOWING), 'the spark form sits above the start gain row');
await page.click('button[data-action="toggle-sparks"]');
await page.waitForSelector('[data-sparks-form]', { state: 'detached' });
assert.equal(await page.$('[data-sparks-form]'), null, 'the toggle closes the form again');
const summary = await page.evaluate(() => ({
  chips: [...document.querySelectorAll('.chip')].map((c) => c.textContent.trim()),
  deck: [...document.querySelectorAll('.deck .slot .name')].map((n) => n.textContent.trim()),
  stats: [...document.querySelectorAll('.stat-v')].map((n) => n.textContent.trim()),
  pSS: document.querySelector('.stat.outcome .pill')?.textContent,
  wishlist: [...document.querySelectorAll('ol li')].slice(0, 10).map((n) => n.textContent.trim().slice(0, 80)),
  races: document.querySelector('section.panel:has([data-agenda]) [data-panel-sub]')?.textContent,
  rankingRows: document.querySelectorAll('[data-ranking-row]').length,
  top3: [...document.querySelectorAll('[data-ranking-row]')].slice(0, 3).map((r) => r.children[1].textContent.trim().split('\n')[0]),
}));
console.log(JSON.stringify(summary, null, 1));
// the ranking's five stat cells, with the focus multipliers wherever the scenario applies them, add up to the Total cell (within rounding)
const rowSums = await page.evaluate(() => [...document.querySelectorAll('[data-ranking-row]')].slice(0, 5).map((r) => {
  const stats = [...r.querySelectorAll('[data-card-stat]')].map((td) => Number(td.textContent.trim()));
  return { sum: stats.reduce((a, b) => a + b, 0), total: Number(r.querySelector('[data-card-stat-total]').textContent.trim()) };
}));
for (const { sum, total } of rowSums) assert.ok(Number.isFinite(total) && Math.abs(sum - total) <= 3, `ranking stat cells ${sum} vs total ${total}`);
if (process.env.SCREENSHOT_PATH !== '') await page.screenshot({ path: process.env.SCREENSHOT_PATH ?? 'docs/screenshot.png', fullPage: true });
// exercise a race override, an LB change, a "not owned" mark and a blue spark slider
{
  // the race grid is collapsed until asked for; it stays open for the layout checks below
  await page.click('details[data-agenda] > summary');
  await page.waitForSelector('select[data-slot]');
  const firstSelected = await page.$('select[data-slot]:has(option[selected][value]:not([value=""]))');
  const before = await page.$$eval('.agenda-cell.sel', (n) => n.length);
  await firstSelected.selectOption('');
  await page.waitForFunction((before) => document.querySelectorAll('.agenda-cell.sel').length !== before, before);
  const after = await page.$$eval('.agenda-cell.sel', (n) => n.length);
  assert.ok(after < before, `skipping a slot should remove a race (${before} -> ${after})`);
}
await page.selectOption('select[data-lb="30028"]', '2');
await savedState('st.inventory["30028"] === 2');
await assertFieldsMatchState(page, 'after changing an LB in the ranking');
await page.selectOption(`select[data-lb="${defaultPin}"]`, 'none');
await savedState(`st.inventory["${defaultPin}"] === null`);
// the default scenario pin, once marked not owned, becomes a borrow request and takes the friend's slot
const afterUnown = await page.evaluate((id) => ({ borrow: document.querySelector('.deck .slot:has(.tag.borrow) .name')?.textContent.trim(), chip: document.querySelector(`.chip:has(button[data-id="${id}"]) .tag.borrow`)?.textContent }), defaultPin);
assert.ok(afterUnown.borrow?.includes(defaultPinName), `the unowned pin should be the borrow, got ${afterUnown.borrow}`);
assert.equal(afterUnown.chip, 'borrow', 'the pinned chip says borrow');
console.log(`deck after marking ${defaultPinName} SSR not owned: borrow =`, afterUnown.borrow);
await assertShowsOnlyScenario(GRANDMASTERS, 'while Grandmasters is selected');
// A setting only Grandmasters shows keeps its value while Our Grand Concert hides it.
await page.fill('[data-setting="grandmastersRewardRate"]', '0.6');
await page.locator('[data-setting="grandmastersRewardRate"]').press('Tab');
await savedState('st.settings.grandmastersRewardRate === 0.6');
// Switching to Our Grand Concert swaps the linked pin; the rest of the run, including the layout checks, plans Our Grand Concert.
const toConcert = async () => {
  await page.selectOption('select[data-setting="scenarioId"]', String(OUR_GRAND_CONCERT));
  await savedState(`st.settings.scenarioId === ${OUR_GRAND_CONCERT} && st.run.pinnedIds.includes(${concertPin}) && !st.run.pinnedIds.includes(${defaultPin})`);
  await page.waitForFunction((id) => [...document.querySelectorAll('.deck .slot button[data-action="toggle-card-pin"]')].some((el) => Number(el.dataset.id) === id), concertPin);
  await assertFieldsMatchState(page, 'after switching to Our Grand Concert');
};
await toConcert();
assert.equal(await page.locator('[data-setting-field="grandmastersRewardRate"]').count(), 0, 'Our Grand Concert hides the Grandmasters reward rate');
assert.equal(await page.locator('[data-setting-field="concertGreatSuccessRate"]').count(), 1, 'Our Grand Concert shows its own concert rate');
await assertShowsOnlyScenario(OUR_GRAND_CONCERT, 'while Our Grand Concert is selected');
await page.selectOption('select[data-setting="scenarioId"]', String(GRANDMASTERS));
await savedState(`st.settings.scenarioId === ${GRANDMASTERS} && st.settings.grandmastersRewardRate === 0.6`);
assert.equal(await page.inputValue('[data-setting="grandmastersRewardRate"]'), '0.6', 'the hidden setting returns with its value');
assert.equal(await page.locator('[data-setting-field="concertGreatSuccessRate"]').count(), 0, 'Grandmasters hides the concert rate');
await assertFieldsMatchState(page, 'after switching back to Grandmasters');
await toConcert();
// the panel's Reset clears every gain and aptitude override at once
await page.selectOption('select[data-apt="end"]', 'A');
await page.click('button[data-action="reset-legacy"]');
await savedState('Object.keys(st.run.aptOverrides).length === 0');
await assertFieldsMatchState(page, 'after the legacy reset');
const afterReset = await page.evaluate(() => ({ gains: [...document.querySelectorAll('select[data-gain]')].map((s) => s.value).join(','), turf: document.querySelector('select[data-apt="turf"]').value, options: document.querySelectorAll('select[data-gain="0-0"] option').length }));
assert.equal(afterReset.gains, '0,0,0,0,0,0,0,0,0,0', 'reset clears every gain for entry');
assert.equal(afterReset.turf, baseTurf, 'the aptitude override is gone');
assert.equal(afterReset.options, 20, 'every possible +XX is offered');
assert.equal(await page.locator('select[data-gain] option.dim').count(), 0, 'empty sides do not dim any choices');
await page.reload();
await page.waitForSelector('select[data-gain]');
await assertFieldsMatchState(page, 'after reloading cleared Legacy gains');
assert.deepEqual(await page.$$eval('select[data-gain]', (els) => els.map((s) => s.value)), Array(10).fill('0'));
await page.click('button[data-action="toggle-sparks"]');
await assertFieldsMatchState(page, 'after opening cleared spark rows');
assert.deepEqual(await page.$$eval('.legacy-sparks select', (els) => els.map((s) => s.value)), Array(12).fill(''));
// One occupied slot leaves room for at most two sparks on any other stat.
await page.selectOption('select[data-gain="0-0"]', '12');
await assertFieldsMatchState(page, 'after entering the first gain');
assert.deepEqual(await page.$$eval('select[data-gain="0-1"] option.dim', (els) => els.map((o) => o.value)), ['15', '22', '29', '31', '36', '38', '45', '47', '54', '63']);
assert.equal(await page.locator('select[data-gain="0-0"] option.dim').count(), 0, 'replacing the current stat can use its own slot');
assert.equal(await page.locator('select[data-gain^="1-"] option.dim').count(), 0, 'the other parent side is independent');
for (const theme of ['light', 'dark']) {
  await page.click(`button[data-theme-pick="${theme}"]`);
  const colors = await page.$eval('select[data-gain="0-1"]', (s) => ({
    normal: getComputedStyle(s.querySelector('option[value="12"]')).color,
    dim: getComputedStyle(s.querySelector('option[value="63"]')).color,
  }));
  assert.notEqual(colors.normal, colors.dim, `conflicting options have a distinct text color in ${theme} theme`);
}
await page.click('button[data-theme-pick="system"]');
// A dimmed choice remains selectable and reallocates the side's existing sparks.
assert.equal(await page.locator('select[data-gain] option:disabled').count(), 0);
await page.selectOption('select[data-gain="0-1"]', '63');
await assertFieldsMatchState(page, 'after selecting a dimmed gain');
assert.equal(await page.locator('select[data-gain="0-0"]').inputValue(), '0');
assert.equal(await page.locator('select[data-gain="0-1"]').inputValue(), '63');
assert.deepEqual(await page.$$eval('select[data-gain="0-0"] option:not(.dim)', (els) => els.map((o) => o.value)), ['0']);
await page.selectOption('select[data-spark-stat="0-0"]', 'power');
await assertFieldsMatchState(page, 'after moving a spark to another stat');
assert.deepEqual(await page.$$eval('select[data-gain="0-1"] option.dim', (els) => els.map((o) => o.value)), ['15', '22', '29', '31', '36', '38', '45', '47', '54', '63']);
await page.click('button[data-action="reset-legacy"]');
await assertFieldsMatchState(page, 'after clearing entered sparks again');
assert.equal(await page.locator('select[data-gain] option.dim').count(), 0);
await page.click('button[data-action="toggle-sparks"]');
await assertFieldsMatchState(page, 'after closing the spark form');
// Each role group has its own search and names open one editor. Editor selection is transient; goals and lineage persist.
assert.equal(await page.locator('[data-goal-enabled]').count(), 0);
assert.equal(await page.locator('[data-goal-result]').count(), 1);
await assertFieldsMatchState(page, 'with automatic parent goal evaluation');
await page.selectOption('[data-apt="end"]', 'A');
await assertFieldsMatchState(page, 'after raising aptitude before pink reset');
await page.click('[data-action="reset-pink-sparks"]');
await assertFieldsMatchState(page, 'after resetting pink sparks');
await page.uncheck('[data-goal-blue="guts"]');
await assertFieldsMatchState(page, 'after changing accepted blue stats');
await page.click('[data-action="goal-any-blue"]');
await assertFieldsMatchState(page, 'after restoring any blue stat');
for (const [selector, value] of [['[data-goal-stars="blue"]', '3'], ['[data-goal-stars="pink"]', '2'], ['[data-goal-pink]', 'turf']]) {
  await page.selectOption(selector, value);
  await assertFieldsMatchState(page, `after ${selector} = ${value}`);
}
for (const id of [200352, 201601, 200472]) {
  await page.click(`[data-action="select-target"][data-id="${id}"]`);
  await assertFieldsMatchState(page, `after opening target ${id}`);
  await page.click(`[data-target-role="required"][data-id="${id}"]`);
  await assertFieldsMatchState(page, `after requiring target ${id}`);
}
assert.equal(await page.locator('[data-target-count="required"]').innerText(), '3');
assert.equal(await page.locator('.deck .slot').count(), 6, 'goal search keeps a complete legal deck');
assert.equal(await page.locator('[data-pink-sparks-form]').count(), 0, 'pink ancestry starts collapsed');
await page.click('[data-action="toggle-pink-sparks"]');
await assertFieldsMatchState(page, 'after opening pink sparks');
const startEnd = await page.inputValue('[data-apt="end"]');
await page.selectOption('[data-apt="end"]', 'A');
await assertFieldsMatchState(page, 'after inferring pink sparks from an aptitude increase');
assert.equal(await page.locator('[data-pink-inferred]').count(), 2);
await page.reload();
await page.waitForSelector('[data-goal-result]');
await page.click('[data-action="toggle-pink-sparks"]');
await assertFieldsMatchState(page, 'after reloading inferred pink sparks');
assert.equal(await page.locator('[data-pink-inferred]').count(), 2);
await page.selectOption('[data-apt="end"]', startEnd);
await assertFieldsMatchState(page, 'after restoring the base aptitude');
assert.equal(await page.locator('[data-pink-inferred]').count(), 0);
for (let i = 0; i < 6; i++) {
  await page.selectOption(`[data-pink-lineage="${i}"]`, 'turf');
  await assertFieldsMatchState(page, `after pink lineage ${i}`);
}
await page.selectOption('[data-pink-lineage-stars="0"]', '3');
await assertFieldsMatchState(page, 'after pink star edit');
const goalWithPinkSparks = await page.locator('[data-goal-probability]').innerText();
await page.click('[data-action="toggle-pink-sparks"]');
await assertFieldsMatchState(page, 'after closing pink sparks');
assert.equal(await page.locator('[data-pink-sparks-form]').count(), 0);
assert.equal(await page.locator('[data-goal-probability]').innerText(), goalWithPinkSparks, 'closing inputs keeps inspiration estimates');
assert.equal(await page.locator('[data-goal-issues]').count(), 0);
assert.equal(await page.locator('[data-goal-attempts]').count(), 3);
await page.click('[data-action="select-target"][data-id="201601"]');
await assertFieldsMatchState(page, 'after switching target editor');
await page.selectOption('[data-target-stars="201601"]', '3');
await assertFieldsMatchState(page, 'after required star edit');
await page.selectOption('[data-lineage-copies="201601"]', '2');
await assertFieldsMatchState(page, 'after white lineage copies');
await page.selectOption('[data-lineage-stars="201601"]', '5');
await assertFieldsMatchState(page, 'after white lineage stars');
// "Per parent" swaps the totals for one star select per parent and grandparent; both edit the same six umas
assert.equal(await page.$('[data-lineage-parents]'), null, 'the per-parent form starts closed');
await page.click('[data-action="toggle-lineage-parents"]');
await page.waitForSelector('[data-lineage-parents="201601"]');
assert.deepEqual(await page.$$eval('[data-lineage-uma]', (els) => els.map((s) => s.value)), ['3', '0', '0', '2', '0', '0'], 'two copies totaling 5★ sit on the two parents');
await assertFieldsMatchState(page, 'after opening the per-parent lineage form');
await page.selectOption('[data-lineage-uma="201601-4"]', '2');
await assertFieldsMatchState(page, 'after a grandparent lineage edit');
assert.equal(await page.locator('[data-lineage-summary="201601"]').innerText(), '3 copies · 7★ total');
await page.click('[data-action="toggle-lineage-parents"]');
await page.waitForSelector('[data-lineage-parents]', { state: 'detached' });
await fieldValue('[data-lineage-copies="201601"]', '3');
await assertFieldsMatchState(page, 'after closing the per-parent lineage form');
await page.click('[data-action="select-target"][data-id="201601"]');
assert.equal(await page.locator('[data-target-editor]').count(), 0, 'clicking the selected name closes the editor');
await assertFieldsMatchState(page, 'after closing target editor');
await page.click('[data-action="select-target"][data-id="201601"]');
await assertFieldsMatchState(page, 'after reopening target editor');
assert.equal(await page.locator('[data-target-editor] [data-action="remove-target"]').count(), 1, 'removal lives in the editor');
for (const query of ['Lucky Seven', 'Right-Handed']) {
  await page.fill('#target-search-preferred', query);
  await page.locator('[data-action="add-target"]').first().click();
  await assertFieldsMatchState(page, `after adding ${query} as preferred`);
}
await savedState('st.run.targets.slice(-2).every((t) => t.role === "preferred")');
await page.click('[data-action="remove-target"][data-id="200012"]');
await assertFieldsMatchState(page, 'after removing the active target');
assert.equal(await page.locator('[data-target-editor]').count(), 0);
// The required box adds straight to the required group and opens the editor there.
await page.fill('#target-search-required', 'Straightaway Recovery');
await page.locator('[data-action="add-target"]').first().click();
await assertFieldsMatchState(page, 'after adding a required target through its own search');
await savedState('st.run.targets.at(-1).role === "required"');
assert.equal(await page.locator('[data-target-group="required"] [data-target-editor]').count(), 1);
assert.equal(await page.inputValue('#target-search-required'), '', 'a pick clears its own search');
await page.click('[data-target-editor] [data-action="remove-target"]');
await savedState('st.run.targets.length === 4');
// Closing a group closes its editor and hides its search; moving a target into a closed group reopens it.
await page.click('[data-action="select-target"][data-id="201601"]');
await page.click('[data-target-group="required"] > summary');
await assertFieldsMatchState(page, 'after closing the required group');
assert.equal(await page.locator('[data-target-editor]').count(), 0, 'closing a group closes its editor');
assert.equal(await page.locator('[data-target-group="required"][open]').count(), 0);
assert.equal(await page.locator('#target-search-required').isVisible(), false, 'a closed group hides its search');
await page.locator('[data-target-group="preferred"] [data-action="select-target"]').first().click();
await page.click('[data-target-editor] [data-target-role="required"]');
await assertFieldsMatchState(page, 'after moving a target into the closed group');
assert.equal(await page.locator('[data-target-group="required"][open] [data-target-editor]').count(), 1, 'the group holding the moved target opens');
await page.click('[data-target-editor] [data-target-role="preferred"]');
await assertFieldsMatchState(page, 'after moving it back');
assert.equal(await page.locator('[data-target-group="required"][open]').count(), 1, 'the reopened group stays open');
await page.click('[data-target-editor] [data-action="select-target"], [data-target-group="preferred"] [data-action="select-target"].selected');
assert.equal(await page.locator('[data-target-editor]').count(), 0);
await page.reload();
await page.waitForSelector('[data-goal-result]');
await assertFieldsMatchState(page, 'after reloading goals');
for (const id of [200352, 201601, 200472]) {
  await page.click(`[data-action="select-target"][data-id="${id}"]`);
  await assertFieldsMatchState(page, `after restoring editor ${id}`);
  if (id === 201601) {
    assert.equal(await page.inputValue('[data-target-stars="201601"]'), '3');
    assert.equal(await page.inputValue('[data-lineage-stars="201601"]'), '7');
  }
  await page.click(`[data-target-role="preferred"][data-id="${id}"]`);
  await assertFieldsMatchState(page, `after making ${id} preferred`);
}
assert.equal(await page.locator('[data-target-count="required"]').innerText(), '0');
assert.equal(await page.locator('[data-goal-issues]').count(), 0, 'zero required whites is a complete white goal');
await page.click('[data-target-role="required"][data-id="200472"]');
await assertFieldsMatchState(page, 'after selecting one required white');
assert.equal(await page.locator('[data-pink-sparks-form]').count(), 0, 'pink editor stays closed after reload');
await page.click('[data-action="toggle-pink-sparks"]');
await assertFieldsMatchState(page, 'after restoring pink editor');
assert.equal(await page.inputValue('[data-pink-lineage-stars="0"]'), '3');
await page.click('[data-action="toggle-sparks"]');
await assertFieldsMatchState(page, 'with both advanced legacy forms open');
await releaseSearch(page);
await waitForPlan(page);
await assertFieldsMatchState(page, 'after the native worker publishes the completed deck');
// Extras are opt-in: the pool adds one to the end of the list, a swap puts a competitor in its place or removes it when the run then gets the competitor anyway, and ✕ removes it.
const addButton = page.locator('[data-wl-pool] [data-action="wl-add"]:not([disabled])').first();
await addButton.waitFor({ timeout: 10_000 });
const added = await addButton.getAttribute('data-id');
await applyAction(page, addButton);
await savedState(`st.run.addedExtras.at(-1) === ${added}`);
await settled(page);
assert.equal(await page.locator(`.wishlist li[data-wl-key="${added}"][data-wl-role="extra"]`).count(), 1, 'the added extra is listed');
const swapChip = page.locator(`.wishlist [data-action="wl-swap"][data-for="${added}"]:not([disabled])`).first();
let listedExtra = added;
if (await swapChip.count()) {
  const alternative = await swapChip.getAttribute('data-id'), removesOnly = (await swapChip.getAttribute('aria-label')).startsWith('Remove ');
  await applyAction(page, swapChip);
  await savedState(`${removesOnly ? '!' : ''}st.run.addedExtras.includes(${alternative}) && !st.run.addedExtras.includes(${added})`);
  await settled(page);
  listedExtra = removesOnly ? null : alternative;
}
await assertFieldsMatchState(page, 'after adding and swapping an extra');
if (listedExtra !== null && await page.locator(`.wishlist li[data-wl-key="${listedExtra}"]`).count()) {
  await applyAction(page, page.locator(`.wishlist [data-action="wl-remove"][data-id="${listedExtra}"]`));
  await savedState(`!st.run.addedExtras.includes(${listedExtra})`);
  await settled(page);
  assert.equal(await page.locator(`.wishlist li[data-wl-key="${listedExtra}"]`).count(), 0, 'a removed extra leaves the list');
}
const targetRemove = page.locator('.wishlist li.wl-target [data-action="wl-goal-target"]').first();
if (await targetRemove.count()) {
  const id = await targetRemove.getAttribute('data-id');
  await targetRemove.click();
  await page.locator(`[data-target-editor="${id}"]`).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'remove-target', 'a targeted skill\'s ✕ opens its editor in Parent goal');
}
for (const width of [390, 768, 1280, 1440, 1680, 1920]) {
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 1000 });
    await settled(page);
    assert.match(await page.locator('[data-sort="score"]').innerText(), /^Target spark chances.*▾$/);
    assert.equal(await page.getByText('Added spark chance', { exact: true }).count(), 0);
    assert.equal(await page.getByText('Spark chance alone', { exact: true }).count(), 0);
    assert.ok(await page.locator('[data-target-chances]').evaluateAll((cells) => cells.every((cell) => cell.querySelectorAll('[data-target-spark]').length <= 4)));
    const over = await overflowReport();
    assert.deepEqual(over, [], `overflow at ${width}px ${scheme}: ${over.join('; ')}`);
  }
}
console.log('layout ok at 390-1920px in light and dark');
// The report must see inside the pinned input column, which clips sideways: a probe too wide for its panel is flagged.
await page.setViewportSize({ width: 1440, height: 1000 });
await page.evaluate(() => { const probe = document.createElement('div'); probe.id = 'overflow-probe'; probe.style.width = '3000px'; probe.style.height = '1px'; document.querySelector('[data-inputs] section.panel').append(probe); });
const probed = await overflowReport();
assert.ok(probed.some((entry) => entry.includes('inputs')), `the overflow report should flag the input column's probe; got ${JSON.stringify(probed)}`);
await page.evaluate(() => document.querySelector('#overflow-probe').remove());
assert.deepEqual(await overflowReport(), []);
console.log('errors:', errors);
await checkMissions(page, url, overflowReport);
await browser.close();
process.exit(errors.length ? 1 : 0);

function overflowReport() {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth; const bad = [];
    if (document.documentElement.scrollWidth > w + 1) bad.push(`document ${document.documentElement.scrollWidth} > ${w}`);
    for (const el of document.querySelectorAll('section.panel, .agenda-year, .deck .slot')) { const r = el.getBoundingClientRect(); if (r.right > w + 1) bad.push(`${el.className} right=${Math.round(r.right)}`); }
    // content clipped inside a box never widens the document, so check every clipping element's own content too;
    // deliberate truncation (ellipsis, line clamp) is exempt and a few px of a nowrap row are tolerated
    for (const el of document.querySelectorAll('#app *')) {
      const cs = getComputedStyle(el);
      if (!(cs.overflowX === 'hidden' || cs.overflowX === 'clip') || cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none') continue;
      if (el.scrollWidth > el.clientWidth + 4) bad.push(`${el.tagName.toLowerCase()}.${el.className} clips ${el.scrollWidth - el.clientWidth}px (${el.textContent.trim().slice(0, 30)})`);
    }
    return bad;
  });
}

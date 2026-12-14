import assert from 'node:assert/strict';
import { test, suite } from 'node:test';
import { defaultState, STATE_KEY } from '../src/state.ts';
import { planningKey } from '../src/recommendation.ts';
import { GRANDMASTERS, OUR_GRAND_CONCERT } from '../src/model/rules.ts';
import { actionSettled, applyAction, assertFieldsMatchState, settled, waitForPlan } from './browser-fields.mjs';
import { checkSeen, shownAs } from './dialog-reader.ts';
import { holdSearchNow, releaseSearch } from './browser-search.mjs';
import { resolveTarget } from '../src/model/sparks.ts';
import { data, fresh, editor, state, trainee, target, pin, coverage, inventoryFile, noCards, predictions, openDetails, fujiState, fujiReferencePercent } from './browser-fixtures.mjs';

suite('planning browser regressions', { concurrency: Number(process.env.BROWSER_TEST_CONCURRENCY ?? 2) }, () => {


  test('the deck stays mounted during search and edits update its estimates immediately', async (t) => {
    const saved = fujiState();
    saved.run.goal.pink = [{ aptitude: 'any', stars: 2 }];
    const reference = fujiReferencePercent(saved);
    const page = await fresh(t, saved, { settle: false });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const chance = async () => parseFloat((await page.locator('[data-goal-probability]').innerText()).split('\n')[0]);
    await page.waitForSelector('[data-plan-pending]', { state: 'attached' });
    const head = page.locator('.panel-head').filter({ has: page.getByRole('heading', { name: 'Suggested deck', exact: true }) });
    const spinner = await head.evaluate((el) => {
      const style = getComputedStyle(el, '::before');
      return { width: style.width, transform: style.transform };
    });
    assert.equal(spinner.width, '22px');
    assert.notEqual(spinner.transform, 'none');
    await page.waitForFunction((before) => {
      const heading = [...document.querySelectorAll('.panel-head')].find((el) => el.querySelector('h2')?.textContent === 'Suggested deck');
      return heading && getComputedStyle(heading, '::before').transform !== before;
    }, spinner.transform);
    assert.equal(await page.getByText('Looking for a better deck… The recommendation below is fully checked for your current inputs.', { exact: true }).count(), 0);
    assert.equal(await page.locator('.deck .slot').count(), 6);
    const initial = await chance();
    assert.ok(initial > 0);
    await waitForPlan(page);
    assert.equal(await head.evaluate((el) => getComputedStyle(el, '::before').content), 'none');
    const finished = await chance();
    const finishedSelection = (await state(page)).recommendation.selection;
    assert.ok(finished >= initial && finished >= reference - 0.05, `find the known better Fuji deck without a Maruzensky pin: ${finished}% shown against ${reference}%`);
    await page.evaluate(() => { window.retainedDeck = document.querySelector('.deck'); window.retainedList = document.querySelector('.wishlist'); });
    await page.selectOption('[data-goal-stars="pink"]', '3');
    await page.waitForSelector('[data-plan-pending]', { state: 'attached' });
    assert.ok(await chance() < 1, 'the intermediate estimate uses the new pink requirement');
    await page.selectOption('[data-goal-stars="pink"]', '2');
    assert.equal(await page.locator('[data-goal-result]').count(), 1, 'current estimates remain visible after an edit');
    assert.equal(await page.evaluate(() => window.retainedDeck === document.querySelector('.deck') && window.retainedList === document.querySelector('.wishlist')), true, 'deck and skill editor remain mounted');
    await waitForPlan(page);
    assert.equal(await chance(), finished, 'undoing an edit reproduces the same estimate');
    assert.deepEqual((await state(page)).recommendation.selection, finishedSelection, 'search history does not change the recommendation');
    await assertFieldsMatchState(page, 'after replacing a refinement in progress');
  });


  test('a failed refinement preserves the checked deck and can be retried', async (t) => {
    const saved = fujiState();
    const reference = fujiReferencePercent(saved);
    const page = await fresh(t, saved, { settle: false, init: () => {
      const NativeWorker = window.Worker;
      let failed = false;
      window.Worker = class extends NativeWorker {
        constructor(...args) {
          super(...args);
          // Registered before the app's handler: the first answer becomes an error instead.
          this.addEventListener('message', (event) => {
            if (failed) return;
            failed = true;
            event.stopImmediatePropagation();
            this.terminate();
            this.dispatchEvent(new MessageEvent('message', { data: { id: event.data.id, kind: 'error', message: 'Injected refinement failure' } }));
          });
        }
      };
    } });
    await page.waitForSelector('[data-action="retry-search"]');
    assert.match(await page.locator('[role="alert"]').innerText(), /displayed deck's estimates match your current inputs/);
    assert.equal(await page.locator('.deck .slot').count(), 6);
    assert.ok(parseFloat(await page.locator('[data-goal-probability]').innerText()) > 0);
    assert.deepEqual((await state(page)).run.targets, saved.run.targets);
    await page.click('[data-action="retry-search"]');
    await waitForPlan(page);
    assert.equal(await page.locator('[data-action="retry-search"]').count(), 0);
    assert.ok(parseFloat(await page.locator('[data-goal-probability]').innerText()) >= reference - 0.05, 'the retried search reaches the reported deck');
    await assertFieldsMatchState(page, 'after retrying a failed refinement');
  });


  test('every planner worker failure settles the search and offers a retry', async (t) => {
    const saved = defaultState(data);
    saved.run.traineeCardId = 100101;
    const page = await fresh(t, saved, { settle: false, init: () => {
      window.searchWorkers = [];
      window.Worker = class {
        constructor() { window.searchWorkers.push(this); }
        postMessage(request) { this.request = request; }
        terminate() { this.terminated = true; }
      };
    } });
    const failures = [
      (worker) => worker.onmessage({ data: { kind: 'result', selection: [{ id: -1, lb: 9 }] } }),
      (worker) => worker.onmessageerror(new MessageEvent('messageerror')),
      (worker) => worker.onmessage({ data: { kind: 'error', message: 'injected' } }),
    ];
    for (const [i, failure] of failures.entries()) {
      await page.waitForFunction((n) => window.searchWorkers.length === n, i + 1);
      await page.evaluate((source) => (0, eval)(source)(window.searchWorkers.at(-1)), failure.toString());
      await page.waitForSelector('[data-action="retry-search"]');
      assert.equal(await page.locator('[data-plan-pending]').count(), 0, `failure ${i} is not left pending`);
      assert.equal(await page.evaluate(() => window.searchWorkers.at(-1).terminated), true);
      assert.equal(await page.locator('.deck .slot').count(), 6, 'the checked deck stays');
      await page.click('[data-action="retry-search"]');
    }
    await page.waitForFunction((n) => window.searchWorkers.length === n, failures.length + 1);
    assert.equal(await page.locator('[data-action="retry-search"]').count(), 0, 'a retry clears the failure');
    await assertFieldsMatchState(page, 'after retrying failed searches');
  });


  test('search stays responsive, ignores obsolete results, and persists the tie setting', async (t) => {
    const saved = defaultState(data);
    saved.run.traineeCardId = 100101;
    const page = await fresh(t, saved, { settle: false });
    assert.equal(await page.locator('[data-plan-pending]').count(), 1);
    assert.equal(await page.locator('[data-goal-result]').count(), 1, 'the displayed deck has current estimates during search');
    assert.equal(await page.locator('.deck .slot').count(), 6);
    await page.locator('[data-goal-stars="blue"]').selectOption('3');
    await page.locator('[data-goal-stars="pink"]').selectOption('3');
    assert.equal(await page.inputValue('[data-goal-stars="pink"]'), '3', 'inputs respond during search');
    await page.locator('[data-details="advanced"] > summary').click();
    await page.fill('[data-setting="goalTieTolerance"]', '0');
    await page.locator('[data-setting="goalTieTolerance"]').press('Tab');
    await waitForPlan(page);
    // Any 3-star blue is at most 10%, and Any 3-star pink is 10%. The final result must use both latest edits.
    const probability = (await page.locator('[data-goal-probability]').innerText()).split('\n')[0];
    assert.ok(parseFloat(probability) <= 1);
    assert.equal((await state(page)).settings.goalTieTolerance, 0);
    await assertFieldsMatchState(page, 'after replacing an active search');
    await page.reload();
    await waitForPlan(page);
    assert.equal((await page.locator('[data-goal-probability]').innerText()).split('\n')[0], probability);
    await page.locator('[data-details="advanced"] > summary').click();
    assert.equal(await page.inputValue('[data-setting="goalTieTolerance"]'), '0');
    await assertFieldsMatchState(page, 'after reloading the search preference');
  });


  test('editing waits for a pause, ignores intermediate and cancelled results, and keeps the phone editor in place', async (t) => {
    const saved = defaultState(data, OUR_GRAND_CONCERT);
    saved.inventory = Object.fromEntries(data.cards.map((card) => [card.id, 4]));
    saved.run.traineeCardId = 100501;
    saved.run.targets = [{ id: 201601, role: 'required', stars: 2, priority: 0 }];
    saved.inventory['30017'] = null;
    const page = await fresh(t, saved, { settle: false, clock: true, init: () => {
      window.searchWorkers = [];
      window.Worker = class {
        constructor() { window.searchWorkers.push(this); }
        postMessage(request) { this.request = request; }
        terminate() { this.terminated = true; }
        deliver(selection) { this.onmessage({ data: { id: this.request.id, kind: 'result', selection } }); }
      };
    } });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.waitForFunction(() => window.searchWorkers.length === 1);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 60_000));
    const cards = () => page.locator('.deck .card-link').evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    const original = await cards();
    const alternative = [30017, 30107, 30052, 30020, 30078, 30083].map((id, i) => ({ id, lb: 4, borrowed: i === 0 }));
    await page.evaluate(() => { window.retainedDeck = document.querySelector('.deck'); window.retainedList = document.querySelector('.wishlist'); });
    const heading = page.locator('h2').filter({ hasText: 'Prioritized skills' });
    await heading.scrollIntoViewIfNeeded();
    const position = () => heading.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    assert.equal(await page.locator('[data-wl-locked]').count(), 1, 'the list is marked as updating');
    assert.ok(await page.locator('[data-action="wl-add"]').count(), 'the pool offers extras');
    assert.equal(await page.locator('[data-action="wl-add"]:not([disabled]), [data-action="wl-remove"]:not([disabled]), [data-action="wl-swap"]:not([disabled])').count(), 0, 'extras controls are disabled while a search runs');
    await page.evaluate(() => {
      const field = document.querySelector('[data-goal-stars="pink"]');
      for (const value of ['3', '1', '2']) { field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); }
    });
    assert.equal(await page.evaluate(() => window.searchWorkers.length), 1, 'rapid edits wait before starting another worker');
    assert.equal(await page.evaluate(() => window.searchWorkers[0].terminated), true);
    await page.clock.runFor(399);
    assert.equal(await page.evaluate(() => window.searchWorkers.length), 1, 'the debounce has not elapsed');
    await page.clock.runFor(1);
    await page.waitForFunction(() => window.searchWorkers.length === 2);
    await page.clock.resume(); // Native scrolling and layout continue in real time after the debounce check.
    assert.equal(await page.evaluate(() => window.searchWorkers[1].request.run.goal.pink[0].stars), 2);
    await page.evaluate((selection) => window.searchWorkers[0].deliver(selection), alternative);
    assert.deepEqual(await cards(), original, 'a cancelled search cannot publish a late result');
    assert.equal(await page.evaluate(() => window.retainedDeck === document.querySelector('.deck') && window.retainedList === document.querySelector('.wishlist')), true);
    const retainedControl = page.locator('[data-wl-default] summary');
    await retainedControl.evaluate((el) => { el.focus({ preventScroll: true }); window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 200); });
    await page.waitForTimeout(220);
    const anchorBefore = await retainedControl.evaluate((el) => ({ viewport: el.getBoundingClientRect().top, document: el.getBoundingClientRect().top + scrollY }));
    await page.evaluate((selection) => window.searchWorkers[1].deliver(selection), alternative);
    await waitForPlan(page);
    await settled(page);
    const anchorAfter = await retainedControl.evaluate((el) => ({ viewport: el.getBoundingClientRect().top, document: el.getBoundingClientRect().top + scrollY }));
    assert.ok(Math.abs(anchorAfter.document - anchorBefore.document) > 20, 'the final deck changes the content height above the pool');
    assert.ok(Math.abs(anchorAfter.viewport - anchorBefore.viewport) <= 1, 'the pool stays at the same screen position');
    assert.notDeepEqual(await cards(), original, 'the final result replaces the cards once');
    assert.equal(await page.locator('.deck .slot').count(), 6);
    assert.equal(await page.locator('[data-wl-locked]').count(), 0, 'the list unlocks once the search publishes');
    const published = await position();
    await applyAction(page, page.locator('[data-action="wl-add"]:not([disabled])').first());
    assert.ok(Math.abs(await position() - published) <= 1, 'adding an extra does not collapse the content above the editor');
    assert.equal(await page.evaluate(() => window.searchWorkers.length), 2, 'adding an extra starts no search');
    await assertFieldsMatchState(page, 'after debounced search and adding an extra');
  });


  test('targets follow Parent goal with no controls of their own; the user adds and removes extras', async (t) => {
    const saved = defaultState(data, OUR_GRAND_CONCERT);
    const focus = data.skills.find((s) => s.name === 'Focus');
    const falcon = data.cards.find((c) => c.charName === 'Smart Falcon' && c.rarity === 'SSR' && c.type === 'power');
    saved.run.traineeCardId = 100101;
    saved.run.pinnedIds.push(falcon.id);
    saved.run.targets = [{ id: 201601, role: 'required', stars: 2, priority: 0 }, { id: focus.id, role: 'preferred', stars: 2, priority: 0 }];
    saved.run.addedExtras = [focus.id, 201601];
    const page = await fresh(t, saved);
    assert.equal(await page.locator('.wishlist li[data-wl-role="extra"]').count(), 0, 'target ids among the added extras list nothing');
    const targetRemove = page.locator('.wishlist li.wl-target [data-action="wl-goal-target"]').first();
    assert.ok(await targetRemove.count(), 'a targeted skill is listed');
    const targetId = await targetRemove.getAttribute('data-id');
    await targetRemove.click();
    await page.locator(`[data-target-editor="${targetId}"]`).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'remove-target', 'its ✕ opens its editor in Parent goal');
    assert.deepEqual((await state(page)).run.targets.length, 2, 'without removing it');
    const unlisted = page.locator('[data-wl-unlisted]');
    if (await unlisted.count() && !await unlisted.evaluate((el) => el.open)) await unlisted.locator('summary').click();
    const shown = [...await page.locator('.wishlist li.wl-target').evaluateAll((els) => els.map((el) => el.dataset.wlKey)),
      ...await page.locator('[data-wl-unlisted-reason] .wl-name').evaluateAll((els) => els.map((el) => el.textContent))];
    assert.ok(shown.length >= 2, 'every target is listed or named with its reason');
    assert.deepEqual((await state(page)).run.addedExtras, saved.run.addedExtras, 'the saved ids are kept even where they name targets');
    const add = page.locator('[data-wl-pool] [data-action="wl-add"]:not([disabled])').first();
    const key = await add.getAttribute('data-id');
    await applyAction(page, add);
    assert.equal(await page.locator(`.wishlist li[data-wl-key="${key}"][data-wl-role="extra"]`).count(), 1, 'an added extra is listed after the targets');
    await applyAction(page, page.locator(`[data-action="wl-remove"][data-id="${key}"]`));
    assert.equal(await page.locator(`.wishlist [data-wl-key="${key}"]`).count(), 0, 'a removed extra leaves the list');
    assert.equal(await page.locator(`[data-wl-pool] [data-action="wl-add"][data-id="${key}"]`).count(), 1, 'and returns to the pool');
    await assertFieldsMatchState(page, 'after adding and removing an extra');
  });


  /** The Sweep Tosho deck with all six cards pinned, and `targets` and `extras` by skill name. */
  function sweepState(targets, extras = []) {
    const saved = defaultState(data, GRANDMASTERS);
    saved.inventory = Object.fromEntries(data.cards.map((card) => [card.id, 4]));
    saved.run.traineeCardId = 102001;
    saved.run.traineeStars = 4;
    saved.run.pinnedIds = [20023, 20009, 20005, 30107, 30137, 30078];
    saved.run.targets = targets.map(([name, role, priority = 0]) => ({ id: skillId(name), role, stars: 2, priority }));
    saved.run.addedExtras = extras.map(skillId);
    return saved;
  }
  const skillId = (name) => data.skills.find((s) => s.name === name && !s.unreleasedEn).id;
  const skillName = (id) => data.skills.find((s) => s.id === id)?.name ?? String(id);
  /** Helpers for the prioritized skills actions on `page`: the dialog an action opens, and the page it says follows. */
  function actions(page) {
    const dialog = page.locator('dialog[data-dialog][open]');
    const listed = () => page.locator('.wishlist > li .wl-name').allInnerTexts();
    const run = async () => { const { targets, addedExtras } = (await state(page)).run; return { targets, addedExtras }; };
    /** The open dialog's accessible name: the text of the element that labels it. */
    const dialogName = () => dialog.evaluate((el) => document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent ?? '');
    async function read() {
      assert.ok(await dialogName(), 'every dialog has an accessible name');
      const more = dialog.locator('[data-dialog-more]'), note = dialog.locator('[data-dialog-note]');
      return { title: await dialog.locator('[data-dialog-title]').innerText(), intro: await dialog.locator('[data-dialog-intro]').allInnerTexts(),
        items: await dialog.locator('[data-dialog-items] > [data-dialog-item]').allInnerTexts(),
        more: await more.count() ? { line: await more.evaluate((el) => el.firstChild.textContent), items: await more.locator('[data-dialog-all] > [data-dialog-item]').allTextContents() } : null,
        note: await note.count() ? await note.innerText() : null };
    }
    async function open(locator) {
      await locator.click();
      await dialog.waitFor();
      return read();
    }
    const close = async (button) => { const open = await dialog.elementHandle(); await dialog.locator(button).click(); await open.waitForElementState('hidden'); };
    /** What the page shows that an action can change, as the dialog reader compares it; `act` checks the saved targets, and the unit tests the sources. */
    async function view() {
      const chance = page.locator('.goal-total[data-goal-probability]');
      return { list: await listed(), extras: (await state(page)).run.addedExtras.map(skillName), targets: null, sources: null,
        chance: await chance.count() ? (await chance.innerText()).split('\n')[0] : null,
        deck: await page.locator('.deck .slot').evaluateAll((els) => els.map((el) => {
          const name = el.querySelector('.name a'), title = name.querySelector('.title').textContent, lb = el.querySelector('.lb select')?.value;
          return `${name.textContent.replace(title, '')} ${title} (${lb === undefined ? `borrowed at ${el.querySelector('.lb').textContent.split(' ')[0]}` : `owned at LB${lb}`})`;
        })) };
    }
    /** The skills of the target family `id`, as the reader names a Parent goal action's own skills. */
    const familySkills = (id) => [...resolveTarget(id, data).familyIds].map(skillName);
    /**
     * Clicks `locator`, applies its dialog if one opens, and checks with the dialog reader that the page right after
     * Apply, with any deck search held, shows what the label and dialog said: the saved targets change for at most one
     * family, whose skills are a Parent goal action's own unless `own` names them, a search starts when the dialog says
     * one runs, and one it does not mention keeps the deck. Returns the dialog, or null.
     */
    async function act(locator, label, own = null) {
      const before = await view(), targetsBefore = (await state(page)).run.targets, held = await page.evaluate(() => window.__searchHeld === true);
      if (!held) await holdSearchNow(page);
      await locator.click();
      await actionSettled(page);
      const lines = await dialog.count() ? await read() : null;
      if (lines) await close('[data-dialog-confirm]');
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve))));
      const searching = await page.locator('[data-plan-pending]').count() > 0, after = await view();
      if (!held) await releaseSearch(page);
      if (searching && !lines?.note) {
        await waitForPlan(page);
        assert.deepEqual((await view()).deck, after.deck, `${label}: a deck search the dialog does not mention keeps the deck`);
      }
      const targetsAfter = (await state(page)).run.targets, entry = (ts, id) => JSON.stringify(ts.find((x) => x.id === id) ?? null);
      const edited = [...new Set([...targetsBefore, ...targetsAfter].map((x) => x.id))].filter((id) => entry(targetsBefore, id) !== entry(targetsAfter, id));
      assert.ok(edited.length <= 1, `${label}: at most one target changes (${edited.join(', ')})`);
      assert.deepEqual(targetsAfter.filter((x) => !edited.includes(x.id)).map((x) => x.id), targetsBefore.filter((x) => !edited.includes(x.id)).map((x) => x.id), `${label}: the other targets keep their order`);
      assert.ok(searching || !lines?.note, `${label}: a deck search starts after Apply when the dialog says so (${lines?.note ?? 'no note'})`);
      const listedIds = [...before.list, ...after.list].flatMap((entry) => data.skills.filter((x) => x.name === entry.replace(/ \(for .+\)$/, '')).map((x) => x.id));
      const featured = [...new Set([...targetsBefore, ...targetsAfter].map((x) => x.id).concat(listedIds).flatMap((id) => [...resolveTarget(id, data).familyIds]))].map(skillName);
      checkSeen({ label, dialog: lines, own: own ?? (edited.length ? familySkills(edited[0]) : []), featured }, before, after, `in the browser at ${page.url()}`);
      return lines;
    }
    /** Opens `locator`'s dialog, applies it, and checks the page then shows what the dialog said. */
    async function apply(locator) {
      const label = await locator.getAttribute('aria-label');
      const lines = await act(locator, label);
      assert.ok(lines, `${label} asks first`);
      await waitForPlan(page);
      await settled(page);
      return lines;
    }
    /** Writes the save as another tab would; storage events do not reach the tab that wrote, so this page finds it on its next action. */
    const otherTab = (edit) => page.evaluate(({ key, edit }) => {
      const s = JSON.parse(localStorage.getItem(key));
      Object.assign(s.run, edit);
      localStorage.setItem(key, JSON.stringify(s));
      return { targets: s.run.targets, addedExtras: s.run.addedExtras };
    }, { key: STATE_KEY, edit });
    return { dialog, dialogName, listed, run, open, read, close, act, apply, view, otherTab };
  }

  test('a prioritized skills extra action lists what it changes before applying, and Cancel and Escape change nothing', async (t) => {
    const [maverick, countermeasure, cornerRecovery, loneWolf] = ['Maverick ○', 'Countermeasure', 'Corner Recovery ○', 'Lone Wolf'].map(skillId);
    const page = await fresh(t, sweepState([], ['Maverick ○']));
    const { dialog, listed, run, open, close, apply, otherTab } = actions(page);
    const swap = page.getByRole('button', { name: 'Remove Maverick ○ to get Levelheaded', exact: true });
    const swapLines = ['Takes Maverick ○ off the list.', 'Levelheaded: gets Sweep Tosho\'s chain event 2 "Premeditated Mischief", option 1 (35.0% chance).',
      'Maverick ○: loses Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 2 (74.0% chance).', 'Lucky Seven: gets Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 1 (74.0% chance).'];
    const start = await run(), startList = await listed();

    let lines = await open(swap);
    assert.deepEqual(lines, { title: 'Remove Maverick ○ to get Levelheaded?', intro: ['It changes:'], items: swapLines, more: null, note: null });
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-dialog-confirm')), true, 'focus lands on Apply');
    await close('[data-dialog-cancel]');
    assert.deepEqual(await run(), start, 'Cancel changes nothing');
    assert.deepEqual(await listed(), startList);
    await open(swap);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(await run(), start, 'Escape cancels');
    assert.equal(await swap.evaluate((el) => el === document.activeElement), true, 'and focus returns to the button');

    await apply(swap);
    assert.deepEqual((await run()).addedExtras, [], 'Apply makes the swap');
    const add = page.locator(`[data-wl-pool] [data-action="wl-add"][data-id="${maverick}"]`);
    lines = await apply(add);
    assert.ok(lines.items.includes('Levelheaded: loses Sweep Tosho\'s chain event 2 "Premeditated Mischief", option 1 (35.0% chance).'), 'an add that costs another skill its event asks first');
    assert.deepEqual((await run()).addedExtras, [maverick]);

    const other = await otherTab({ addedExtras: [maverick, countermeasure] });
    lines = await open(swap);
    assert.equal(lines.title, 'Remove Maverick ○ to get Levelheaded?', 'a swap drawn before another tab saved is worked out for that save');
    assert.ok(lines.items.includes('Takes Maverick ○ off the list.'));
    await close('[data-dialog-cancel]');
    assert.deepEqual(await run(), other, 'Cancel keeps the other tab\'s save as it is');
    await apply(swap);
    assert.deepEqual((await run()).addedExtras, [countermeasure], 'Apply keeps the extra the other tab saved');

    const stale = page.locator(`[data-wl-pool] [data-action="wl-add"][data-id="${cornerRecovery}"]`);
    await stale.waitFor();
    const added = await otherTab({ addedExtras: [countermeasure, cornerRecovery] });
    await stale.click();
    await dialog.locator('[data-dialog-message]', { hasText: 'This change no longer applies to the run and deck the page shows now. Nothing was changed.' }).waitFor();
    await close('[data-dialog-confirm]');
    assert.deepEqual(await run(), added, 'an add another tab already made changes nothing');

    const second = await page.context().newPage();
    await second.goto(page.url().split(/[?#]/)[0]);
    await open(page.locator(`[data-wl-pool] [data-action="wl-add"][data-id="${maverick}"]`));
    const meanwhile = await actions(second).otherTab({ addedExtras: [countermeasure, cornerRecovery, loneWolf] });
    await page.waitForFunction((key) => document.querySelector('[data-wl-key="' + key + '"]') !== null, loneWolf);
    await dialog.locator('[data-dialog-confirm]').click();
    await dialog.locator('[data-dialog-message]', { hasText: /^(The page changed while this was open, so applying it would no longer change what it listed|This change no longer applies to the run and deck the page shows now)\. Nothing was changed\.$/ }).waitFor();
    await close('[data-dialog-confirm]');
    assert.deepEqual(await run(), meanwhile, 'a save another tab made while the dialog was open is kept and nothing is applied over it');
    await second.close();

    const remove = page.getByRole('button', { name: 'Remove Corner Recovery ○ from the list', exact: true });
    lines = await apply(remove);
    assert.equal(lines.title, 'Remove Corner Recovery ○ from the list?', 'the remove button asks first when the estimate changes beyond the skill it removes');
    assert.ok(lines.items.includes('Front Runner Straightaways ○: gets Mihono Bourbon\'s chain event 2 "New Values Installed" (35.0% chance).'), lines.items.join('\n'));
    assert.deepEqual((await run()).addedExtras, [countermeasure, loneWolf]);
    await assertFieldsMatchState(page, 'after swaps, adds and a remove over other tabs\' saves');
  });


  test('a Parent goal action lists what it changes for the run as saved now, and waits for a deck search another tab\'s change starts', async (t) => {
    const [maverick, levelheaded, luckySeven] = ['Maverick ○', 'Levelheaded', 'Lucky Seven'].map(skillId);
    const targets = [['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred', 3]];
    const searching = await fresh(t, sweepState(targets));
    const tab = actions(searching);
    await tab.otherTab({ targets: (await tab.run()).targets.map((x) => x.id === levelheaded ? { ...x, priority: 2 } : x) });
    await searching.getByRole('button', { name: 'Move Maverick ○ above Levelheaded in Parent goal', exact: true }).click();
    await tab.dialog.locator('[data-dialog-message]', { hasText: 'The deck search is running, so the cards may change. Nothing was changed; try again when the search finishes.' }).waitFor();
    await tab.close('[data-dialog-confirm]');
    assert.equal((await tab.run()).targets.find((x) => x.id === maverick).priority, 3, 'a target change from another tab starts a deck search, and the action waits for it');

    const noSearch = sweepState(targets);
    noSearch.run.goal.blueStats = [];
    const page = await fresh(t, noSearch);
    const { listed, run, open, close, apply, otherTab } = actions(page);
    const move = page.getByRole('button', { name: 'Move Maverick ○ above Levelheaded in Parent goal', exact: true });
    let lines = await open(move);
    assert.deepEqual(lines, { title: 'Move Maverick ○ above Levelheaded in Parent goal?', intro: ['With these cards, it changes:'], more: null, note: null, items: [
      'Moves Maverick ○ to just above Levelheaded in Parent goal.',
      'Sets Maverick ○\'s priority to 0 instead of 3.',
      'Lists Maverick ○.',
      'Maverick ○: gets Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 2 (74.0% chance).',
      'Levelheaded: loses Sweep Tosho\'s chain event 2 "Premeditated Mischief", option 1 (35.0% chance).',
      'Lucky Seven: loses Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 1 (74.0% chance).',
    ] });
    await close('[data-dialog-cancel]');
    const before = await run();
    const other = await otherTab({ targets: before.targets.map((x) => x.id === levelheaded ? { ...x, priority: 2 } : x) });
    lines = await open(move);
    assert.equal(lines.title, 'Move Maverick ○ above Lucky Seven in Parent goal?', 'the dialog names the move the latest save gives');
    assert.equal(lines.intro[0], 'The saved run changed since the panel was drawn, so this is worked out for the run as saved now.');
    await close('[data-dialog-cancel]');
    assert.deepEqual(await run(), other, 'Cancel changes nothing');
    await apply(page.getByRole('button', { name: 'Move Maverick ○ above Lucky Seven in Parent goal', exact: true }));
    assert.deepEqual((await run()).targets.map((x) => [x.id, x.priority]), [[levelheaded, 2], [maverick, 0], [luckySeven, 0]], 'Maverick ○ moves just above Lucky Seven at its priority');
    assert.deepEqual(await listed(), ['Maverick ○']);
    await assertFieldsMatchState(page, 'after a Parent goal move');

    await page.evaluate(({ key, saved }) => localStorage.setItem(key, JSON.stringify(saved)), { key: STATE_KEY, saved: sweepState([['Maverick ○', 'required'], ['Levelheaded', 'preferred']]) });
    await page.goto(page.url().split(/[?#]/)[0]);
    await waitForPlan(page);
    lines = await apply(page.getByRole('button', { name: 'Make Levelheaded required', exact: true }));
    assert.deepEqual({ ...lines, items: lines.items.slice(0, 1) }, { title: 'Make Levelheaded required?', intro: ['This gets Levelheaded no new source with these cards.', 'With these cards, it changes:'], more: null,
      note: 'The deck search then runs again for the changed goal and may borrow a different one of your pinned cards.',
      items: ['Makes Levelheaded a required target at 2★+ in Parent goal, at the end of Parent goal\'s required targets.'] }, 'an edit that gets its skill nothing asks first and says so');
    assert.equal(lines.items.length, 2);
    assert.match(lines.items[1], /^The parent goal chance drops from \d+(\.\d+)?% to 0%\.$/, 'with what it does to the goal');
    assert.deepEqual((await run()).targets.map((x) => [x.id, x.role]), [[maverick, 'required'], [levelheaded, 'required']]);
    await assertFieldsMatchState(page, 'after making a target required');

    const unpinned = sweepState([['Maverick ○', 'required']]);
    unpinned.run.pinnedIds = [];
    unpinned.run.goal.blueStats = [];
    await page.evaluate(({ key, saved }) => localStorage.setItem(key, JSON.stringify(saved)), { key: STATE_KEY, saved: unpinned });
    await page.goto(page.url().split(/[?#]/)[0]);
    await waitForPlan(page);
    const slots = () => page.locator('.deck .slot .name').evaluateAll((els) => els.map((el) => { const title = el.querySelector('.title')?.textContent ?? ''; return `${el.textContent.replace(title, '').trim()} ${title}`; }));
    const cardsBefore = await slots();
    lines = await apply(page.locator('[data-action="wl-goal"]').first());
    const deckLine = lines.items.find((x) => x.startsWith('The deck '));
    assert.ok(deckLine, `without blue sparks the page rebuilds the deck from the goal, and the dialog says which cards change:\n${lines.items.join('\n')}`);
    assert.equal(lines.intro.at(-1), 'It changes:');
    const cardsAfter = await slots();
    for (const card of [...cardsAfter.filter((c) => !cardsBefore.includes(c)), ...cardsBefore.filter((c) => !cardsAfter.includes(c))]) assert.ok(deckLine.includes(card), `${deckLine} names ${card}`);
    assert.notDeepEqual(cardsAfter, cardsBefore, 'the cards change as the dialog said');
    await assertFieldsMatchState(page, 'after a Parent goal edit that rebuilds the deck');
  });


  const NOTICE = {
    searching: 'The deck search is running, so the cards may change. Nothing was changed; try again when the search finishes.',
    changed: 'The page changed while this was open, so applying it would no longer change what it listed. Nothing was changed.',
    gone: 'This change no longer applies to the run and deck the page shows now. Nothing was changed.',
  };

  test('Apply saves nothing when the page shows another deck than the dialog described, though another tab restored the saved run', async (t) => {
    const maverick = skillId('Maverick ○'), kitasan = data.cards.find((c) => c.name.endsWith(' Kitasan Black') && c.rarity === 'SSR').id;
    // A legal cached recommendation with Sweep Tosho for a run without pins: the pinned search's deck, saved for that run.
    const cached = await state(await fresh(t, sweepState([])));
    assert.ok(cached.recommendation?.selection.some((e) => e.id === 20023), 'the cached deck has Sweep Tosho');
    cached.run.pinnedIds = [];
    cached.recommendation.key = planningKey(cached.run, cached.settings, cached.inventory);
    for (const pending of [true, false]) {
      const page = await fresh(t, cached, { settle: false });
      await page.locator('.deck .slot .name', { hasText: 'Sweep Tosho' }).waitFor();
      assert.equal(await page.locator('[data-plan-pending]').count(), 0, 'the cached deck is shown without a search');
      const { dialog, dialogName, open, close, run } = actions(page);
      const lines = await open(page.locator(`[data-wl-pool] [data-action="wl-add"][data-id="${maverick}"]`));
      assert.equal(lines.title, 'Add Maverick ○ to the list?');
      if (pending) await holdSearchNow(page);
      // Another tab pins the deck with Kitasan Black in Sweep Tosho's place, then restores the pins it had.
      const other = await page.context().newPage();
      await other.goto(new URL('/src/style.css', page.url()).href);
      await other.evaluate(({ key, kitasan }) => {
        const s = JSON.parse(localStorage.getItem(key));
        delete s.recommendation;
        s.run.pinnedIds = [...s.run.pinnedIds, kitasan];
        localStorage.setItem(key, JSON.stringify(s));
        s.run.pinnedIds = [];
        localStorage.setItem(key, JSON.stringify(s));
      }, { key: STATE_KEY, kitasan });
      await other.close();
      await page.locator('.deck .slot .name', { hasText: 'Kitasan Black' }).waitFor();
      if (!pending) await waitForPlan(page);
      await dialog.locator('[data-dialog-confirm]').click();
      const notice = dialog.locator('[data-dialog-message]');
      await notice.waitFor();
      // Once the search finishes, the deck it finds may no longer offer the add at all.
      assert.ok((pending ? [NOTICE.searching] : [NOTICE.changed, NOTICE.gone]).includes(await notice.innerText()), `with the replacement search ${pending ? 'running' : 'finished'}, Apply refuses: ${await notice.innerText()}`);
      assert.equal(await dialogName(), await notice.innerText(), 'the notice is named by its message');
      await close('[data-dialog-confirm]');
      assert.deepEqual((await run()).addedExtras, [], 'nothing is saved');
    }
  });


  test('with six pinned cards a Parent goal edit says a deck search follows, which may borrow another of them', async (t) => {
    const saved = sweepState([['Maverick ○', 'required']]);
    saved.inventory[20023] = 0;
    saved.inventory[30137] = 0;
    saved.run.goal.blueStats = ['speed'];
    const page = await fresh(t, saved);
    const { act, run } = actions(page);
    const label = 'Add Lucky Seven as a required target';
    const lines = await act(page.getByRole('button', { name: label, exact: true }), label);
    assert.equal(lines?.note, 'The deck search then runs again for the changed goal and may borrow a different one of your pinned cards.', 'a search runs after Apply, and the dialog says so');
    await waitForPlan(page);
    assert.deepEqual((await run()).targets.map((x) => [x.id, x.role]), [[skillId('Maverick ○'), 'required'], [skillId('Lucky Seven'), 'required']]);
    await assertFieldsMatchState(page, 'after a Parent goal edit on six pinned cards');
  });


  test('with six pins and only one of them to borrow, a Parent goal edit does not say the search may borrow another', async (t) => {
    const saved = sweepState([['Maverick ○', 'required']]);
    saved.inventory[30137] = null;
    saved.run.goal.blueStats = ['speed'];
    const page = await fresh(t, saved);
    const label = 'Add Lucky Seven as a required target';
    const lines = await actions(page).act(page.getByRole('button', { name: label, exact: true }), label);
    assert.ok(lines, 'it asks first, since Lucky Seven gains nothing');
    assert.equal(lines.note, null, 'Progenitors and Guides is the only unowned pin, so it is the one borrow and the search cannot choose another');
  });


  test('Target coverage shows no 0% source, as the dialog counts none, so a move that drops one changes no row it does not list', async (t) => {
    const saved = sweepState([['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred', 3]]);
    saved.settings.chainRatesSR = saved.settings.chainRatesSR.map(() => 0);
    saved.run.goal.blueStats = [];
    const page = await fresh(t, saved);
    await openDetails(page);
    const rows = async () => (await coverage(page, 'Lucky Seven').locator('[data-source]').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
    const before = await rows();
    assert.ok(!before.some((x) => / 0% /.test(x)), `Sweep Tosho's chain events, at no reach, are not shown as 0% sources:\n${before.join('\n')}`);
    const label = 'Move Maverick ○ above Levelheaded in Parent goal';
    const lines = await actions(page).act(page.getByRole('button', { name: label, exact: true }), label);
    assert.ok(!lines?.items.some((x) => x.startsWith('Lucky Seven: ')), 'the dialog lists no change to Lucky Seven');
    assert.deepEqual(await rows(), before, 'and Target coverage shows Lucky Seven\'s sources as before');
    assert.equal(await coverage(page, 'Levelheaded').locator('.src-list').innerText(), 'every source in the deck is at 0%', 'a target whose sources are all at 0% says so, not that the deck has none');
  });


  test('Apply writes its edit to the save it checked, so a save another tab writes during Apply is kept and nothing is applied', async (t) => {
    const [maverick, levelheaded, luckySeven] = ['Maverick ○', 'Levelheaded', 'Lucky Seven'].map(skillId);
    const saved = sweepState([['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred', 3]]);
    saved.run.goal.blueStats = [];
    const page = await fresh(t, saved);
    const { dialog, open, close, run } = actions(page);
    await open(page.getByRole('button', { name: 'Move Maverick ○ above Levelheaded in Parent goal', exact: true }));
    // Another tab saves Levelheaded at priority 2 right after Apply's first read of the save.
    await dialog.locator('[data-dialog-confirm]').evaluate((button, { key, levelheaded }) => {
      button.addEventListener('click', () => {
        const get = Storage.prototype.getItem;
        Storage.prototype.getItem = function (k) {
          const value = get.call(this, k);
          if (k !== key) return value;
          Storage.prototype.getItem = get;
          const s = JSON.parse(value);
          s.run.targets = s.run.targets.map((x) => x.id === levelheaded ? { ...x, priority: 2 } : x);
          this.setItem(key, JSON.stringify(s));
          return value;
        };
      }, { capture: true, once: true });
    }, { key: STATE_KEY, levelheaded });
    await dialog.locator('[data-dialog-confirm]').click();
    await dialog.locator('[data-dialog-message]', { hasText: 'The page changed while this was open, so applying it would no longer change what it listed. Nothing was changed.' }).waitFor();
    await close('[data-dialog-confirm]');
    assert.deepEqual((await run()).targets.map((x) => [x.id, x.priority]), [[levelheaded, 2], [luckySeven, 0], [maverick, 3]], 'the other tab\'s save stays as it wrote it');
    assert.equal(await page.locator(`[data-action="select-target"][data-id="${levelheaded}"] .sub-note`).innerText(), 'P2', 'and Parent goal shows it');
  });


  test('a scenario event has one name in the dialog and in the skill tooltip', async (t) => {
    const page = await fresh(t, sweepState([]));
    const add = page.locator(`[data-wl-pool] [data-action="wl-add"][data-id="${skillId('Wisdom of the Sea')}"]`);
    const lines = await actions(page).act(add, await add.getAttribute('aria-label'));
    assert.ok(lines?.items.some((line) => line.startsWith('Wisdom of the Sea: gets Grandmasters\' goddess choice (run completion), option 2 (')), lines?.items.join('\n'));
    await page.locator('.wishlist .wl-name', { hasText: 'Wisdom of the Sea' }).focus();
    await page.waitForSelector('#tooltip.show.rich');
    assert.deepEqual(await page.locator('#tooltip .tt-head b, #tooltip .tt-head .tt-k').allInnerTexts(), ['Grandmasters', 'Scenario']);
    assert.deepEqual(await page.locator('#tooltip .tt-ev').allInnerTexts(), ['Goddess choice (run completion), option 2'], 'the tooltip names the event under the scenario as the dialog names it');
  });


  test('the dialog names each source with the event, option and chance the card data gives it, as Target coverage and the skill tooltip show it', async (t) => {
    const saved = sweepState([['Maverick ○', 'required'], ['Lucky Seven', 'preferred']]);
    saved.run.pinnedIds = [];
    saved.run.goal.blueStats = [];
    const { settings } = saved;
    // Rewards stated from the card data and the saved settings, without the planner's source code.
    const event = (cardId, kind, index) => data.cards.find((c) => c.id === cardId)[kind].find((e) => e.index === index);
    const share = (choice, skill) => choice.outcomes.filter((o) => o.some((r) => r.t === 'sk' && r.d === skillId(skill))).length / choice.outcomes.length;
    const goesOn = (choice) => choice.outcomes.filter((o) => !o.some((r) => r.t === 'ee')).length / choice.outcomes.length;
    const fuku = { id: 30078, owner: '[Touching Sleeves Is Good Luck! ♪] Matikanefukukitaru', char: 'Matikanefukukitaru' };
    const progenitors = { id: 30137, owner: '[Chasing Eternal Glory] Progenitors and Guides', char: 'Progenitors and Guides' };
    // Matikanefukukitaru's third chain event follows the first option of the first two, each of which ends the chain on its outcome with the end-chain reward.
    const joyReach = settings.chainRatesSSR[2] * goesOn(event(fuku.id, 'chainEvents', 1).choices[0]) * goesOn(event(fuku.id, 'chainEvents', 2).choices[0]);
    const joyEvent = event(fuku.id, 'chainEvents', 3), magicEvent = event(progenitors.id, 'recreationEvents', 2);
    const joy = joyEvent.choices[0], magic = magicEvent.choices[0];
    /** The first option's name, which an event without a choice of options does not have. */
    const first = (e) => e.choices.length > 1 ? 1 : null;
    const rewards = [
      { skill: 'Super Lucky Seven', card: fuku, event: 'Chain event 3 "Finding Miraculous Joy!"', option: first(joyEvent), chance: joyReach * share(joy, 'Super Lucky Seven'), change: 'loses', where: 'items', covered: 'Lucky Seven' },
      { skill: 'Lucky Seven', card: fuku, event: 'Chain event 3 "Finding Miraculous Joy!"', option: first(joyEvent), chance: joyReach * share(joy, 'Lucky Seven'), change: 'loses', where: 'items', covered: 'Lucky Seven' },
      { skill: 'Countermeasure', card: progenitors, event: 'Member outing 2 "Almost like Magic"', option: first(magicEvent), chance: settings.groupOutingRate * share(magic, 'Countermeasure'), change: 'gets', where: 'items', covered: 'Countermeasure' },
      { skill: 'Productive Plan', card: progenitors, event: 'Member outing 2 "Almost like Magic"', option: first(magicEvent), chance: settings.groupOutingRate * share(magic, 'Productive Plan'), change: 'gets', where: 'more', covered: null },
    ];
    assert.ok(rewards.every((r) => r.chance > 0), 'every stated reward is reachable');

    const page = await fresh(t, saved);
    await openDetails(page);
    const { act, listed } = actions(page);
    /** Target coverage's source lines in the row for target `skill`, as text. */
    const coverageLines = async (skill) => {
      const row = coverage(page, skill);
      return await row.count() ? (await row.locator('[data-source]').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim()) : [];
    };
    const placeOf = (r) => `${r.event}${r.option ? `, option ${r.option}` : ''}`;
    const coverageLine = (r, lines) => lines.find((x) => x.startsWith(`${r.card.owner} ${r.skill} `) && x.includes(` ${placeOf(r)}`));
    const chanceIn = (line) => line.match(/ ([<>]?\d+(?:\.\d+)?%) /)[1];
    const before = new Map(await Promise.all(rewards.filter((r) => r.covered).map(async (r) => [r.skill, coverageLine(r, await coverageLines(r.covered))])));
    for (const r of rewards.filter((r) => r.change === 'loses')) assert.ok(before.get(r.skill), `Target coverage shows ${r.skill} from ${r.card.char}'s ${r.event.toLowerCase()} before`);
    assert.ok(!(await listed()).includes('Super Lucky Seven') && !(await listed()).some((x) => x.startsWith('Productive Plan')), 'neither Super Lucky Seven nor Productive Plan is in the list');

    // Countermeasure's tooltip names the event listing it steers, Aston Machan's first chain event, as the card data names it.
    const aston = { id: 20055, char: 'Aston Machan' }, seeOff = event(aston.id, 'chainEvents', 1);
    const steered = { event: `Chain event 1 "${seeOff.name}"`, option: seeOff.choices.findIndex((c) => share(c, 'Countermeasure') > 0) + 1 };
    assert.ok(seeOff.choices.length > 1 && steered.option > 0, 'the event offers Countermeasure on one of its options');
    const steeredTip = async (when) => {
      await page.locator(`[data-rich="wl:${skillId('Countermeasure')}"]`).first().focus();
      await page.waitForSelector('#tooltip.show.rich');
      assert.deepEqual((await page.locator('#tooltip .tt-head b').allInnerTexts()).map((x) => x.trim()), [aston.char], `the tooltip heads the event with its card ${when}`);
      assert.deepEqual(await page.locator('#tooltip .tt-ev').allInnerTexts(), [placeOf(steered)], `the tooltip names the event and option as Target coverage would ${when}`);
      await page.keyboard.press('Escape');
    };
    await steeredTip('before Apply');

    const label = 'Add Countermeasure as a required target';
    const lines = await act(page.getByRole('button', { name: label, exact: true }), label);
    assert.ok(lines?.more, 'the cards change, so the other skills are counted under Show all');
    for (const r of rewards) {
      const shown = (r.where === 'items' ? lines.items : lines.more.items).find((x) => x.startsWith(`${r.skill}: `));
      const place = `${r.card.char}'s ${placeOf(r).charAt(0).toLowerCase()}${placeOf(r).slice(1)}`;
      const m = shown?.match(new RegExp(`${r.change} (?:[^;]*?, and |[^;]*?, |[^;]*? and )?${place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(([^)]+) chance\\)`));
      assert.ok(m, `${r.skill}'s line ${r.where === 'items' ? 'above' : 'under'} Show all says it ${r.change} ${place}:\n${shown ?? [...lines.items, ...lines.more.items].join('\n')}`);
      assert.ok(shownAs(r.chance, m[1]), `${r.skill}: ${m[1]} is ${(r.chance * 100).toFixed(3)}% as the page writes it`);
      const after = r.covered && coverageLine(r, await coverageLines(r.covered));
      const page = r.change === 'loses' ? before.get(r.skill) : after;
      if (r.covered) assert.equal(chanceIn(page), m[1], `${r.skill}: Target coverage shows the chance the dialog quotes`);
      if (r.covered) assert.equal(!!after, r.change === 'gets', `${r.skill}: Target coverage ${r.change === 'gets' ? 'shows' : 'no longer shows'} the source after Apply`);
    }

    await steeredTip('after Apply');

    // A scenario reward: the goddess choice's second option hints Wisdom of the Sea, at the scenario pick rate.
    const sea = { skill: 'Wisdom of the Sea', event: 'Goddess choice (run completion)', option: 2, chance: settings.scenarioPickRate };
    const add = page.locator(`[data-wl-pool] [data-action="wl-add"][data-id="${skillId(sea.skill)}"]`);
    const seaLines = await act(add, await add.getAttribute('aria-label'));
    const seaLine = seaLines?.items.find((x) => x.startsWith(`${sea.skill}: `))?.match(/^.+?: gets Grandmasters' goddess choice \(run completion\), option 2 \(([^)]+) chance\)\.$/);
    assert.ok(seaLine && shownAs(sea.chance, seaLine[1]), seaLines?.items.join('\n'));
    await page.locator('.wishlist .wl-name', { hasText: sea.skill }).focus();
    await page.waitForSelector('#tooltip.show.rich');
    assert.deepEqual(await page.locator('#tooltip .tt-head b, #tooltip .tt-head .tt-k').allInnerTexts(), ['Grandmasters', 'Scenario']);
    assert.deepEqual(await page.locator('#tooltip .tt-ev').allInnerTexts(), [`${sea.event}, option ${sea.option}`], 'the tooltip names the event and option the dialog named');
  });


  test('every prioritized skills action shows before applying what the page shows right after it', async (t) => {
    const unpinned = sweepState([['Maverick ○', 'required'], ['Levelheaded', 'preferred']], ['Corner Recovery ○']);
    unpinned.run.pinnedIds = [];
    unpinned.run.goal.blueStats = [];
    let direct = 0;
    for (const saved of [sweepState([['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred', 3]], ['Corner Recovery ○', 'Lone Wolf']), unpinned]) {
      const page = await fresh(t, saved);
      const buttons = '[data-action="wl-add"]:not([disabled]), [data-action="wl-remove"]:not([disabled]), [data-action="wl-swap"]:not([disabled]), [data-action="wl-goal"]:not([disabled])';
      const labels = [...new Set(await page.locator(buttons).evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))))];
      assert.ok(labels.length >= 5, `the setup offers actions: ${labels.join('; ')}`);
      const ways = { dialog: 0, direct: 0 };
      for (const label of labels) {
        await page.evaluate(({ key, saved }) => localStorage.setItem(key, JSON.stringify(saved)), { key: STATE_KEY, saved });
        await page.goto(page.url().split(/[?#]/)[0]);
        await waitForPlan(page);
        const lines = await actions(page).act(page.locator(`[aria-label="${label.replace(/"/g, '\\"')}"]`).first(), label);
        ways[lines ? 'dialog' : 'direct']++;
      }
      assert.ok(ways.dialog > 0, `some actions ask first (${JSON.stringify(ways)})`);
      direct += ways.direct;
    }
    assert.ok(direct > 0, 'some actions apply at once');
  });


  test('a long dialog lists every other skill under Show all, by touch and keyboard at 390 px, with its buttons in reach', async (t) => {
    const saved = sweepState([['Maverick ○', 'required']]);
    saved.run.pinnedIds = [];
    saved.run.goal.blueStats = [];
    const page = await fresh(t, saved, { touch: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await settled(page);
    const { dialog, read, close, run } = actions(page);
    const start = await run();
    await page.getByRole('button', { name: 'Add Meticulous Measures as a required target', exact: true }).tap();
    await dialog.waitFor();
    const lines = await read();
    assert.match(lines.more?.line ?? '', /^\d+ other skills gain or lose hints or events\.$/);
    assert.ok(lines.more.items.includes('Firm Conditions ○: loses hints from Winning Ticket [Full-Blown Tantrum] (27.3% chance).'), lines.more.items.join('\n'));
    const toggle = dialog.locator('[data-dialog-show-all]'), all = dialog.locator('[data-dialog-all]');
    assert.equal(await toggle.innerText(), 'Show all');
    assert.equal(await all.isVisible(), false, 'short by default');
    await toggle.tap();
    assert.equal(await all.isVisible(), true, 'a tap opens the full list');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await all.locator('li').count(), lines.more.items.length);
    assert.ok(await dialog.evaluate((el) => el.scrollHeight > el.clientHeight), 'the long list scrolls inside the dialog');
    await dialog.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const apply = await dialog.locator('[data-dialog-confirm]').boundingBox(), box = await dialog.boundingBox();
    assert.ok(apply.y >= box.y && apply.y + apply.height <= box.y + box.height && apply.y + apply.height <= 844, 'Apply stays in reach at the bottom');
    await dialog.evaluate((el) => { el.scrollTop = 0; });
    const top = await dialog.locator('[data-dialog-confirm]').boundingBox();
    assert.ok(top.y + top.height <= box.y + box.height, 'and at the top, since the buttons stick to the bottom');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal scroll at 390 px');
    await toggle.tap();
    assert.equal(await all.isVisible(), false, 'a second tap closes it');
    await dialog.locator('[data-dialog-confirm]').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await toggle.evaluate((el) => el === document.activeElement), true, 'the toggle is in the keyboard order before the buttons');
    await page.keyboard.press('Enter');
    assert.equal(await all.isVisible(), true, 'Enter opens it');
    assert.equal(await dialog.getByRole('button', { name: 'Show fewer' }).count(), 1);
    await page.keyboard.press('Space');
    assert.equal(await all.isVisible(), false, 'Space closes it');
    await close('[data-dialog-cancel]');
    assert.deepEqual(await run(), start, 'Cancel changes nothing');
  });


  test('on a touch phone an applied action keeps the panel in place and focuses its skill', async (t) => {
    const page = await fresh(t, sweepState([['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred', 3]]), { touch: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await settled(page);
    const { dialog } = actions(page);
    const section = page.locator('section').filter({ has: page.locator('[data-wl-pool]') });
    const top = () => section.evaluate((el) => el.getBoundingClientRect().top);
    async function tapAndApply(locator) {
      await locator.scrollIntoViewIfNeeded();
      const before = await top();
      await locator.tap();
      if (await dialog.count()) await dialog.locator('[data-dialog-confirm]').tap();
      await dialog.waitFor({ state: 'detached' });
      const after = await top();
      assert.ok(Math.abs(after - before) <= 2, `the panel stays where it was on screen (${before} then ${after})`);
      await waitForPlan(page);
      await settled(page);
      assert.equal(await page.evaluate(() => { const r = document.activeElement?.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= innerHeight; }), true, 'the focused skill stays on screen once the plan settles');
    }
    const tipShown = () => page.locator('#tooltip').evaluate((el) => el.classList.contains('show'));
    await tapAndApply(page.getByRole('button', { name: 'Move Maverick ○ above Levelheaded in Parent goal', exact: true }));
    assert.equal(await page.evaluate(() => document.activeElement?.matches('li[data-wl-key]') && document.activeElement.querySelector('.wl-name')?.textContent), 'Maverick ○', 'focus moves to the moved skill\'s row');
    assert.equal(await tipShown(), false, 'without opening its tooltip');
    await tapAndApply(page.locator(`[data-wl-pool] [data-action="wl-add"][data-id="${skillId('Subdued Late Surgers')}"]`));
    assert.equal(await page.evaluate(() => document.activeElement?.closest('li[data-wl-key]')?.querySelector('.wl-name')?.textContent), 'Subdued Late Surgers', 'an add that applies at once focuses the added skill');
    assert.equal(await tipShown(), false);
    await assertFieldsMatchState(page, 'after touch actions at 390 px');
  });


  test('a targeted skill that loses its event warns until dismissed and opens the not-listed table; skill tips pin with a close button', async (t) => {
    const saved = defaultState(data, OUR_GRAND_CONCERT);
    saved.inventory = Object.fromEntries(data.cards.map((card) => [card.id, 4]));
    saved.run.traineeCardId = 100101;
    saved.run.targets = [{ id: 200432, role: 'preferred', stars: 2, priority: 0 }, { id: 200712, role: 'preferred', stars: 2, priority: 1 }];
    const page = await fresh(t, saved);
    const warning = page.locator('[data-wl-warning="lost"]');
    // The warning names the form the list would buy: Rosy Outlook, or a form of it such as "Trackblazer (for Rosy Outlook)".
    // Whether the skill keeps another source depends on the suggested deck.
    assert.match(await warning.innerText(), /Rosy Outlook\)? (gets only hints, because|loses) .*Moving Rosy Outlook to just above Focus in Parent goal is offered under (Concentration \(for )?Focus/);
    assert.equal(await page.locator('[data-wl-unlisted]').evaluate((el) => el.open), true, 'a warning opens the not-listed table');
    assert.ok(await page.locator('[data-wl-held] .wl-chip', { hasText: 'Rosy Outlook' }).count(), 'the lost targeted skill is an alternative under the one holding its event');
    await warning.locator('[data-action="wl-dismiss"]').click();
    assert.equal(await page.locator('[data-wl-warning]').count(), 0, 'dismissing hides the warning');
    const name = page.locator('.wishlist .wl-name').first();
    await name.focus();
    await page.waitForSelector('#tooltip.show.rich');
    assert.ok(await page.locator('#tooltip .tt-head').count(), 'the tip shows the card or event that offers the skill');
    await name.click();
    assert.equal(await page.locator('#tooltip').evaluate((el) => el.classList.contains('pinned')), true, 'clicking the name pins its tip');
    assert.equal(await name.evaluate((el) => el.classList.contains('pinned')), true, 'and marks the name');
    await page.locator('#tooltip .tt-close').click();
    assert.equal(await page.locator('#tooltip').isVisible(), false, 'the close button hides the pinned tip');
    await name.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#tooltip').evaluate((el) => el.classList.contains('pinned') && el.contains(document.activeElement)), true, 'Enter pins the tip and moves focus into it');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#tooltip').isVisible(), false, 'Escape closes the tip');
    assert.equal(await name.evaluate((el) => el === document.activeElement), true, 'and returns focus to the name');
    const chip = page.locator('.wishlist .wl-chip-name').first();
    await chip.dispatchEvent('mouseover');
    assert.equal(await page.locator('#tooltip').isVisible(), false, 'a hover reported under the still pointer once the box is gone opens nothing');
    await chip.hover();
    await page.waitForSelector('#tooltip.show');
    await page.mouse.move(0, 0);
    await page.waitForSelector('#tooltip.show', { state: 'hidden' });
    await name.focus();
    await page.keyboard.press('Enter');
    await page.locator('#tooltip .tt-close').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#tooltip').isVisible(), false, 'the close button closes it from the keyboard too');
    assert.equal(await name.evaluate((el) => el === document.activeElement), true);
    assert.equal(await name.evaluate((el) => getComputedStyle(el).cursor), 'pointer');
    await page.setViewportSize({ width: 1280, height: 240 });
    await name.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await name.click();
    const box = await page.locator('#tooltip').evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: innerHeight }; });
    assert.ok(box.top >= 0 && box.bottom <= box.height, `a tall tip stays inside a short viewport: ${JSON.stringify(box)}`);
    assert.equal(await page.locator('#tooltip .tt-close').isVisible(), true, 'and its close button stays reachable');
    await assertFieldsMatchState(page, 'after dismissing the warning and pinning a skill tip');
  });


  test('ranking pins persist and an unowned pin requests a borrowed card', async (t) => {
    const saved = defaultState(data, OUR_GRAND_CONCERT);
    saved.inventory['30028'] = null;
    saved.ui.showUnowned = true;
    const page = await editor(t, saved);
    const button = page.locator('.ranking-table button[data-action="toggle-card-pin"][data-id="30028"]');
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.ok((await state(page)).run.pinnedIds.includes(30028));
    assert.match(await page.locator('.pin-list .pin-row').filter({ hasText: 'Kitasan Black' }).innerText(), /borrow/);
    assert.match(await page.locator('.deck .slot').filter({ hasText: 'Kitasan Black' }).innerText(), /borrow/);
    await page.reload();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'false');
    assert.ok(!(await state(page)).run.pinnedIds.includes(30028));
    await page.reload();
    assert.equal(await button.getAttribute('aria-pressed'), 'false');
  });


  test('SSR event-rate edits update gold coverage immediately and survive reload unchanged', async (t) => {
    const page = await editor(t);
    await target(page, 'Corner Recovery');
    await pin(page, 'piece of mind');
    await page.click('[data-details="advanced"] > summary');
    await openDetails(page);
    const gold = coverage(page, 'Corner Recovery').locator('td').nth(1);
    assert.notEqual(await gold.innerText(), '100.0%');
    await page.fill('[data-setting-list="chainRatesSSR"]', '1,1,1');
    await page.locator('[data-setting-list="chainRatesSSR"]').press('Tab');
    assert.equal(await gold.innerText(), '100.0%');
    assert.equal(await coverage(page, 'Corner Recovery').locator('td').nth(3).innerText(), '40.0%');
    const before = await coverage(page, 'Corner Recovery').innerText();
    await page.reload();
    await openDetails(page);
    assert.equal(await coverage(page, 'Corner Recovery').innerText(), before);
  });


  test('skill advice includes prerequisite costs and buyable circle upgrades', async (t) => {
    const saved = defaultState(data);
    saved.inventory = Object.fromEntries(data.cards.map((card) => [card.id, 4]));
    const page = await editor(t, saved);
    await trainee(page);
    await pin(page, 'piece of mind');
    // Fine Motion hints Right-Handed ○. A target no deck card can give is not bought, so it would cost nothing.
    await pin(page, 'wave of gratitude');
    await openDetails(page);
    await target(page, 'Swinging Maestro');
    assert.match(await page.locator('div.small').filter({ hasText: /^Worst-case target SP cost:/ }).innerText(), /340 of/);
    await page.click('[data-action="remove-target"]');
    await target(page, 'Right-Handed');
    const row = coverage(page, 'Right-Handed');
    const hint = Number((await row.locator('td').nth(2).innerText()).replace('%', ''));
    const spark = Number((await row.locator('td').nth(3).innerText()).replace('%', ''));
    assert.ok(hint > 0, 'the pinned Fine Motion card hints Right-Handed');
    assert.ok(Math.abs(spark - hint * 0.25) <= 1, `${spark}% must use the circle rate on ${hint}% hint availability`);
    assert.match(await page.locator('div.small').filter({ hasText: /^Worst-case target SP cost:/ }).innerText(), /200 of/);
    assert.equal(await page.locator('.wishlist').getByText('Right-Handed ◎', { exact: true }).count(), 0);
  });


  test('a fresh visit shows a general starting deck without prototype controls or borrow prose', async (t) => {
    const page = await editor(t);
    assert.equal(await page.locator('.deck .slot').count(), 6);
    assert.equal(await page.locator('.deck .slot').filter({ hasText: /Maruzensky|Smart Falcon/ }).count(), 0);
    assert.equal(await page.locator('.deck .tag.borrow').count(), 1, 'the borrowed card still has its badge');
    assert.equal(await page.locator('[data-goal-borrow]').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Search again', exact: true }).count(), 0);
    assert.equal(await page.getByText('Complete the required inputs to search.', { exact: true }).count(), 0);
    assert.equal(await page.inputValue('#trainee-search'), '');
    assert.equal(await page.locator('.target-row').count(), 0);
    await assertFieldsMatchState(page, 'general starting deck');
  });


  test('zero through four owned characters show an incomplete deck, and five restore predictions', async (t) => {
    const saved = defaultState(data);
    saved.settings.inventoryOverrides.R = null;
    const page = await editor(t, saved);
    await trainee(page);
    const cards = [30052, 30028, 30016, 30083, 20009];
    for (let n = 0; n <= 5; n++) {
      const inventory = noCards();
      cards.slice(0, n).forEach((id) => { inventory[id] = 4; });
      await page.setInputFiles('#import-file', inventoryFile(inventory));
      await page.waitForFunction(({ key, n }) => Object.values(JSON.parse(localStorage.getItem(key))?.inventory ?? {}).filter((v) => v !== null).length === n, { key: STATE_KEY, n });
      assert.equal(await predictions(page).count(), n === 5 ? 1 : 0);
      assert.equal(await page.locator('.results-split').count(), n === 5 ? 1 : 0, 'the two-column split appears only with a complete deck');
      const detailsSub = page.locator('section.panel').filter({ has: page.locator('details[data-prediction-details]') }).locator('[data-panel-sub]');
      assert.equal(await detailsSub.innerText(), n === 5 ? 'goal estimate · stat sources · target coverage · deck search' : 'goal estimate · deck search');
      if (n < 5) assert.match(await page.locator('[data-plan-issues]').innerText(), /Incomplete deck/);
      else assert.equal(await page.locator('.deck .slot').count(), 6);
      if (n === 0 || n === 5) {
        await openDetails(page);
        await page.waitForSelector(n === 5 ? '[data-stat-breakdown]' : '[data-details-incomplete]');
        assert.equal(await page.locator('[data-stat-breakdown]').count(), n === 5 ? 1 : 0, 'stat sources need a complete deck');
        assert.equal(await page.locator('[data-details-incomplete]').count(), n === 5 ? 0 : 1, 'an incomplete deck says why the sections are missing');
        await page.click('details[data-prediction-details] > summary');
        await page.waitForSelector('[data-goal-details]', { state: 'detached' });
      }
    }
  });


  test('manual Mile sparks survive unrelated grades, trainee changes, and reload', async (t) => {
    const page = await editor(t);
    await trainee(page);
    await page.selectOption('[data-goal-pink]', 'turf');
    await page.click('[data-action="toggle-pink-sparks"]');
    await assertFieldsMatchState(page, 'after opening pink lineage in Legacy');
    await page.selectOption('[data-pink-lineage="4"]', 'mile');
    assert.equal(await page.inputValue('[data-apt="mile"]'), 'B');
    await assertFieldsMatchState(page, 'after adding manual Mile');
    const spark = (await state(page)).run.pinkLineage[4];
    await page.selectOption('[data-apt="dirt"]', 'F');
    assert.deepEqual((await state(page)).run.pinkLineage[4], spark);
    assert.match(await page.locator('[data-goal-probability]').innerText(), /%/);
    assert.equal(await page.locator('[data-goal-issues]').count(), 0);
    await assertFieldsMatchState(page, 'after the unrelated Dirt edit');
    await page.click('[data-action="clear-trainee"]');
    await trainee(page, 'haru urara');
    await assertFieldsMatchState(page, 'after switching trainee with manual ancestry');
    await page.selectOption('[data-apt="dirt"]', 'A');
    assert.deepEqual((await state(page)).run.pinkLineage[4], spark);
    await assertFieldsMatchState(page, 'after another unrelated grade edit');
    await page.reload();
    assert.equal(await page.inputValue('[data-apt="mile"]'), 'A');
    await assertFieldsMatchState(page, 'after reloading manual ancestry');
  });
});

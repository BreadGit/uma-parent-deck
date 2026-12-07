"""Scenario adjustments to the fitted card model, measured from logged runs whose deck is known.

A run's card rows are compared with the reference rows the stat model is fitted on, so a card counts only
when it has a reference at the limit break it was run at. Card stats are assumed to follow the model's race
scaling; card skill points and the Events skill points are tabulated by race count instead. The Events skill
points also carry the Race Bonus of the decks they were logged with, so the planner can move them to another
deck's. The Events stats are a line in the race count with an offset per training focus, fitted on every run, at
the level of the real runs.
"""
import collections
import json
import pathlib
import numpy as np
from card_effects import passives

ROOT = pathlib.Path(__file__).resolve().parent.parent
RUN_FILES = ['docs/umamusume/grandmasters-calibration-runs.json', 'docs/umamusume/grandmasters-independent-training-runs.json']
REAL_RUN_FILE = 'docs/umamusume/grandmasters-real-runs.json'
BASE_FOCUS = 'balanced'
MIN_FOCUS_RUNS = 2
PUBLIC_ROWS = 'docs/umamusume/fujikiseki-scenarios-2026-12-03/cards.json'
PUBLIC_VIEW = {5: 'grand-masters'}
FITTED_NO_PAL_VIEW = 'our-grand-concert-no-pal'
INPUT_FILES = [*RUN_FILES, REAL_RUN_FILE, PUBLIC_ROWS, 'analysis/scenario_calibration.py']
STATS = ['speed', 'stamina', 'power', 'guts', 'wit']
RACE_BONUS = 15


def mean(values):
    values = list(values)
    return sum(values) / len(values)


def race_scale(races, total_turns, reference):
    return (total_turns - races) / (total_turns - reference)


def interpolate(table, races):
    """Linear between the two measured race counts around `races`, extended from the outermost pair beyond them."""
    counts = sorted(table)
    if len(counts) == 1:
        return table[counts[0]]
    i = 1
    while i < len(counts) - 1 and counts[i] < races:
        i += 1
    low, high = counts[i - 1], counts[i]
    return table[low] + (table[high] - table[low]) * (races - low) / (high - low)


def deck_race_bonus(deck, card_by_id):
    """Race Bonus in percent of a deck given as (card id, limit break) pairs, at each limit break's level cap."""
    return sum(passives(card_by_id[card_id], lb, 0)[RACE_BONUS] for card_id, lb in deck)


def event_sp_race_bonus(event_sp, reference):
    """
    Events skill points a race earns before Race Bonus, from the rise between the two highest measured race counts
    with each count's races weighted by 1 + its decks' Race Bonus. The whole rise is taken as race rewards.
    """
    low, high = sorted(event_sp)[-2:]
    weight = lambda races: races * (1 + reference[races] / 100)
    return dict(perRace=(event_sp[high] - event_sp[low]) / (weight(high) - weight(low)),
                reference={str(races): reference[races] for races in sorted(event_sp)})


def load_runs(root=ROOT):
    """Every logged run as one flat record: scenario, races, deck rows with limit breaks, and the Events row."""
    runs = []
    for name in RUN_FILES:
        doc = json.loads((root / name).read_text())
        shared = doc['shared']
        deck_lb = {c['id']: c['lb'] for c in [*shared.get('fixedDeck', []), *shared.get('ownDeck', [])] if 'lb' in c}
        if 'lb' in shared.get('borrowed', {}):
            deck_lb[shared['borrowed']['id']] = shared['borrowed']['lb']
        for run in doc['runs']:
            lbs = dict(deck_lb)
            if 'fifthCard' in run:
                lbs[run['fifthCard']['id']] = run['fifthCard']['lb']
            runs.append(dict(id=run['id'], scenarioId=run.get('scenarioId', shared.get('scenarioId')), races=run['races'],
                             traineeCardId=shared['traineeCardId'], lowerGradeRaces=shared.get('lowerGradeRaces', False),
                             cards=[dict(id=c['id'], lb=lbs.get(c['id']), stats=c['stats'], sp=c['sp']) for c in run['cards']],
                             events=run['events']))
    return runs


def load_event_runs(root=ROOT):
    """
    Every logged run's Events stats with its scenario, race count, training focus and whether it is a real run, from
    the calibration, 53-race and real-run records. A run without a recorded focus counts as Balanced.
    """
    runs = []
    for name in [*RUN_FILES, REAL_RUN_FILE]:
        doc = json.loads((root / name).read_text())
        shared = doc.get('shared', {})
        for run in doc['runs']:
            runs.append(dict(id=run['id'], scenarioId=run.get('scenarioId', shared.get('scenarioId')), races=run['races'],
                             focus=run.get('focus', shared.get('focus', BASE_FOCUS)).lower(), stats=run['events']['stats'],
                             real=name == REAL_RUN_FILE))
    return runs


def fit_event_stats(runs, scenario_id):
    """
    The Events stats by race count R and focus f, fitted per stat by least squares over the scenario's runs:
    intercept + perRace * R + focus[f], with focus[balanced] = 0. When both real and calibration runs are logged,
    the calibration runs carry a level of their own (`calibrationLevel`), so the intercept is the real runs' level and
    the focus offsets come from contrasts the real runs show; without real runs under the Balanced focus the two cannot
    be told apart, and every run shares one level. A focus logged in fewer than MIN_FOCUS_RUNS runs gets no
    offset and its runs stay out of the fit (`leftOut`). R is held to the range of the fitted runs' race counts.
    """
    runs = [r for r in runs if r['scenarioId'] == scenario_id]
    counts = {f: sum(r['focus'] == f for r in runs) for f in {r['focus'] for r in runs}}
    left_out = sorted(r['id'] for r in runs if counts[r['focus']] < MIN_FOCUS_RUNS)
    runs = [r for r in runs if counts[r['focus']] >= MIN_FOCUS_RUNS]
    focuses = sorted({r['focus'] for r in runs} - {BASE_FOCUS})
    if not any(r['focus'] == BASE_FOCUS for r in runs) or len({r['races'] for r in runs}) < 2:
        raise ValueError(f'scenario {scenario_id} needs Balanced runs and two race counts to fit the Events stats')
    design = lambda levels: np.array([[1, r['races'], *[r['focus'] == f for f in focuses], *([not r['real']] if levels else [])] for r in runs], float)
    X = design(True)
    two_levels = len({r['real'] for r in runs}) == 2 and np.linalg.matrix_rank(X) == X.shape[1]
    X = design(two_levels)
    Y = np.array([r['stats'] for r in runs], float)
    coef, *_ = np.linalg.lstsq(X, Y, rcond=None)
    races = [r['races'] for r in runs]
    return dict(races=[min(races), max(races)], intercept=coef[0].tolist(), perRace=coef[1].tolist(),
                focus={BASE_FOCUS: [0.0] * len(STATS), **{f: coef[2 + i].tolist() for i, f in enumerate(focuses)}},
                runs={f: counts[f] for f in [BASE_FOCUS, *focuses]}, realRuns=sum(r['real'] for r in runs),
                calibrationLevel=coef[-1].tolist() if two_levels else [0.0] * len(STATS), minFocusRuns=MIN_FOCUS_RUNS, leftOut=left_out)


def event_stats_at(fit, races, focus):
    """The fitted Events stats at a race count under a focus the fit has."""
    held = min(max(races, fit['races'][0]), fit['races'][1])
    return [max(0.0, a + b * held + d) for a, b, d in zip(fit['intercept'], fit['perRace'], fit['focus'][focus])]


def calibrate(runs, scenario_id, link_card_ids, references, total_turns, reference_races, race_bonus, public_rows=()):
    """
    references: {(cardId, lb): (stats, sp)} at `reference_races` with the fitted scenario's linked card in the deck.
    race_bonus: a run's deck Race Bonus in percent. public_rows:
    published medians of the linked card in this scenario, as dicts with cardId, lb, runs, stats, sp and races.
    Events skill points come only from runs whose agenda has no race below G1.
    """
    runs = [r for r in runs if r['scenarioId'] == scenario_id]
    linked = lambda run: any(c['id'] in link_card_ids for c in run['cards'])
    scale = lambda races: race_scale(races, total_turns, reference_races)

    def against_reference(run):
        rows = [(c, references[(c['id'], c['lb'])]) for c in run['cards'] if (c['id'], c['lb']) in references]
        if not rows:
            return None
        return (sum(sum(c['stats']) for c, _ in rows) / sum(sum(ref[0]) for _, ref in rows),
                sum(c['sp'] for c, _ in rows) / sum(ref[1] for _, ref in rows))

    measured = {r['id']: against_reference(r) for r in runs}
    with_link = [r for r in runs if linked(r) and measured[r['id']]]
    without_link = [r for r in runs if not linked(r) and measured[r['id']]]
    if not with_link:
        raise ValueError(f'scenario {scenario_id} has no run with its linked card and a referenced card')

    card_stats = mean(measured[r['id']][0] / scale(r['races']) for r in with_link)
    card_sp = {races: mean(measured[r['id']][1] for r in with_link if r['races'] == races)
               for races in sorted({r['races'] for r in with_link})}

    # A deck without the linked card is compared with a deck that has it at the same race count.
    unlinked = None
    paired = [r for r in without_link if r['races'] in card_sp]
    if paired:
        unlinked = dict(stats=mean(measured[r['id']][0] / (card_stats * scale(r['races'])) for r in paired),
                        sp=mean(measured[r['id']][1] / card_sp[r['races']] for r in paired),
                        runs=len(paired))
        # Race counts only unlinked decks reached still anchor the skill point table.
        for races in sorted({r['races'] for r in without_link} - set(card_sp)):
            card_sp[races] = mean(measured[r['id']][1] for r in without_link if r['races'] == races) / unlinked['sp']

    g1_by_races = collections.defaultdict(list)
    for r in runs:
        if not r['lowerGradeRaces']:
            g1_by_races[r['races']].append(r)
    event_sp = {races: mean(r['events']['sp'] for r in rows) for races, rows in sorted(g1_by_races.items())}
    sp_race_bonus = event_sp_race_bonus(event_sp, {races: mean(race_bonus(r) for r in rows) for races, rows in g1_by_races.items()})

    # The linked card has no reference in the fitted scenario, so its own rows are normalized to the reference race count.
    sp_at_reference = interpolate(card_sp, reference_races)
    to_reference = lambda stats, sp, races: ([v / scale(races) for v in stats], sp * sp_at_reference / interpolate(card_sp, races))
    logged = collections.defaultdict(list)
    for r in with_link:
        for c in r['cards']:
            if c['id'] in link_card_ids:
                logged[(c['id'], c['lb'])].append(to_reference(c['stats'], c['sp'], r['races']))
    linked_rows = [dict(cardId=card_id, lb=lb, source='user runs', runs=len(rows),
                        stats=[mean(row[0][i] for row in rows) for i in range(len(STATS))], sp=mean(row[1] for row in rows))
                   for (card_id, lb), rows in sorted(logged.items())]
    for row in public_rows:
        if (row['cardId'], row['lb']) not in logged:
            stats, sp = to_reference(row['stats'], row['sp'], row['races'])
            linked_rows.append(dict(cardId=row['cardId'], lb=row['lb'], source='fujikiseki', runs=row['runs'], stats=stats, sp=sp))

    result = dict(cardStats=card_stats, cardSp={str(k): v for k, v in sorted(card_sp.items())},
                  eventSp={str(k): v for k, v in event_sp.items()},
                  eventSpRaceBonus=sp_race_bonus, linkedCardRows=sorted(linked_rows, key=lambda row: (row['cardId'], row['lb'])),
                  runs=dict(linked=len(with_link), unlinked=len(without_link), events=len(runs)))
    if unlinked:
        result['unlinked'] = unlinked
    return result


def fitted_unlinked(references, total_turns, reference_races, root=ROOT, view=FITTED_NO_PAL_VIEW):
    """
    Share of every card's contribution left in the fitted scenario without its linked card: the published runs
    with no pal card, as the mean over runs of each referenced card row, against the reference rows (which carry
    the linked card) at those runs' race count.
    """
    rows = [r for r in json.loads((root / PUBLIC_ROWS).read_text())['views'][view]['rows']
            if r['lb'].isdigit() and (r['cardId'], int(r['lb'])) in references]
    if not rows:
        raise ValueError(f'the published view {view} has no referenced card row')
    pairs = [(r['mean'], references[(r['cardId'], int(r['lb']))], race_scale(r['mean']['races'], total_turns, reference_races)) for r in rows]
    races = {logged['races'] for logged, _, _ in pairs}
    if len(races) != 1:
        raise ValueError(f'the published view {view} mixes race counts {sorted(races)}')
    return dict(stats=sum(sum(logged[s] for s in STATS) for logged, _, _ in pairs) / sum(sum(ref[0]) * scale for _, ref, scale in pairs),
                sp=sum(logged['sp'] for logged, _, _ in pairs) / sum(ref[1] * scale for _, ref, scale in pairs),
                runs=max(r['runs'] for r in rows), races=races.pop())


def public_link_rows(scenario_id, link_card_ids, root=ROOT):
    """Published per-limit-break medians of the scenario's linked card, logged in that scenario."""
    view = PUBLIC_VIEW.get(scenario_id)
    if not view:
        return []
    rows = json.loads((root / PUBLIC_ROWS).read_text())['views'][view]['rows']
    return [dict(cardId=r['cardId'], lb=int(r['lb']), runs=r['runs'], stats=[r['median'][s] for s in STATS],
                 sp=r['median']['sp'], races=r['median']['races'])
            for r in rows if r['cardId'] in link_card_ids and r['lb'].isdigit()]

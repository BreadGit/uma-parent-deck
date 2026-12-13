"""Scenario adjustments to the fitted card model, measured from logged runs whose deck is known.

Card stats use per-turn rates where available and scaled reference rows elsewhere. Card and Events
skill points are tabulated by race count, with the measured Race Bonus for the Events rows. Events
stats use a line in race count, an offset per training focus and the trainee's event rewards.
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
CARD_TURNS = {5: 76}
PUBLIC_ROWS = 'docs/umamusume/fujikiseki-scenarios-2026-12-03/cards.json'
PUBLIC_VIEW = {5: 'grand-masters'}
FITTED_NO_PAL_VIEW = 'our-grand-concert-no-pal'
INPUT_FILES = [*RUN_FILES, REAL_RUN_FILE, PUBLIC_ROWS, 'data/races.json', 'analysis/scenario_calibration.py']
STATS = ['speed', 'stamina', 'power', 'guts', 'wit']
RACE_BONUS = 15
TRAINEE_EVENT_KINDS = ('story', 'choice')
STAT_REWARDS = {'sp': 'speed', 'st': 'stamina', 'po': 'power', 'gu': 'guts', 'in': 'wit'}
EVERY_STAT_REWARD = '5s'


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


def trainee_event_stats(character, wins=None):
    """Story and choice rewards by default, or only multi-race bonuses earned by a recorded agenda."""
    total = [0.0] * len(STATS)
    for event in character['events']:
        if not event['choices']:
            continue
        if wins is None:
            if event['kind'] not in TRAINEE_EVENT_KINDS:
                continue
        else:
            conditions = event.get('conditions', [])
            if event['kind'] != 'secret' or any(c['type'] not in ('win', 'win_all') for c in conditions):
                continue
            if any(r['t'] in ('sc', 'pl') for outcome in event['choices'][0]['outcomes'] for r in outcome):
                continue
            required = {(r['raceId'], r.get('year')) for c in conditions for r in c['races']}
            if len(required) < 2 or not required.issubset(wins):
                continue
        outcomes = event['choices'][0]['outcomes']
        for outcome in outcomes:
            for reward in outcome:
                stats = STATS if reward['t'] == EVERY_STAT_REWARD else [STAT_REWARDS[reward['t']]] if reward['t'] in STAT_REWARDS else []
                for stat in stats:
                    if event['kind'] == 'choice' and stat != 'power':
                        continue
                    total[STATS.index(stat)] += mean(float(v) for v in reward['v'].split('/')) / len(outcomes)
    return total


def trainee_offset(event_stats, stats):
    """A trainee's event stats on the stats the Events fit takes from them, zero on the others."""
    return [v if s in stats else 0.0 for s, v in zip(STATS, event_stats)]


def load_runs(root=ROOT, include_real=False):
    """Flatten the Training Log records with limit breaks and setup information."""
    runs = []
    files = [*RUN_FILES, REAL_RUN_FILE] if include_real else RUN_FILES
    if include_real:
        characters = {c['cardId']: c for c in json.loads((root / 'data/characters.json').read_text())}
        races = {((r['year'] - 1) * 24 + (r['month'] - 1) * 2 + r['half'] - 1, r['name']): r
                 for r in json.loads((root / 'data/races.json').read_text()) if not r.get('unreleasedEn')}
    for name in files:
        doc = json.loads((root / name).read_text())
        shared = doc.get('shared', {})
        setups = doc.get('setups', {})

        def setup(key):
            entry = setups[key]
            return {**setup(entry['sameAs']), **entry} if 'sameAs' in entry else entry

        for run in doc['runs']:
            config = setup(run['setupId']) if 'setupId' in run else shared
            deck = [*config.get('deck', []), *config.get('fixedDeck', []), *config.get('ownDeck', []),
                    config.get('borrowed', {}), run.get('fifthCard', {})]
            lbs = {c['id']: c['lb'] for c in deck if 'lb' in c}
            race_stats = [0.0] * len(STATS)
            if name == REAL_RUN_FILE:
                losses = {loss['slot'] for loss in run.get('losses', [])}
                won = [races[slot, race] for slot, race in config['agenda'] if slot not in losses and (slot, race) in races]
                wins = {(r['raceId'], year) for r in won for year in (None, r['year'])}
                race_stats = trainee_event_stats(characters[config['traineeCardId']], wins)
            runs.append(dict(raceStats=race_stats, id=run['id'], scenarioId=run.get('scenarioId', shared.get('scenarioId')), races=run['races'],
                             traineeCardId=config['traineeCardId'], lowerGradeRaces=shared.get('lowerGradeRaces', False),
                             setup=run.get('setupId'), real=name == REAL_RUN_FILE,
                             focus=run.get('focus', shared.get('focus', BASE_FOCUS)).lower(), stats=run['events']['stats'],
                             conditions=run.get('conditions', []),
                             cards=[dict(id=c['id'], lb=lbs.get(c['id']), stats=c['stats'], sp=c['sp']) for c in run['cards']],
                             events=run['events']))
    return runs


def load_event_runs(root=ROOT):
    return load_runs(root, include_real=True)


def missed_training_turns(run):
    return int(any(c in ('Skin Outbreak (removed)', 'Migraine (removed)') for c in run.get('conditions', [])))


def card_stat_rates(runs, total_turns):
    """Intersect the rate intervals that produce each integer Training Log entry after flooring."""
    rows = collections.defaultdict(list)
    for run in runs:
        turns = total_turns - run['races'] - missed_training_turns(run)
        if turns <= 0:
            raise ValueError(f"{run['id']}: no training turns")
        for card in run['cards']:
            if card['lb'] is not None:
                rows[card['id'], card['lb']].append((turns, card['stats']))
    rates = {}
    for (card, lb), samples in sorted(rows.items()):
        if len({turns for turns, _ in samples}) < 2:
            continue
        bounds = [(max(stats[i] / turns for turns, stats in samples),
                   min((stats[i] + 1) / turns for turns, stats in samples)) for i in range(len(STATS))]
        if all(low < high for low, high in bounds):
            rates[f'{card}:{lb}'] = [(low + high) / 2 for low, high in bounds]
    return rates


def fit_event_stats(runs, scenario_id, trainee_events=None, trainee_stats=STATS):
    """
    The Events stats by race count R and focus f, fitted by weighted least squares per stat.
    Each run has weight 1 / (card turns - R). The fitted row is
    intercept + perRace * R + focus[f] + the run's trainee offset, with focus[balanced] = 0. trainee_events maps each
    run's trainee card id to `trainee_event_stats`; the offset is those stats on `trainee_stats`, with a coefficient of
    one, and `trainee.withoutTrainee` is the real runs' mean offset. Without trainee_events no stat takes an offset.
    When both real and calibration runs are logged, the calibration runs carry a level of their own
    (`calibrationLevel`), so the intercept is the real runs' level and the focus offsets come from contrasts the real
    runs show; without real runs under the Balanced focus the two cannot be told apart, and every run shares one level.
    A focus logged in fewer than MIN_FOCUS_RUNS runs gets no offset and its runs stay out of the fit (`leftOut`). R is
    held to the range of the fitted runs' race counts.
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
    stats = tuple(trainee_stats) if trainee_events is not None else ()
    offsets = {cid: trainee_offset(trainee_events[cid], stats) for cid in sorted({r['traineeCardId'] for r in runs})} if stats else {}

    def offset(run):
        if not stats:
            return [0.0] * len(STATS)
        return np.add(offsets[run['traineeCardId']], trainee_offset(run.get('raceStats', [0.0] * len(STATS)), stats))

    Y = np.array([np.subtract(r['stats'], offset(r)) for r in runs], float)
    races = [r['races'] for r in runs]
    training_turns = CARD_TURNS[scenario_id] - np.array(races)
    if np.any(training_turns <= 0):
        raise ValueError(f'scenario {scenario_id} has a run with no training turns')
    scale = np.sqrt(training_turns[:, None])
    coef, *_ = np.linalg.lstsq(X / scale, Y / scale, rcond=None)
    real = [r for r in runs if r['real']] or runs
    return dict(races=[min(races), max(races)], intercept=coef[0].tolist(), perRace=coef[1].tolist(),
                focus={BASE_FOCUS: [0.0] * len(STATS), **{f: coef[2 + i].tolist() for i, f in enumerate(focuses)}},
                runs={f: counts[f] for f in [BASE_FOCUS, *focuses]}, realRuns=sum(r['real'] for r in runs),
                calibrationLevel=coef[-1].tolist() if two_levels else [0.0] * len(STATS), minFocusRuns=MIN_FOCUS_RUNS, leftOut=left_out,
                trainee=dict(stats=list(stats), events={str(cid): v for cid, v in offsets.items()},
                             withoutTrainee=np.mean([offset(r) for r in real], axis=0).tolist()))


def fit_run_stats(runs, scenario_id, link_cards, trainee_events):
    """Scenario inputs fitted with the real runs, including the card rates for linked decks."""
    linked = [r for r in runs if r['scenarioId'] == scenario_id and any(c['id'] in link_cards for c in r['cards'])]
    turns = CARD_TURNS[scenario_id]
    return dict(cardTurns=turns, cardStatRates=card_stat_rates(linked, turns),
                eventStats=fit_event_stats(runs, scenario_id, trainee_events))


def event_stats_at(fit, races, focus, trainee_card_id=None):
    """The fitted Events stats at a race count under a focus the fit has, for one of the fit's trainees or none."""
    held = min(max(races, fit['races'][0]), fit['races'][1])
    own = fit['trainee']['events'][str(trainee_card_id)] if trainee_card_id is not None else fit['trainee']['withoutTrainee']
    return [max(0.0, a + b * held + d + t) for a, b, d, t in zip(fit['intercept'], fit['perRace'], fit['focus'][focus], own)]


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

    card_stats = mean(measured[r['id']][0] / scale(r['races'] + missed_training_turns(r)) for r in with_link)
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
    to_reference = lambda stats, sp, races, missed=0: ([v / scale(races + missed) for v in stats], sp * sp_at_reference / interpolate(card_sp, races))
    logged = collections.defaultdict(list)
    for r in with_link:
        for c in r['cards']:
            if c['id'] in link_card_ids:
                logged[(c['id'], c['lb'])].append(to_reference(c['stats'], c['sp'], r['races'], missed_training_turns(r)))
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

"""Fit the independent-training card stat model and write data/stat-model.json.

Inputs
  data/cards.json                       GameTora card passives per limit break
  docs/umamusume/loopacord-card-data.csv          Loopacord per-card, per-LB card stats (28 G1 races, Grand Concert, Light Hello SSR in deck)
  docs/umamusume/loopacord-independent-training-research.xlsx   run totals used for the event-stat baseline, race scaling, focus modes
  docs/umamusume/fujikiseki-card-table.json       fujikiseki mixed aggregates, retained for inspection but not eligible as known-LB observations
  data/characters.json                  growth rates of the trainees in the Loopacord runs, every trainee's own events

Model (per card, per stat s, at R races and a training focus):
  card[s] = (floor + initial[s] + role[s] * max(0, k_type_role + fitted support-effect contributions)) * raceScale(R)
  where role is 'primary' (s == card type), 'secondary' (facility's second stat) or none,
  raceScale(R) = (T - R) / (T - 28), T fitted from the 28 vs 23 race decks.
Event stats (deck independent), in the fitted scenario: eventBase[s] at R races * (1 + growthEffect * growth[s]/100),
scaled per training focus. In another scenario with logged runs: a line in R per stat with an offset per logged focus
and the trainee's event rewards (scenario_calibration.fit_run_stats), with no growth term.
"""
import json, collections, hashlib
import numpy as np
import openpyxl
from measurement_sources import extract_sources, parse_race_card_blocks, parse_race_runs, parse_focus, LB, require
from card_effects import unique_extras, passives
from card_regression import evaluate, records, fit, neighbor_offsets, EFFECTS, STAT_BASE, SP_BASE
from scenario_calibration import CARD_TURNS, INPUT_FILES as SCENARIO_INPUTS, calibrate, deck_race_bonus, event_sp_race_bonus, event_stats_at, fit_run_stats, fitted_unlinked, load_event_runs, load_runs, public_link_rows, trainee_event_stats

ROOT = __import__('pathlib').Path(__file__).resolve().parent.parent
cards = json.load(open(ROOT / 'data/cards.json'))
chars = json.load(open(ROOT / 'data/characters.json'))
rows, fuji, source_audit = extract_sources(cards, write=True)
source_audit['inputs'] = {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
                        for path in [ROOT / name for name in [
                            'data/cards.json', 'data/characters.json',
                            'docs/umamusume/loopacord-independent-training-research.xlsx',
                            'docs/umamusume/fujikiseki-insights-2026-09-04.html',
                            'analysis/fit_stat_model.py', 'analysis/card_regression.py',
                            'analysis/card_effects.py', 'analysis/measurement_sources.py',
                            'data/scenarios.json', *SCENARIO_INPUTS]]}
STATS = ['speed', 'stamina', 'power', 'guts', 'wit']
SECONDARY = {'speed': ['power'], 'stamina': ['guts'], 'power': ['stamina'], 'guts': ['speed', 'power'], 'wit': ['speed']}
RACES_REF = 28
FITTED_SCENARIO = 3
RACE_SCHEDULE_SAMPLE_DECK = [(30078, 4), (30074, 4), (20031, 4), (20027, 4), (30084, 4), (30052, 4)]
card_by_id = {c['id']: c for c in cards}
# The source has one calibrated LB per row. Mixed Fuji aggregates remain in the
# extracted source files; a median level does not establish a known-LB observation.
observed = [dict(cardId=r['card'], lb=LB[r['lb']], source='loopacord', runs=int(r['runs'].rstrip('+')),
                 wellTested=True, stats=[r[stat] for stat in STATS], sp=r['sp'],
                 sourceRef=r['source_ref'], raceReference=RACES_REF, card=card_by_id[r['card']])
            for r in rows if r['eligible']]
print(f'observations: {len(observed)} eligible of {len(rows)} Loopacord rows; '
      f'{len(fuji)} mixed Fuji aggregates preserved but excluded')

# ---------- grouped evaluation and retained regression inputs ----------
stat_fit, stat_evaluation = evaluate(observed, passives, 'stats')
sp_fit, sp_evaluation = evaluate(observed, passives, 'sp')
assert stat_fit.share == sp_fit.share, 'the app uses one ramp share for both outcomes'
UNIQUE_RAMP_SHARE = stat_fit.share
FLOOR = stat_fit.floor
consts = {key: float(value) for key, value in zip(stat_fit.roles, stat_fit.constants)}
slopes = {key: float(value) for key, value in zip(stat_fit.features, stat_fit.slopes) if key in STAT_BASE}
effect_slopes = {str(EFFECTS[key]): float(value) for key, value in zip(stat_fit.features, stat_fit.slopes)
                 if key not in STAT_BASE and abs(value) > 1e-8}
qualifying = [o for o in observed if o['source'] == 'loopacord' and o['wellTested']]
stat_rows = records(qualifying, passives, UNIQUE_RAMP_SHARE, 'stats')
measured = {o['cardId'] for o in qualifying}
unmeasured = [dict(cardId=c['id'], card=c, lb=lb, stats=[0] * 5) for c in cards
              if c['type'] in ('speed', 'wit') and c['id'] not in measured for lb in range(5)]
targets = records(unmeasured, passives, UNIQUE_RAMP_SHARE, 'stats')
offsets = neighbor_offsets(stat_rows, targets, stat_fit).reshape(-1, 5)
stat_offsets = {f"{o['cardId']}:{o['lb']}": values.round(4).tolist() for o, values in zip(unmeasured, offsets)}
floors = [r['y'] - r['initial'] for r in stat_rows if r['role'] is None]
active = [r for r in stat_rows if r['role'] is not None]
pred = stat_fit.predict(active)
y = np.array([r['y'] for r in active])
rmse = float(np.sqrt(np.mean((pred - y) ** 2)))
r2 = float(1 - np.sum((pred - y) ** 2) / np.sum((y - y.mean()) ** 2))
sp_constants = dict(zip(sp_fit.roles, sp_fit.constants))
sp_slopes = dict(zip(sp_fit.features, sp_fit.slopes))
SP = dict(base=float(sp_constants['other']), wit=float(sp_constants['wit'] - sp_constants['other']),
          friend=float(sp_constants['friend'] - sp_constants['other']), skillPointBonus=float(sp_slopes['spb']),
          effectSlopes={str(EFFECTS[key]): float(value) for key, value in sp_slopes.items()
                        if key not in SP_BASE and abs(value) > 1e-8})
# Sparse pal/group data does not support deploying the broader SP formula there.
# Keep the previous formula as a conservative restriction after model evaluation.
sp_baseline = fit(records(qualifying, passives, UNIQUE_RAMP_SHARE, 'sp'), SP_BASE, UNIQUE_RAMP_SHARE)
sp_baseline_constants = dict(zip(sp_baseline.roles, sp_baseline.constants))
SP['fittedTypes'] = STATS
SP['fallback'] = dict(base=float(sp_baseline_constants['other']),
                      wit=float(sp_baseline_constants['wit'] - sp_baseline_constants['other']),
                      friend=float(sp_baseline_constants['friend'] - sp_baseline_constants['other']),
                      skillPointBonus=float(sp_baseline.slopes[0]))
for target, result in [('stats', stat_evaluation), ('SP', sp_evaluation)]:
    print(f"{target}: held-out RMSE {result['baselineRmse']:.3f} -> {result['expandedRmse']:.3f}; "
          f"retained {result['selectedFeatures']}, ridge {result['alpha']}")
print(f'floor {FLOOR}; in-sample stat RMSE {rmse:.3f}; shared unique ramp {UNIQUE_RAMP_SHARE}')

# ---------- race scaling, event baseline, focus, sigma (from the research workbook) ----------
wb = openpyxl.load_workbook(ROOT / 'docs/umamusume/loopacord-independent-training-research.xlsx', read_only=True, data_only=True)
card_runs = parse_race_card_blocks(wb)
# card-level scaling: pair block means for 28 vs 23 by block order (same decks listed in the same order)
by_r = {races: [np.mean(list(card.values()), axis=0) for card in entries] for races, entries in card_runs.items()}
ratios = []
for a, c in zip(by_r[28], by_r[23]):
    for i in range(5):
        if a[i] > 30: ratios.append(c[i] / a[i])
ratio = float(np.median(ratios))
T = (23 - ratio * 28) / (1 - ratio)
print(f'race scaling: median 23/28 ratio {ratio:.4f} over {len(ratios)} stat pairs -> total turns T = {T:.1f}')
sp_ratio = float(np.median([c[5] / a[5] for a, c in zip(by_r[28], by_r[23])]))
print(f'  card SP 23/28 ratio {sp_ratio:.3f}')

# Explicit source headers and run IDs join the event, card, total and trainee blocks.
per_run = parse_race_runs(wb, card_runs, chars)
source_audit['workbookRuns'] = {str(r): len(runs) for r, runs in per_run.items()}
# growth effect on event stats: event[s] = base[s] * (1 + k * g[s]/100); estimate k by comparing trainees within a block
evs = []
for R, runs in per_run.items():
    for run, d in runs.items():
        evs.append((R, np.array(d['event']), np.array(d['growth'], float), d['uma']))
print('per-run rows with event stats + trainee:', len(evs), collections.Counter((r, u) for r, _, _, u in evs))
# least squares on log(event) = log(base_R[s]) + log(1 + k g/100); small k -> linearize: event ~ base_R[s] + base_R[s]*k*g/100
best = None
for k in np.linspace(0, 2.0, 201):
    sse = 0
    for R in (28, 23):
        rows_R = [(e, g) for r, e, g, _ in evs if r == R]
        if not rows_R: continue
        E = np.array([e / (1 + k * g / 100) for e, g in rows_R])
        sse += ((E - E.mean(axis=0)) ** 2).sum()
    if best is None or sse < best[1]: best = (k, sse)
GROWTH_EFFECT = float(round(best[0], 2))
print(f'  growth effect on event stats k = {GROWTH_EFFECT} (1.0 = full growth %, 0 = none)')
# how much the fit prefers that k: the pooled within-race-count variance of event stats at k = 0, the best k and k = 1
def sse_at(k, rows=evs):
    sse = 0
    for R in (28, 23):
        rows_R = [(e, g) for r, e, g, _ in rows if r == R]
        if not rows_R: continue
        E = np.array([e / (1 + k * g / 100) for e, g in rows_R])
        sse += ((E - E.mean(axis=0)) ** 2).sum()
    return sse
print('  event-stat variance at k=0: %.0f, at best k: %.0f, at k=1: %.0f (n=%d runs; a flat curve means the data cannot tell)' % (sse_at(0), sse_at(best[0]), sse_at(1.0), len(evs)))
def best_k(rows):
    grid = np.linspace(-1, 2, 301)
    return float(grid[np.argmin([sse_at(k, rows) for k in grid])])
rng = np.random.default_rng(0)
resampled = [best_k([row for R in (28, 23) for row in (lambda sub: [sub[i] for i in rng.integers(0, len(sub), len(sub))])([e for e in evs if e[0] == R])])
             for _ in range(500)]
trainees = sorted({e[3] for e in evs})
by_trainee = [best_k([e for u in rng.choice(trainees, len(trainees)) for e in evs if e[3] == u]) for _ in range(500)]
without_one = {u: best_k([e for e in evs if e[3] != u]) for u in trainees}
print('  k, 95%% of resamples: runs within race count %.2f to %.2f, whole trainees %.2f to %.2f; leaving out one trainee %.2f to %.2f' % (
    *np.percentile(resampled, [2.5, 97.5]), *np.percentile(by_trainee, [2.5, 97.5]), min(without_one.values()), max(without_one.values())))
event_base = {}; event_sp = {}; sigma_res = []; sigma_groups = 0
for R in (28, 23):
    rows_R = [(e, g) for r, e, g, _ in evs if r == R]
    if rows_R:
        event_base[R] = np.mean([e / (1 + GROWTH_EFFECT * g / 100) for e, g in rows_R], axis=0).tolist()
    else:
        event_base[R] = np.mean([d['event'] for d in per_run[R].values() if 'event' in d], axis=0).tolist()
    event_sp[R] = float(np.mean([d['eventSp'] for d in per_run[R].values() if 'eventSp' in d]))
    print(f'  event stats base at {R} races: {np.round(event_base[R]).tolist()}, event SP {event_sp[R]:.0f}')
    # within-trainee residuals of total gains for sigma
    by_uma = collections.defaultdict(list)
    for d in per_run[R].values():
        if 'rawTotal' in d and 'uma' in d: by_uma[d['uma']].append(d['rawTotal'])
    for u, ts in by_uma.items():
        if len(ts) >= 2:
            a = np.array(ts); sigma_res.extend((a - a.mean(axis=0)).tolist())
            sigma_groups += 1
sample_race_bonus = deck_race_bonus(RACE_SCHEDULE_SAMPLE_DECK, card_by_id)
event_sp_bonus = event_sp_race_bonus(event_sp, {races: sample_race_bonus for races in event_sp})
print(f"  event SP before Race Bonus {event_sp_bonus['perRace']:.2f} a race, sample deck Race Bonus {sample_race_bonus}%")
# Each fitted group mean consumes one degree of freedom. Residuals stay in raw gain units.
sigma = np.sqrt(np.sum(np.array(sigma_res) ** 2, axis=0) / (len(sigma_res) - sigma_groups)).tolist() if sigma_res else [40, 60, 50, 50, 50]
print('  run-to-run sd per stat (pooled within trainee, n=%d):' % len(sigma_res), np.round(sigma, 1).tolist())
# ---------- other scenarios, relative to the fitted one (from logged runs with a known deck) ----------
scenario_runs = load_runs()
event_runs = load_event_runs()
references = {(o['cardId'], o['lb']): (o['stats'], o['sp']) for o in observed}
scenarios = {}
for scenario in json.load(open(ROOT / 'data/scenarios.json')):
    if scenario['id'] == FITTED_SCENARIO or not any(r['scenarioId'] == scenario['id'] for r in scenario_runs): continue
    linked_chars = {c['charId'] for c in scenario['linkedChars']}
    link_cards = {c['id'] for c in cards if c['charId'] in linked_chars}
    result = calibrate(scenario_runs, scenario['id'], link_cards, references, CARD_TURNS[scenario['id']], RACES_REF,
                       lambda run: deck_race_bonus([(c['id'], c['lb']) for c in run['cards']], card_by_id),
                       public_link_rows(scenario['id'], link_cards))
    result.update(fit_run_stats(event_runs, scenario['id'], link_cards, {c['cardId']: trainee_event_stats(c) for c in chars}))
    scenarios[str(scenario['id'])] = result
    fitted = result['eventStats']
    print(f"{scenario['name']} Events stats from " + ', '.join(f'{n} {focus}' for focus, n in fitted['runs'].items())
          + f" runs at {fitted['races'][0]} to {fitted['races'][1]} races:")
    for focus in fitted['focus']:
        print(f'  {focus}: ' + ', '.join(f'{races} races {np.round(event_stats_at(fitted, races, focus)).astype(int).tolist()}' for races in (9, 18, 28, 53)))
    print(f"  trainee's own events on {', '.join(fitted['trainee']['stats']) or 'no stat'}: "
          + ', '.join(f'{cid} {np.round(v).astype(int).tolist()}' for cid, v in fitted['trainee']['events'].items())
          + f"; without a trainee {np.round(fitted['trainee']['withoutTrainee']).astype(int).tolist()}")
    print(f"  calibration runs' level against the real runs {np.round(fitted['calibrationLevel']).astype(int).tolist()}; "
          f"left out, their focus logged in too few runs: {fitted['leftOut'] or 'none'}")
    print(f"{scenario['name']}: card stats x{result['cardStats']:.3f}, card SP by races {({k: round(v, 3) for k, v in result['cardSp'].items()})}, "
          f"without the linked card {result.get('unlinked')}, event SP {({k: round(v) for k, v in result['eventSp'].items()})}, "
          f"before Race Bonus {result['eventSpRaceBonus']['perRace']:.2f} a race at {result['eventSpRaceBonus']['reference']}")
unlinked = fitted_unlinked(references, T, RACES_REF)
print(f"Our Grand Concert without the linked card (published no-pal runs at {unlinked['races']} races): {unlinked}")
# Header-identified total/event/card tables describe the same runs. Use only totals.
focus = parse_focus(wb)
print('  focus multipliers', focus)

model = dict(
    version=3,
    description='Independent training card model fitted on updated, well-tested Loopacord default-condition rows (Grand Concert, approximately 28 races, Light Hello SSR in deck).',
    sourceAudit=source_audit,
    stats=STATS,
    secondary=SECONDARY,
    floor=FLOOR,
    roleConstants=consts,
    neighborOffsets=stat_offsets,
    slopes=slopes,
    effectSlopes=effect_slopes,
    fit=dict(n=len(y), rmse=rmse, r2=float(r2), floorSd=float(np.std(floors))),
    evaluation=dict(stats=stat_evaluation, sp=sp_evaluation,
                    raceBonus=dict(status='events-sp-only',
                                   reason='Race Bonus moves the Events skill points by eventSpRaceBonus. Its effect on stats cannot be separated from the event baseline, which uses one sample deck at 23 and 28 races.')),
    races=dict(reference=RACES_REF, totalTurns=float(T), spRatio23=sp_ratio),
    sp=SP,
    eventBase={str(k): v for k, v in event_base.items()},
    eventSp={str(k): v for k, v in event_sp.items()},
    eventSpRaceBonus=event_sp_bonus,
    growthEffect=GROWTH_EFFECT,
    unlinked=unlinked,
    scenarios=scenarios,
    uniqueRampShare=UNIQUE_RAMP_SHARE,
    sigma=sigma,
    sigmaFit=dict(runs=len(sigma_res), groups=sigma_groups, degreesOfFreedom=len(sigma_res) - sigma_groups, units='raw gains'),
    focus=focus,
    observed=[dict(cardId=o['cardId'], lb=o['lb'], source=o['source'], runs=o['runs'], wellTested=o['wellTested'], stats=o['stats'], sp=o['sp'], sourceRef=o['sourceRef'], raceReference=o['raceReference']) for o in observed],
)
json.dump(model, open(ROOT / 'data/stat-model.json', 'w'), indent=1)
print('wrote data/stat-model.json')
# what this script added for every compound unique effect, at every limit break, without a deck or an agenda: the
# data test checks that uniqueExtras() in src/model/stats.ts reproduces it, so the two implementations cannot drift
fixture = [dict(cardId=c['id'], lb=lb, extras={str(k): v for k, v in sorted(unique_extras(c, lb, UNIQUE_RAMP_SHARE).items())})
           for c in cards if c.get('unique') and any(e['type'] >= 100 for e in c['unique']['effects']) for lb in range(5)]
json.dump(dict(uniqueRampShare=UNIQUE_RAMP_SHARE, rows=fixture), open(ROOT / 'data/unique-extras-fixture.json', 'w'), indent=1)
print(f'wrote data/unique-extras-fixture.json ({len(fixture)} rows)')

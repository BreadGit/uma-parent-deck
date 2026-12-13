"""Produce Grandmasters fits excluding the same setups, characters or decks for the planner replay."""
import json
import sys
from scenario_calibration import ROOT, fit_run_stats, load_event_runs, trainee_event_stats

SCENARIO = 5


def held_out_runs(real_ids=None):
    runs = [r for r in load_event_runs() if r['scenarioId'] == SCENARIO
            and (real_ids is None or not r['real'] or r['id'] in real_ids)]
    characters = {c['cardId']: c for c in json.loads((ROOT / 'data/characters.json').read_text())}
    events = {cid: trainee_event_stats(characters[cid]) for cid in {r['traineeCardId'] for r in runs}}
    scenario = next(s for s in json.loads((ROOT / 'data/scenarios.json').read_text()) if s['id'] == SCENARIO)
    linked = {c['charId'] for c in scenario['linkedChars']}
    cards = {c['id'] for c in json.loads((ROOT / 'data/cards.json').read_text()) if c['charId'] in linked}
    for group, key in [('setup', lambda r: r['setup']),
                       ('character', lambda r: characters[r['traineeCardId']]['charId']),
                       ('deck', lambda r: tuple(sorted(c['id'] for c in r['cards'])))]:
        for value in sorted({key(r) for r in runs if r['real']}):
            held = [r['id'] for r in runs if r['real'] and key(r) == value]
            fit = fit_run_stats([r for r in runs if r['id'] not in held], SCENARIO, cards, events)
            yield dict(group=group, held=held, fit=fit)


if __name__ == '__main__':
    print(json.dumps(list(held_out_runs(set(sys.argv[1:]) or None))))

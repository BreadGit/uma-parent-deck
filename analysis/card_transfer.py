"""Card and limit-break holdouts for the offline planner replay."""
from collections import defaultdict
import json

import numpy as np

from card_effects import passives
from card_regression import SHARES, SP_BASE, fit, grouped_folds, neighbor_offsets, records, tune
from held_out_runs import held_out_runs
from scenario_calibration import (CARD_TURNS, ROOT, card_stat_rates, event_stats_at, interpolate,
                                  load_event_runs, missed_training_turns)

PRODUCTS = {'stats': [('fr', 'specialty'), ('bond', 'fr'), ('te', 'sb')], 'sp': [('spb', 'specialty')]}


def inputs(observations, share, target):
    rows = records(observations, passives, share, target)
    for row in rows:
        v = row['values']
        for a, b in PRODUCTS[target]:
            v[f'{a}*{b}'] = v[a] * v[b]
    return rows


def predictions(train_obs, test_obs, caches, target):
    fitted = tune(train_obs, caches[target], caches['stats'], target, True)
    train = caches[target][fitted.share]
    test = inputs(test_obs, fitted.share, target)
    extra = tuple(f'{a}*{b}' for a, b in PRODUCTS[target])
    interaction = fit(train, fitted.features + extra, fitted.share, max(1, fitted.alpha))
    ordinary = records(test_obs, passives, 0, target)
    out = {'current': fitted.predict(test), 'ordinary': fitted.predict(ordinary), 'products': interaction.predict(test),
           'neighbors': fitted.predict(test) + neighbor_offsets(train, test, fitted)}
    if target == 'sp':
        fallback = fit(train, SP_BASE, fitted.share)
        friends = [r['role'] == 'friend' for r in test]
        for key, values in out.items():
            values[friends] = fallback.predict(ordinary if key == 'ordinary' else test)[friends]
    return test, fitted.share, {name: np.maximum(0, v.reshape(len(test_obs), -1)) for name, v in out.items()}


def hidden_cards(observations, splits=None):
    if splits is None:
        splits = grouped_folds(observations)
    for fold, (train, test) in enumerate(splits):
        training = [observations[i] for i in train]
        held = [observations[i] for i in test]
        caches = {target: {s: inputs(training, s, target) for s in SHARES} for target in PRODUCTS}
        rows, share, stats = predictions(training, held, caches, 'stats')
        _, _, sp = predictions(training, held, caches, 'sp')
        bounds = {}
        for role in {r['role'] for r in rows if r['role']}:
            sample = [r['values'] for r in caches['stats'][share] if r['role'] == role]
            bounds[role] = {k: (min(v[k] for v in sample), max(v[k] for v in sample))
                            for k in ('fr', 'te', 'mo', 'sb', 'bond', 'specialty', 'spb')}
        for i, o in enumerate(held):
            card_rows = rows[i * 5:(i + 1) * 5]
            active = [r['role'] is not None for r in card_rows]
            unusual = any(not lo <= r['values'][k] <= hi for r in card_rows
                          for k, (lo, hi) in bounds.get(r['role'], {}).items())
            yield dict(unusual=unusual, id=o['cardId'], lb=o['lb'], fold=fold, active=active, card=o['card'],
                       actual=np.array([*o['stats'], o['sp']]),
                       **{key: np.append(stats[key][i], sp[key][i]) for key in stats})


def hidden_levels(rows):
    for row in rows:
        others = [o for o in rows if o['id'] == row['id'] and o['lb'] != row['lb']]
        if not others:
            continue
        lb = row['lb']
        near = min(others, key=lambda o: abs(o['lb'] - lb))
        lower = max((o for o in others if o['lb'] < lb), key=lambda o: o['lb'], default=None)
        upper = min((o for o in others if o['lb'] > lb), key=lambda o: o['lb'], default=None)
        def shifted(ref):
            return ref['actual'] + row['ordinary'] - ref['ordinary']
        current = shifted(near)
        interpolated = current
        if lower and upper:
            weight = (lb - lower['lb']) / (upper['lb'] - lower['lb'])
            interpolated = (1 - weight) * shifted(lower) + weight * shifted(upper)
        def unlocked(level):
            card = row['card']
            effects = {k for k, value in card['effectsByLb'][level].items() if value}
            if card.get('unique') and level >= card['unique']['fromLb']:
                effects.add('unique')
            return effects
        yield {**row, 'current': np.maximum(0, current), 'nearest': near['actual'],
               'interpolate': np.maximum(0, interpolated), 'bracketed': bool(lower and upper),
               'unlock': unlocked(lb) != unlocked(near['lb'])}


def scores(rows, names, target):
    """Card-balanced paired RMSE, with one complete card omitted at a time."""
    errors = defaultdict(list)
    folds = {}
    for r in rows:
        mask = [False] * 5 + [True] if target == 'sp' else [*r['active'], False]
        if not any(mask):
            continue
        errors[r['id']].append([np.mean((r[k][mask] - r['actual'][mask]) ** 2) for k in names])
        folds[r['id']] = r['fold']
    if not errors:
        return {}
    mse = np.array([np.mean(v, axis=0) for v in errors.values()])
    by_fold = np.array([mse[np.array(list(folds.values())) == f].mean(axis=0) for f in sorted(set(folds.values()))])
    out = dict(cards=len(mse), rmse=dict(zip(names, np.sqrt(mse.mean(axis=0)).round(4))),
               folds=len(by_fold), wins=dict(zip(names[1:], (by_fold[:, 1:] < by_fold[:, :1]).sum(axis=0).tolist())))
    if len(mse) > 1:
        omitted = np.sqrt(np.maximum(0, mse.sum(axis=0) - mse) / (len(mse) - 1))
        out['minGain'] = dict(zip(names[1:], (omitted[:, :1] - omitted[:, 1:]).min(axis=0).round(4)))
    return out


def workbook(observations):
    rows = list(hidden_cards(observations))
    levels = list(hidden_levels(rows))
    report = {}
    for label, sample, names in [('cards', rows, ['current', 'products', 'neighbors']),
                                 ('levels', levels, ['current', 'nearest', 'interpolate'])]:
        for target in PRODUCTS:
            report[f'{label} {target}'] = scores(sample, names, target)
            if label == 'levels':
                for key in ['unlock', 'bracketed']:
                    subset = [r for r in levels if r[key]]
                    report[f'{key} {target}'] = scores(subset, names, target)
    return report, rows, levels


def paired_runs(rows):
    by_key = {(r['id'], r['lb']): r for r in rows}
    scenario = next(s for s in json.loads((ROOT / 'data/scenarios.json').read_text()) if s['id'] == 5)
    linked = {c['charId'] for c in scenario['linkedChars']}
    ids = {c['id'] for c in json.loads((ROOT / 'data/cards.json').read_text()) if c['charId'] in linked}
    for run in load_event_runs():
        if run['scenarioId'] != 5 or not any(c['id'] in ids for c in run['cards']):
            continue
        turns = CARD_TURNS[5] - run['races'] - missed_training_turns(run)
        for c in run['cards']:
            key = c['id'], c['lb']
            if key not in by_key or c['id'] in ids:
                continue
            row = by_key[key]
            p = passives(row['card'], c['lb'], 0)
            yield dict(id=c['id'], lb=c['lb'], run=run['id'], real=run['real'], races=run['races'],
                       fold=row['fold'], active=[True] * 5, typ=row['card']['type'], turns=turns,
                       initial=np.array([p[i] for i in range(9, 14)]), te=p[8], spb=p[30],
                       ref=row, actual=np.array([*c['stats'], c['sp']]))


def transfer(pairs, excluded=()):
    reference = CARD_TURNS[5] - 28
    for held in sorted({r['id'] for r in pairs}):
        training = [r for r in pairs if not r['real'] and r['id'] != held and r['id'] not in excluded]
        by_race = defaultdict(list)
        for r in training:
            by_race[r['races']].append(r)
        def ratio(group, index):
            return sum(r['actual'][index].sum() for r in group) / sum(r['ref']['actual'][index].sum() for r in group)
        scale = np.mean([ratio(g, slice(5)) * reference / g[0]['turns'] for g in by_race.values()])
        sp = {n: ratio(g, 5) for n, g in by_race.items()}
        def features(r):
            return [float(r['typ'] == typ) for typ in ('speed', 'stamina', 'power', 'wit', 'guts')] + [
                r['te'] / 10, r['initial'].sum() / 50, r['spb']]
        x = np.array([features(r) for r in training])
        y = np.array([[r['actual'][:5].sum() / r['ref']['actual'][:5].sum() * reference / r['turns'] - scale,
                       r['actual'][5] / r['ref']['actual'][5] - sp[r['races']]] for r in training])
        coef = np.linalg.solve(x.T @ x + 10 * np.eye(x.shape[1]), x.T @ y)
        for r in pairs:
            if r['id'] != held:
                continue
            ref = r['ref']
            stats, points = ref['actual'][:5], ref['actual'][5]
            turns = r['turns'] / reference
            sp_scale = interpolate(sp, r['races'])
            stat_delta, sp_delta = features(r) @ coef
            yield {**r, 'scale': scale, 'maskedSp': ref['current'][5] * sp_scale, 'spDelta': float(points * sp_delta),
                   'current': np.append(stats * scale * turns, points * sp_scale),
                   'effects': np.append(stats * (scale + stat_delta) * turns, points * (sp_scale + sp_delta)),
                   'initial': np.append((stats - r['initial']) * scale * turns + r['initial'], points * sp_scale),
                   'rounded': np.append(np.floor((stats + .5) * r['turns'] / (reference + 1)), points * sp[28] * turns),
                   'formula': np.append(ref['current'][:5] * scale * turns, points * sp_scale),
                   'neighbors': np.append(ref['neighbors'][:5] * scale * turns, points * sp_scale)}


def scenario_report(rows):
    pairs = list(transfer(list(paired_runs(rows))))
    report = {}
    for races in [None, 9, 18, 28]:
        sample = [r for r in pairs if races is None or r['races'] == races]
        for target in PRODUCTS:
            names = ['current', 'effects', 'rounded']
            if target == 'stats':
                names.append('initial')
            report[f'transfer {races or "all"} {target}'] = scores(sample, names, target)
    for r in pairs:
        r['active'] = r['ref']['active']
    for typ in ['all', 'speed', 'wit', 'power', 'stamina', 'guts']:
        for sample, label in [(pairs, 'GM'), (rows, 'OGC')]:
            group = [r for r in sample if typ == 'all' or (r['typ'] if label == 'GM' else r['card']['type']) == typ]
            report[f'{label} masked {typ}'] = scores(group, ['current' if label == 'OGC' else 'formula', 'neighbors'], 'stats')
    for sample, label in [(pairs, 'GM'), (rows, 'OGC')]:
        base = 'formula' if label == 'GM' else 'current'
        report[f'{label} retained'] = scores([{**r, 'retained': adjusted(r.get('ref', r), r, base)}
                                             for r in sample], [base, 'retained'], 'stats')
    return report, pairs


def adjusted(ref, row, base):
    return row['neighbors'] if ref['card']['type'] in ('speed', 'wit') else row[base]


def reliability(rows, levels, pairs):
    def mse(sample):
        by_card = defaultdict(list)
        for r in sample:
            error = r['current'] - r['actual']
            if 'turns' in r:
                error = error * (CARD_TURNS[5] - 28) / r['turns']
            by_card[r['id']].append(error ** 2)
        return np.mean([np.mean(v, axis=0) for v in by_card.values()], axis=0).tolist()

    calibration = [p for p in pairs if not p['real']]
    ids = {p['run'] for p in calibration}
    runs = [r for r in load_event_runs() if r['id'] in ids]
    direct = []
    for run in runs:
        rates = card_stat_rates([r for r in runs if r != run], CARD_TURNS[5])
        for r in calibration:
            key = f"{r['id']}:{r['lb']}"
            if r['run'] == run['id'] and key in rates:
                values = np.floor(np.array(rates[key]) * r['turns'])
                direct.append({**r, 'current': np.append(values, r['current'][5])})
    return dict(direct=mse(direct), transfer=mse(calibration), level=mse(levels),
                familiar=mse([r for r in rows if not r['unusual']]), unusual=mse([r for r in rows if r['unusual']]))


def deck_features(run, cards, share):
    deck = [(cards[c['id']], c['lb']) for c in run['cards']]
    types = [c['type'] for c, _ in deck]
    effects = [passives(c, lb, share) for c, lb in deck]
    pairs = [types.count(t) * (types.count(t) - 1) / 2 for t in ('speed', 'stamina', 'power', 'guts', 'wit')]
    conditional = [e for c, lb in deck if c.get('unique') and lb >= c['unique']['fromLb']
                   for e in c['unique']['effects'] if e['type'] in (103, 105, 109, 115)]
    return np.array([*pairs, sum(p[14] for p in effects) / 60, sum(p[8] for p in effects) / 30, len(conditional)])


def deck_offsets(training, held, fit, features):
    grouped = defaultdict(list)
    for r in training:
        if r['focus'] not in fit['focus']:
            continue
        expected = event_stats_at(fit, r['races'], r['focus'], r['traineeCardId'])
        grouped[tuple(features[r['id']])].append(np.subtract(r['stats'], expected) - r['raceStats'])
    x = np.array(list(grouped))
    y = np.array([np.mean(v, axis=0) for v in grouped.values()])
    center = x.mean(axis=0)
    x -= center
    coef = np.linalg.solve(x.T @ x + 10 * np.eye(x.shape[1]), x.T @ y)
    low, high = x.min(axis=0), x.max(axis=0)
    return {key: ((features[key] - center) @ coef).tolist() for key in held}, {
        key: (np.clip(features[key] - center, low, high) @ coef).tolist() for key in held}


def experiments():
    cards = {c['id']: c for c in json.loads((ROOT / 'data/cards.json').read_text())}
    model = json.loads((ROOT / 'data/stat-model.json').read_text())
    share = model['uniqueRampShare']
    observations = [dict(o, card=cards[o['cardId']]) for o in model['observed']
                    if o['source'] == 'loopacord' and o['wellTested']]
    report, rows, levels = workbook(observations)
    scenarios, pairs = scenario_report(rows)
    variance = reliability(rows, levels, pairs)
    runs = [r for r in load_event_runs() if r['scenarioId'] == 5 and r['real']]
    features = {r['id']: deck_features(r, cards, share) for r in runs}
    folds = list(held_out_runs())
    for fold in folds:
        training = [r for r in runs if r['id'] not in fold['held']]
        fold['offsets'], fold['bounded'] = deck_offsets(training, fold['held'], fold['fit']['eventStats'], features)
    ids = {c['id'] for run in runs for c in run['cards']}
    train = [i for i, o in enumerate(observations) if o['cardId'] not in ids]
    test = [i for i, o in enumerate(observations) if o['cardId'] in ids]
    held = list(hidden_cards(observations, [(train, test)]))
    other = list(hidden_cards([observations[i] for i in train]))
    stress = list(transfer(list(paired_runs(other + held)), ids))
    real_pairs = [p for p in stress if p['real']]
    for p in real_pairs:
        p['active'] = p['ref']['active']
        p['retained'] = adjusted(p['ref'], p, 'formula')
    report['GM masked real decks'] = scores(real_pairs, ['formula', 'retained'], 'stats')
    masked_variance = reliability(other, list(hidden_levels(other)), [p for p in stress if p['id'] not in ids])
    changes = {(p['id'], p['lb']): p['spDelta'] for p in pairs}
    masked = {}
    for p in real_pairs:
        r = p['ref']
        masked[f"{p['id']}:{p['lb']}"] = dict(formula=r['current'][:5].tolist(), scale=p['scale'],
                                               retained=adjusted(r, r, 'current')[:5].tolist(),
                                               unusual=r['unusual'], spDelta=changes[p['id'], p['lb']])
    return dict(report={**report, **scenarios}, variance=variance, masked=masked, folds=folds,
                maskedVariance=masked_variance,
                maskedSp={r['id']: {p['id']: p['maskedSp'] for p in stress if p['run'] == r['id']} for r in runs},
                conditionalDecks=int(sum(x[-1] > 0 for x in set(map(tuple, features.values())))))


if __name__ == '__main__':
    print(json.dumps(experiments(), allow_nan=False))

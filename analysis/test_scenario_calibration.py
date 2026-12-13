"""Check the scenario calibration against runs built from known multipliers."""
import json
import pathlib
import tempfile
import unittest
from scenario_calibration import CARD_TURNS, PUBLIC_ROWS, ROOT, calibrate, card_stat_rates, deck_race_bonus, event_sp_race_bonus, event_stats_at, fit_event_stats, fitted_unlinked, interpolate, load_event_runs, load_runs, race_scale, trainee_event_stats

TURNS, REFERENCE = 72.0, 28
REFERENCES = {(1, 4): ([100, 20, 40, 20, 20], 200), (2, 4): ([20, 100, 20, 40, 20], 100)}
LINK, CARD_STATS, UNLINKED = 9, 0.9, 0.5
CARD_SP = {8: 1.4, 28: 0.8}
LINK_ROW = ([30, 30, 60, 30, 30], 240)


def run(run_id, races, linked, events=([110, 200, 300, 400, 500], 1000), scenario=5, race_bonus=40, lower_grades=False):
    stat_scale = CARD_STATS * race_scale(races, TURNS, REFERENCE) * (1 if linked else UNLINKED)
    sp_scale = CARD_SP[races] * (1 if linked else UNLINKED)
    cards = [dict(id=card_id, lb=lb, stats=[v * stat_scale for v in stats], sp=sp * sp_scale) for (card_id, lb), (stats, sp) in REFERENCES.items()]
    if linked:
        cards.append(dict(id=LINK, lb=0, stats=[v * race_scale(races, TURNS, REFERENCE) for v in LINK_ROW[0]], sp=LINK_ROW[1] * CARD_SP[races] / CARD_SP[REFERENCE]))
    else:
        cards.append(dict(id=3, lb=4, stats=[1, 1, 1, 1, 1], sp=1))
    return dict(id=run_id, scenarioId=scenario, races=races, traineeCardId=7, cards=cards, events=dict(stats=list(events[0]), sp=events[1]),
                raceBonus=race_bonus, lowerGradeRaces=lower_grades)


class ScenarioCalibrationTests(unittest.TestCase):
    def calibrate(self, runs, public_rows=()):
        return calibrate(runs, 5, {LINK}, REFERENCES, TURNS, REFERENCE, lambda r: r['raceBonus'], public_rows)

    def test_card_rates_require_consistent_rows_at_distinct_training_counts_and_the_same_limit_break(self):
        def sample(n, value, lb=4, conditions=()):
            return dict(races=n, conditions=conditions, cards=[dict(id=10, lb=lb, stats=[value] * 5)])
        rows = [sample(20, 56), sample(20, 56), sample(23, 60, 3)]
        self.assertEqual(card_stat_rates(rows, 76), {})
        rows.append(sample(21, 54, conditions=['Migraine (removed)']))
        self.assertEqual(set(card_stat_rates(rows, 76)), {'10:4'})
        self.assertEqual(card_stat_rates([*rows, sample(21, 45)], 76), {})

    def test_linked_card_rates_predict_other_race_counts_without_using_the_held_out_conditions(self):
        runs = [r for r in load_event_runs() if r['scenarioId'] == 5 and any(c['id'] == 30137 for c in r['cards'])]
        turns = CARD_TURNS[5]
        errors = []
        for races in {r['races'] for r in runs}:
            rates = card_stat_rates([r for r in runs if r['races'] != races], turns)
            for r in runs:
                if r['races'] == races:
                    for c in r['cards']:
                        key = f"{c['id']}:{c['lb']}"
                        if key in rates:
                            errors.extend(abs(int(rate * (turns - races)) - v) for rate, v in zip(rates[key], c['stats']))
        self.assertGreaterEqual(len(errors), 500)
        self.assertLess(sum(errors) / len(errors), 0.5)
        self.assertLessEqual(max(errors), 4)

    def test_story_choice_and_won_races_contribute_separately(self):
        event = dict(kind='secret', choices=[dict(outcomes=[[dict(t='5s', v='+10')]])],
                     conditions=[dict(type='win_all', races=[dict(raceId=1, year=2), dict(raceId=2)])])
        character = dict(events=[event])
        self.assertEqual(trainee_event_stats(character), [0] * 5)
        self.assertEqual(trainee_event_stats(character, {(1, 3), (2, None)}), [0] * 5)
        self.assertEqual(trainee_event_stats(character, {(1, 2), (2, None)}), [10] * 5)
        self.assertEqual(trainee_event_stats(dict(events=[dict(event, conditions=[])]), set()), [0] * 5)

    def test_secret_stat_bonus_requires_the_whole_set_of_wins(self):
        wins = {(1, 2), (1, 3), (2, None)}
        conditions = [dict(type='win', races=[dict(raceId=r, year=y)]) for r, y in sorted(wins)]

        def power(required, marker=None):
            rewards = [dict(t='po', v='+10')]
            if marker:
                rewards.insert(0, dict(t=marker))
            event = dict(kind='secret', conditions=required, choices=[dict(outcomes=[rewards])])
            return trainee_event_stats(dict(events=[event]), wins)[2]

        self.assertEqual(power(conditions), 10)
        self.assertEqual(power([*conditions[:1], dict(type='win_all', races=[dict(raceId=1, year=3), dict(raceId=2)])]), 10)
        self.assertEqual(power([*conditions, dict(type='date')]), 0)
        self.assertEqual(power(conditions[:1] * 2), 0)
        for marker in ('sc', 'pl'):
            self.assertEqual(power(conditions, marker), 0)
        wins.remove((1, 3))
        self.assertEqual(power(conditions), 0)

    def test_recovers_the_multipliers_the_runs_were_built_from(self):
        runs = [run('a', 28, True), run('b', 8, True), run('c', 28, False, ([220, 0, 0, 0, 0], 3000)), run('other', 28, True, scenario=3)]
        result = self.calibrate(runs)
        self.assertAlmostEqual(result['cardStats'], CARD_STATS)
        self.assertEqual({k: round(v, 9) for k, v in result['cardSp'].items()}, {'8': 1.4, '28': 0.8})
        self.assertAlmostEqual(result['unlinked']['stats'], UNLINKED)
        self.assertAlmostEqual(result['unlinked']['sp'], UNLINKED)
        self.assertEqual(result['runs'], dict(linked=2, unlinked=1, events=3))
        self.assertEqual(result['eventSp'], {'8': 1000, '28': 2000})
        [row] = result['linkedCardRows']
        self.assertEqual((row['cardId'], row['lb'], row['runs'], row['source']), (LINK, 0, 2, 'user runs'))
        for got, want in zip([*row['stats'], row['sp']], [*LINK_ROW[0], LINK_ROW[1]]):
            self.assertAlmostEqual(got, want)

    def test_events_skill_points_carry_their_decks_race_bonus_and_leave_out_lower_grade_agendas(self):
        runs = [run('a', 28, True, race_bonus=40), run('c', 28, False, ([110, 200, 300, 400, 500], 2000), race_bonus=50),
                run('b', 8, True, race_bonus=30), run('d', 28, False, ([440, 200, 300, 400, 500], 9000), lower_grades=True)]
        result = self.calibrate(runs)
        self.assertEqual(result['eventSp'], {'8': 1000, '28': 1500})
        self.assertEqual(result['eventSpRaceBonus']['reference'], {'8': 30, '28': 45})
        self.assertAlmostEqual(result['eventSpRaceBonus']['perRace'], 500 / (28 * 1.45 - 8 * 1.3))

    def test_events_stats_recover_a_line_in_race_count_with_a_focus_offset(self):
        line = lambda races, focus: [800 - 10 * races + (30 if focus == 'sprint' else 0), 200, 400 + races, 250, 300]
        runs = [dict(id=f'{focus}{races}', scenarioId=5, races=races, focus=focus, stats=line(races, focus), real=True)
                for focus, counts in [('balanced', (9, 28, 53)), ('sprint', (12, 21))] for races in counts]
        runs.append(dict(id='other', scenarioId=3, races=28, focus='balanced', stats=[0, 0, 0, 0, 0], real=True))
        fit = fit_event_stats(runs, 5)
        self.assertEqual(fit['races'], [9, 53])
        self.assertEqual(fit['runs'], {'balanced': 3, 'sprint': 2})
        self.assertEqual((fit['realRuns'], fit['calibrationLevel'], fit['leftOut']), (5, [0.0] * 5, []))
        self.assertNotIn('stamina', fit['focus'])
        for got, want in zip([*fit['intercept'], *fit['perRace'], *fit['focus']['sprint']], [800, 200, 400, 250, 300, -10, 0, 1, 0, 0, 30, 0, 0, 0, 0]):
            self.assertAlmostEqual(got, want)
        for races, held in [(5, 9), (30, 30), (70, 53)]:
            for got, want in zip(event_stats_at(fit, races, 'sprint'), line(held, 'sprint')):
                self.assertAlmostEqual(got, want)

    def test_event_fit_weights_rows_inversely_to_non_racing_turns(self):
        runs = [dict(id=str(turns), scenarioId=5, races=CARD_TURNS[5] - turns, focus='balanced', real=True, stats=[gain] * 5)
                for turns, gain in [(60, 100), (40, 100), (20, 112)]]
        fit = fit_event_stats(runs, 5)
        for row, expected in zip(runs, [97, 104, 111]):
            self.assertAlmostEqual(event_stats_at(fit, row['races'], 'balanced')[0], expected)
        with self.assertRaisesRegex(ValueError, 'no training turns'):
            fit_event_stats([*runs, dict(runs[0], races=CARD_TURNS[5])], 5)

    def test_calibration_runs_carry_their_own_level_and_a_focus_in_one_run_stays_out(self):
        line = lambda races, focus: [800 - 10 * races + (-30 if focus == 'sprint' else 0), 200, 400, 250, 300]
        runs = [dict(id=f'real-{focus}{races}', scenarioId=5, races=races, focus=focus, stats=line(races, focus), real=True)
                for focus, counts in [('balanced', (21, 24)), ('sprint', (12, 21))] for races in counts]
        runs += [dict(id=f'calibration{races}', scenarioId=5, races=races, focus='balanced', stats=[v + d for v, d in zip(line(races, 'balanced'), [-80, 10, 0, 0, 0])], real=False)
                 for races in (9, 28, 53)]
        runs.append(dict(id='stamina-once', scenarioId=5, races=28, focus='stamina', stats=[9999] * 5, real=True))
        fit = fit_event_stats(runs, 5)
        self.assertEqual(fit['leftOut'], ['stamina-once'])
        self.assertNotIn('stamina', fit['focus'])
        self.assertEqual(fit['realRuns'], 4)
        for got, want in zip([*fit['intercept'], *fit['calibrationLevel'], *fit['focus']['sprint']], [800, 200, 400, 250, 300, -80, 10, 0, 0, 0, -30, 0, 0, 0, 0]):
            self.assertAlmostEqual(got, want)

    def test_one_level_is_shared_when_no_real_run_used_the_balanced_focus(self):
        line = lambda races, focus: [900 - 10 * races + (-30 if focus == 'sprint' else 0), 200, 400, 250 + races, 300]
        runs = [dict(id=f'real{races}', scenarioId=5, races=races, focus='sprint', stats=line(races, 'sprint'), real=True) for races in (12, 21)]
        runs += [dict(id=f'calibration{races}', scenarioId=5, races=races, focus='balanced', stats=line(races, 'balanced'), real=False) for races in (9, 28)]
        fit = fit_event_stats(runs, 5)
        self.assertEqual(fit['calibrationLevel'], [0.0] * 5)
        for got, want in zip([*fit['intercept'], *fit['perRace'], *fit['focus']['sprint']], [900, 200, 400, 250, 300, -10, 0, 0, 1, 0, -30, 0, 0, 0, 0]):
            self.assertAlmostEqual(got, want)

    def test_a_trainees_own_events_enter_on_the_fitted_stats_with_a_coefficient_of_one(self):
        own = {1: [50, 0, 100, 0, 0], 2: [0, 40, 20, 0, 0]}
        line = lambda races, trainee: [800 - 10 * races, 200, 400 + own[trainee][2], 250, 300]
        runs = [dict(id=f'{trainee}-{focus}{races}', scenarioId=5, races=races, focus=focus, stats=line(races, trainee), real=True, traineeCardId=trainee)
                for trainee, focus, races in [(1, 'balanced', 9), (2, 'balanced', 28), (2, 'balanced', 21), (1, 'sprint', 12), (2, 'sprint', 21)]]
        fit = fit_event_stats(runs, 5, own, ('power',))
        self.assertEqual(fit['trainee']['stats'], ['power'])
        self.assertEqual(fit['trainee']['events'], {'1': [0, 0, 100, 0, 0], '2': [0, 0, 20, 0, 0]})
        for got, want in zip(fit['trainee']['withoutTrainee'], [0, 0, (2 * 100 + 3 * 20) / 5, 0, 0]):
            self.assertAlmostEqual(got, want)
        for got, want in zip([*fit['intercept'], *fit['perRace']], [800, 200, 400, 250, 300, -10, 0, 0, 0, 0]):
            self.assertAlmostEqual(got, want, msg="the speed and stamina the trainees' events give stay out of the fit")
        for got, want in zip(event_stats_at(fit, 21, 'balanced', 1)[2:], line(21, 1)[2:]):
            self.assertAlmostEqual(got, want)
        self.assertEqual(fit_event_stats(runs, 5)['trainee'], dict(stats=[], events={}, withoutTrainee=[0.0] * 5))

    def test_a_trainees_event_stats_take_each_story_and_choice_events_top_option(self):
        character = dict(events=[
            dict(kind='story', choices=[dict(outcomes=[[dict(t='po', v='+10'), dict(t='5s', v='+5')], [dict(t='po', v='+30'), dict(t='pt', v='+20'), dict(t='rr', v=[1, 5], d='goal_g1')]])]),
            dict(kind='choice', choices=[dict(outcomes=[[dict(t='sp', v='+5/+20'), dict(t='en', v='-10')]]), dict(outcomes=[[dict(t='in', v='+50')]])]),
            dict(kind='choice', choices=[dict(outcomes=[[]]), dict(outcomes=[[dict(t='st', v='+50')]])]),
            dict(kind='outing', choices=[dict(outcomes=[[dict(t='gu', v='+10')]])]),
            dict(kind='secret', choices=[dict(outcomes=[[dict(t='gu', v='+20')]])]),
            dict(kind='story', choices=[])])
        self.assertEqual(trainee_event_stats(character), [2.5, 2.5, 5 + 2.5 + 15, 2.5, 2.5])

    def test_the_trainees_own_power_predicts_the_trainees_runs_left_out_of_the_fit(self):
        characters = {c['cardId']: c for c in json.loads((ROOT / 'data/characters.json').read_text())}
        runs = [r for r in load_event_runs() if r['scenarioId'] == 5]
        own = {cid: trainee_event_stats(characters[cid]) for cid in {r['traineeCardId'] for r in runs}}
        self.assertEqual(len(own), 5)

        def power_errors(trainee, with_events):
            fit = fit_event_stats([r for r in runs if r['traineeCardId'] != trainee], 5, own if with_events else None)
            offset = own[trainee][2] if with_events else fit['trainee']['withoutTrainee'][2]
            level = lambda r: 0 if r['real'] else fit['calibrationLevel'][2]
            return [fit['intercept'][2] + fit['perRace'][2] * min(max(r['races'], fit['races'][0]), fit['races'][1]) + fit['focus'][r['focus']][2]
                    + offset + (r['raceStats'][2] if with_events else 0) + level(r) - r['stats'][2] for r in runs if r['traineeCardId'] == trainee]

        rms = lambda errors: (sum(e * e for e in errors) / len(errors)) ** 0.5
        pooled = lambda with_events: rms([e for trainee in own for e in power_errors(trainee, with_events)])
        self.assertLess(pooled(True), pooled(False))
        condor = power_errors(101401, True)
        condor_before = power_errors(101401, False)
        self.assertEqual(len(condor), 4)
        self.assertLess(rms(condor), rms(condor_before))
        self.assertLess(abs(condor[0]), 25)
        self.assertGreater(abs(condor_before[0]), 75)

    def test_events_stats_need_balanced_runs_at_two_race_counts(self):
        with self.assertRaises(ValueError):
            fit_event_stats([dict(id='a', scenarioId=5, races=21, focus='balanced', stats=[1] * 5, real=True), dict(id='b', scenarioId=5, races=21, focus='balanced', stats=[2] * 5, real=True)], 5)
        with self.assertRaises(ValueError):
            fit_event_stats([dict(id='a', scenarioId=5, races=12, focus='sprint', stats=[1] * 5, real=True), dict(id='b', scenarioId=5, races=21, focus='sprint', stats=[2] * 5, real=True)], 5)

    def test_every_logged_run_enters_the_events_stats_with_its_focus(self):
        runs = load_event_runs()
        self.assertEqual({r['focus'] for r in runs} - {'balanced', 'sprint', 'stamina'}, set())
        self.assertEqual(len({r['id'] for r in runs}), len(runs), 'run ids are unique across the records')
        grandmasters = [r for r in runs if r['scenarioId'] == 5]
        self.assertTrue(any(r['races'] == 53 for r in grandmasters) and any(r['id'].startswith('real-run') for r in grandmasters))

    def test_the_race_amount_comes_from_the_two_highest_race_counts(self):
        bonus = event_sp_race_bonus({9: 1000, 18: 1470, 28: 2086}, {9: 35, 18: 35, 28: 35})
        self.assertAlmostEqual(bonus['perRace'], 616 / (10 * 1.35))
        self.assertEqual(bonus['reference'], {'9': 35, '18': 35, '28': 35})

    def test_deck_race_bonus_sums_each_card_at_its_limit_break(self):
        cards = {1: dict(effectsByLb=[{'15': 1}, {'15': 2}, {'15': 3}, {'15': 4}, {'15': 5, 'u15': 5}]), 2: dict(effectsByLb=[{}] * 5)}
        self.assertEqual(deck_race_bonus([(1, 4), (2, 0)], cards), 10)
        self.assertEqual(deck_race_bonus([(1, 1)], cards), 2)

    def test_a_race_count_only_unlinked_decks_reached_anchors_card_skill_points(self):
        CARD_SP[53] = 0.3
        try:
            result = self.calibrate([run('a', 28, True), run('c', 28, False), run('d', 53, False)])
        finally:
            del CARD_SP[53]
        self.assertAlmostEqual(result['cardSp']['53'], 0.3)

    def test_published_rows_fill_limit_breaks_the_runs_did_not_log(self):
        public = [dict(cardId=LINK, lb=0, runs=5, stats=[1, 1, 1, 1, 1], sp=1, races=28),
                  dict(cardId=LINK, lb=4, runs=3, stats=[v * race_scale(8, TURNS, REFERENCE) for v in [40, 40, 70, 35, 35]], sp=280 * 1.4 / 0.8, races=8)]
        rows = self.calibrate([run('a', 28, True), run('b', 8, True)], public)['linkedCardRows']
        self.assertEqual([(r['lb'], r['source'], r['runs']) for r in rows], [(0, 'user runs', 2), (4, 'fujikiseki', 3)])
        for got, want in zip([*rows[1]['stats'], rows[1]['sp']], [40, 40, 70, 35, 35, 280]):
            self.assertAlmostEqual(got, want)

    def test_a_scenario_without_a_linked_run_is_rejected(self):
        with self.assertRaises(ValueError):
            self.calibrate([run('c', 28, False)])

    def published_no_pal(self, rows):
        root = pathlib.Path(self.enterContext(tempfile.TemporaryDirectory()))
        (root / PUBLIC_ROWS).parent.mkdir(parents=True)
        (root / PUBLIC_ROWS).write_text(json.dumps(dict(views=dict(view=dict(rows=rows)))))
        return root

    def no_pal_row(self, card_id, lb, races, share, runs=3):
        stats, sp = REFERENCES[(card_id, 4)]
        scale = race_scale(races, TURNS, REFERENCE)
        logged = dict(zip(['speed', 'stamina', 'power', 'guts', 'wit'], [v * scale * share for v in stats]), sp=sp * scale * share, races=races)
        return dict(cardId=card_id, lb=lb, runs=runs, mean=logged, median={k: 0 for k in logged})

    def test_fitted_scenario_share_compares_published_no_pal_means_with_the_references_at_their_race_count(self):
        rows = [self.no_pal_row(1, '4', 43, 0.7), self.no_pal_row(2, '4', 43, 0.7, runs=2), self.no_pal_row(1, 'all', 43, 0.1),
                self.no_pal_row(1, '4', 43, 0.1) | dict(cardId=99)]
        result = fitted_unlinked(REFERENCES, TURNS, REFERENCE, self.published_no_pal(rows), 'view')
        self.assertAlmostEqual(result['stats'], 0.7)
        self.assertAlmostEqual(result['sp'], 0.7)
        self.assertEqual((result['runs'], result['races']), (3, 43))

    def test_fitted_scenario_share_needs_a_referenced_row_at_one_race_count(self):
        with self.assertRaises(ValueError):
            fitted_unlinked(REFERENCES, TURNS, REFERENCE, self.published_no_pal([self.no_pal_row(1, 'all', 43, 0.7)]), 'view')
        with self.assertRaises(ValueError):
            fitted_unlinked(REFERENCES, TURNS, REFERENCE, self.published_no_pal([self.no_pal_row(1, '4', 43, 0.7), self.no_pal_row(2, '4', 30, 0.7)]), 'view')

    def test_interpolation_extends_the_outermost_pair(self):
        table = {9: 1.0, 18: 2.0, 28: 4.0}
        self.assertEqual([interpolate(table, r) for r in (9, 13.5, 18, 23, 28, 33)], [1.0, 1.5, 2.0, 3.0, 4.0, 5.0])
        self.assertEqual(interpolate(table, 0), 0.0)

    def test_recorded_runs_carry_a_limit_break_for_every_card_the_calibration_compares(self):
        runs = load_runs()
        self.assertGreaterEqual(len(runs), 7)
        for r in runs:
            self.assertIn(r['scenarioId'], (3, 5), r['id'])
            self.assertEqual(len(r['cards']), 6, r['id'])
            self.assertGreaterEqual(sum(c['lb'] is not None for c in r['cards']), 5, r['id'])


if __name__ == '__main__':
    unittest.main()

"""Check validation boundaries and regression behavior on independent examples."""
import unittest
import numpy as np
from card_transfer import hidden_levels, transfer
from card_regression import fit, grouped_folds, card_errors, neighbor_offsets


class CardRegressionTests(unittest.TestCase):
    def test_grouped_folds_keep_limit_breaks_together(self):
        observations = [dict(cardId=card_id, lb=lb, card={'type': 'speed' if card_id % 2 else 'wit'})
                        for card_id in range(20) for lb in range(5)]
        seen = []
        for train, test in grouped_folds(observations):
            training_cards = {observations[i]['cardId'] for i in train}
            testing_cards = {observations[i]['cardId'] for i in test}
            self.assertFalse(training_cards & testing_cards)
            self.assertEqual(len(test), len(testing_cards) * 5)
            seen.extend(testing_cards)
        self.assertEqual(sorted(seen), list(range(20)))
        # Outcomes and LB ordering cannot change the split.
        changed = [{**o, 'stats': [100000] * 5, 'lb': 4 - o['lb']} for o in observations]
        for (_, a), (_, b) in zip(grouped_folds(observations), grouped_folds(changed)):
            np.testing.assert_array_equal(a, b)

    def test_neighbors_count_one_level_per_card_and_only_the_same_role(self):
        def row(cid, role, bond, value):
            return dict(cardId=cid, role=role, y=value, initial=0, values={'bond': bond, 'specialty': 0})
        rows = [row(1, 'speed', 20, 10), row(1, 'speed', 30, 100), row(2, 'speed', 20, 40),
                row(3, 'wit', 20, 200), row(4, 'wit', 30, 300)]
        fitted = fit(rows, ())
        held = [row(5, 'speed', 20, 9999), row(5, None, 20, 9999)]
        np.testing.assert_allclose(neighbor_offsets(rows, held, fitted), [(10 + 40 - 2 * 50) / 7, 0])

    def test_fit_recovers_known_bond_effect_and_uses_only_training_floor(self):
        # Independent expected relationship: base floor 3, role gain 10 + 2*bond.
        training = [dict(cardId=i, role='speed.primary', initial=5, y=18 + 2 * bond,
                         values={'bond': bond}) for i, bond in enumerate([0, 10, 20, 30])]
        training.append(dict(cardId=0, role=None, initial=7, y=10, values={'bond': 0}))
        fitted = fit(training, ('bond',))
        self.assertAlmostEqual(fitted.floor, 3)
        self.assertAlmostEqual(fitted.slopes[0], 2)
        unseen = dict(cardId=99, role='speed.primary', initial=5, y=99999, values={'bond': 40})
        self.assertAlmostEqual(fitted.predict([unseen])[0], 98)
        self.assertAlmostEqual(fitted.predict([{**unseen, 'y': -99999}])[0], 98)

    def test_role_constant_attributes_do_not_get_spurious_slopes(self):
        rows = [dict(cardId=i, role='wit' if i < 3 else 'other', initial=0,
                     y=100 if i < 3 else 80, values={'recovery': 5 if i < 3 else 0}) for i in range(6)]
        fitted = fit(rows, ('recovery',), alpha=1)
        self.assertEqual(fitted.slopes[0], 0)
        np.testing.assert_allclose(fitted.predict(rows), [100, 100, 100, 80, 80, 80])

    def test_sparse_groups_and_unseen_roles_fail_explicitly(self):
        with self.assertRaisesRegex(ValueError, 'distinct cards'):
            grouped_folds([dict(cardId=1, card={'type': 'speed'})], 5)
        fitted = fit([dict(cardId=1, role='speed.primary', initial=0, y=10, values={'bond': 0})], ('bond',))
        with self.assertRaisesRegex(ValueError, 'no training cards'):
            fitted.predict([dict(cardId=2, role='wit.primary', initial=0, y=20, values={'bond': 0})])

    def test_hidden_level_uses_only_other_levels_and_adjusts_across_an_unlock(self):
        card = dict(effectsByLb=[{}, {'1': 5}, {'1': 10}])
        rows = [dict(id=1, card=card, lb=lb, actual=np.full(6, obs), ordinary=np.full(6, baseline))
                for lb, obs, baseline in [(0, 10, 3), (1, 9999, 7), (2, 22, 11)]]
        middle = list(hidden_levels(rows))[1]
        self.assertTrue(middle['bracketed'] and middle['unlock'])
        np.testing.assert_allclose(middle['current'], 14)
        np.testing.assert_allclose(middle['interpolate'], 16)

    def test_transfer_ignores_all_levels_of_the_held_card_and_real_outcomes(self):
        def row(cid, value, real, lb=4):
            reference = dict(actual=np.full(6, 20.), current=np.full(6, 30.), neighbors=np.full(6, 40.))
            return dict(id=cid, lb=lb, real=real, typ='speed', te=5, initial=np.zeros(5), spb=0,
                        ref=reference, actual=np.full(6, value), turns=48, races=28)
        pairs = [row(1, 999, False), row(1, 888, True, 2), row(2, 10, False), row(2, 777, True)]
        results = [r for r in transfer(pairs) if r['id'] == 1]
        self.assertEqual(len(results), 2)
        for r in results:
            np.testing.assert_allclose(r['current'], 10)
            np.testing.assert_allclose(r['effects'], 10)
            np.testing.assert_allclose(r['formula'][:5], 15)
            np.testing.assert_allclose(r['neighbors'][:5], 20)

    def test_error_metric_gives_each_card_one_weight(self):
        rows = [dict(cardId=1, role='primary', y=10)] * 5 + [dict(cardId=2, role='primary', y=10)]
        errors = card_errors(rows, [12] * 5 + [14])
        self.assertEqual(errors, {1: 4, 2: 16})


if __name__ == '__main__':
    unittest.main()

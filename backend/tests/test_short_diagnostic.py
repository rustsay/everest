"""Entrance screening is a measured subset; it must not affect old or full exam runs."""
import unittest
from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, PropertyMock, patch

from app.api import diag_work, learning, paths
from app.db.models import Diagnostic, User
from app.learning import analytics, engine


def items(key, answers):
    return engine.items_of(key, '9' if key == 'oge' else '11', 0, date(2026, 12, 18), answers)


def student(key='prof'):
    return User(id=3, role='student', grade='9' if key == 'oge' else '11', exam=key)


class ScreenTests(unittest.TestCase):
    def test_ten_stable_questions_across_tracks_without_changing_full_or_mock(self):
        for key in ('prof', 'base', 'oge'):
            with self.subTest(key=key):
                a = engine.entrance_answers(key, 'short')
                full = items(key, {'_fmt': 'types'})
                sample = items(key, a)
                self.assertEqual(len(sample), len(set(it['n'] for it in sample)))
                self.assertEqual(len(sample), 10)
                self.assertGreater(len(full), 10)
                self.assertEqual([it['id'] for it in sample], a['_short_ids'])
                self.assertEqual(sample, engine.items_of(key, None, 2, date(2027, 1, 2), dict(a)))
                self.assertEqual(full, items(key, engine.entrance_answers(key, 'full')))
                m = items(key, {'_fmt': 'bank'} if key in ('oge', 'base') else {})
                self.assertGreater(len(m), 10)
                for it in sample:
                    self.assertNotIn('a', engine.public_item(it))
                    if it['t'] == 'num':
                        self.assertEqual(it['photo'], 'optional')
                self.assertEqual(sum(it['t'] == 'work' for it in sample), 0 if key == 'base' else 1)

    def test_unknown_stays_unknown_and_real_prior_observations_are_preserved(self):
        a = engine.entrance_answers('prof', 'short')
        its = items('prof', a)
        for it in its:
            a[it['id']] = '?'
        work = its[-1]
        a['_work'] = {work['id']: {'mode': 'dont_know'}}
        state = {'types': {'prior-type': .8}, 'obs': {'T19': .75}}
        engine.ensure_mastery(state)
        r = engine.apply_diag(state, its, a, blend=True)
        self.assertEqual(r['right'], 0)
        self.assertEqual(state['types']['prior-type'], .8)
        self.assertEqual(state['obs']['T19'], .75)
        self.assertTrue(all(c['type'] not in state['types'] for c in work['choices']))
        self.assertEqual(set(state['obs']), {'T19', *(it['task'] for it in its)})
        evidence = {n for it in its if it['t'] == 'num' for n in it['nodes']}
        self.assertEqual(set(state['unknown']), set(engine.NODE_BY_ID) - evidence)
        model = engine.build_model(state, 'prof')
        self.assertNotIn(model['root'], state['unknown'])
        out = analytics.build(its, a, model, 'prof', None)
        self.assertEqual(len(out['rows']), 10)
        self.assertEqual(out['part1'], {'pts': 0, 'max': 9})
        self.assertTrue(any('не оценивались' in f for f in out['facts']))

    def test_answers_need_no_photo_but_a_pending_photo_still_finishes_first(self):
        a = engine.entrance_answers('prof', 'short')
        its = items('prof', a)
        run = Diagnostic(id=7, user_id=3, mode='first', exam_key='prof', variant=0, position=0, answers=a)
        for it in its[:-1]:
            a[it['id']] = it['a']
        self.assertEqual(diag_work.missing(run, student()), ([10], 0))
        a['_work'] = {its[-1]['id']: {'mode': 'dont_know'}, its[0]['id']: {'mode': 'photo', 'status': 'pending'}}
        self.assertEqual(diag_work.missing(run, student()), ([], 1))
        a['_work'][its[0]['id']]['status'] = 'done'
        a['_work'][its[0]['id']]['result'] = {'verdict': 'slip'}
        a[its[0]['id']] = 'incorrect'
        self.assertEqual(diag_work.missing(run, student()), ([], 0))
        self.assertEqual(engine.eval_item(its[0], a)['pts'], 0)


class ScreenRoutes(unittest.IsolatedAsyncioTestCase):
    async def test_old_full_resumes_unchanged_and_untouched_can_choose(self):
        for a, pos, allow in (({'_fmt': 'types', 't1_1': '2'}, 0, False),
                              ({'_fmt': 'types', '_choice': {'s13': '13.1'}}, 0, False),
                              ({'_fmt': 'types'}, 1, False), ({'_fmt': 'types'}, 0, True)):
            run = Diagnostic(id=5, user_id=3, mode='first', exam_key='prof', variant=0, position=pos, answers=a)
            with patch.object(learning.crud, 'open_diagnostic', AsyncMock(return_value=run)):
                view = await learning.start_diagnostic(learning.DiagStart(length='short'), student(), AsyncMock())
            self.assertEqual(view['length'], 'short' if allow else 'full')
            self.assertEqual(view['position'], pos)
            if not allow:
                self.assertEqual(run.answers, a)

    async def test_default_and_explicit_start_modes(self):
        for req, length in (({}, 'short'), ({'length': 'full'}, 'full'), ({'mode': 'mock', 'length': 'short'}, 'full')):
            db = AsyncMock()
            db.add = MagicMock()
            with patch.object(learning.crud, 'open_diagnostic', AsyncMock(return_value=None)), \
                    patch.object(learning.service, 'get_state', AsyncMock(return_value=SimpleNamespace(data={}))):
                view = await learning.start_diagnostic(learning.DiagStart(**req), student(), db)
            self.assertEqual(view['length'], length)
            self.assertEqual(len(view['items']) == 10, length == 'short')

    async def test_finish_is_idempotent_and_does_not_record_an_exam_score(self):
        a = engine.entrance_answers('prof', 'short')
        its = items('prof', a)
        for it in its[:-1]:
            a[it['id']] = it['a']
        a['_work'] = {its[-1]['id']: {'mode': 'dont_know'}}
        d = Diagnostic(id=7, user_id=3, mode='first', exam_key='prof', variant=0, position=9, answers=a, finished=False)
        db, row = AsyncMock(), SimpleNamespace(data={})
        db.get.return_value = d
        with patch.object(learning.service, 'get_state', AsyncMock(return_value=row)), \
                patch.object(learning.service, 'history', AsyncMock(return_value=[])), \
                patch.object(learning.service, 'add_measurement', AsyncMock()) as measure, \
                patch.object(learning.service, 'gain'), patch.object(learning.service, 'touch'), \
                patch.object(learning.service, 'notify', AsyncMock()), patch.object(paths, 'auto_build', AsyncMock()), \
                patch.object(type(learning.settings), 'llm_ready', new_callable=PropertyMock, return_value=False):
            res = await learning.finish_diagnostic(d.id, student(), db)
            self.assertEqual(res, await learning.finish_diagnostic(d.id, student(), db))
            measure.assert_not_called()
        self.assertEqual((res['length'], res['sampled'], res['right'], res['of']), ('short', 10, 9, 9))
        self.assertIsNone(res['value'])
        self.assertIsNone(res['prev'])
        self.assertEqual(res['mocks'], 0)

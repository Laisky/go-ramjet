"""Checks exact current module and checksum binding alongside the original baselines."""

import copy
import importlib.util
import json
import pathlib
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location('probe_cv_print', pathlib.Path(__file__).with_name('probe_cv_print.py'))
probe = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(probe)


class CurrentMajorGraphTest(unittest.TestCase):
    """The new profile does not authorize arbitrary dependency or control-root changes."""

    def test_current_major_graph_preserves_legacy_checks_and_refuses_drift(self):
        policy = probe.reviewed_transition()
        baseline = tuple(sorted((p['module'], *p['accepted']) for p in probe.reviewed_profiles(policy)))
        checksum = 'h1:' + 'A' * 43 + '='
        candidate = (
            ('github.com/Laisky/gin-middlewares/v8', 'v8.1.0', checksum, checksum),
            ('github.com/Laisky/go-utils/v7', 'v7.1.0', checksum, checksum),
        )
        payload = {'controlImports': list(probe.dependency_profiles.current_major_imports(probe.CONTROL_IMPORTS)), 'graph': candidate}
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            (root / 'ci').mkdir()
            profile = root / 'ci' / 'cv-browser-current-major-graph.json'
            profile.write_text(json.dumps(payload))
            parsed = probe.current_major_graph(root)
            self.assertEqual(candidate, parsed)
            snapshot = {'accepted': baseline, 'exact': baseline, 'current': candidate}
            probe.require_dependency_match(snapshot, policy, parsed)
            for role in snapshot:
                invalid = copy.copy(snapshot)
                invalid[role] = invalid[role][1:]
                with self.subTest(role=role), self.assertRaises(probe.ProbeError):
                    probe.require_dependency_match(invalid, policy, parsed)
            payload['controlImports'].pop()
            profile.write_text(json.dumps(payload))
            with self.assertRaisesRegex(probe.ProbeError, 'browser_current_major_profile_invalid'):
                probe.current_major_graph(root)


if __name__ == '__main__':
    unittest.main()

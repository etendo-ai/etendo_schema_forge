"""ETP-6649: reuse the reference side of an earlier comparison, probe by probe.

@covers runner/reference.py
"""

import json
import tempfile
import textwrap
import unittest
from pathlib import Path

from runner import reference

SUITE = """
schemaVersion: 2
probes:
  - id: q-one
    prompt: "Listá las facturas."
    platforms:
      etendo-go: { setup: [{ tool: etendo_list, args: { spec: a } }] }
      holded: { setup: [{ tool: list_invoices, args: {} }] }
  - id: q-two
    prompt: "Cuánto debe Cliente X?"
    platforms:
      etendo-go: { setup: [] }
      holded: { setup: [] }
"""

PINS = {"provider": "openai", "model": "gemini/gemini-3.8-flash", "temperature": 0, "promptVersion": 5,
        "ruleVersion": 3, "maxSteps": 50, "repeat": 3, "matcherVersion": 2, "verdictSchemaVersion": 1,
        "feedbackTools": False}


class ReferenceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.suite = self.tmp / "okr.yaml"
        self.suite.write_text(textwrap.dedent(SUITE), encoding="utf-8")

    def cached(self, fingerprints, pins=PINS):
        ref = self.tmp / "runs" / "ref-cmp"
        for pid in ("q-one", "q-two"):
            d = ref / "targets" / "holded" / "probes" / pid
            d.mkdir(parents=True)
            (d / "attempt-1.json").write_text(json.dumps({"probeId": pid}), encoding="utf-8")
        (ref / "targets" / "holded" / "run.json").write_text("{}", encoding="utf-8")
        (ref / "compare.json").write_text(json.dumps({
            "compareId": "ref-cmp", "startedAt": "2026-12-15T03:00:00Z", "pins": pins,
            "targets": [{"name": "ci-prod"}, {"name": "holded", "platform": "holded", "freshness": {"status": "fresh"}}],
            "probeFingerprints": {"holded": fingerprints}}), encoding="utf-8")
        return ref

    def test_a_change_to_another_platform_block_keeps_the_fingerprint(self):
        before = reference.fingerprints(self.suite, "holded")
        self.suite.write_text(self.suite.read_text().replace("spec: a", "spec: b"), encoding="utf-8")
        self.assertEqual(reference.fingerprints(self.suite, "holded"), before)
        self.assertNotEqual(reference.fingerprints(self.suite, "etendo-go")["q-one"], before["q-one"])

    def test_unchanged_probes_are_reused_and_changed_ones_are_stale(self):
        ref_dir = self.cached(reference.fingerprints(self.suite, "holded"))
        self.suite.write_text(self.suite.read_text().replace("Cuánto debe", "Cuánto le debe"), encoding="utf-8")
        current = reference.fingerprints(self.suite, "holded")
        ref = reference.load(ref_dir, "holded", PINS)
        out = self.tmp / "runs" / "new-cmp"
        block = reference.stage(ref_dir, ref, "holded", out, current, ["q-one", "q-two"])
        self.assertEqual((block["reused"], block["staleProbes"]), (1, ["q-two"]))
        self.assertTrue((out / "targets" / "holded" / "probes" / "q-one" / "attempt-1.json").exists())
        self.assertFalse((out / "targets" / "holded" / "probes" / "q-two").exists())
        self.assertTrue((out / "targets" / "holded" / "run.json").exists())

    def test_a_reference_without_fingerprints_reuses_nothing(self):
        ref_dir = self.cached({})
        block = reference.stage(ref_dir, reference.load(ref_dir, "holded", PINS), "holded",
                                self.tmp / "runs" / "n", reference.fingerprints(self.suite, "holded"), ["q-one"])
        self.assertEqual(block["staleProbes"], ["q-one"])

    def test_other_decisive_pins_or_a_missing_target_refuse_the_reuse(self):
        ref_dir = self.cached({}, pins={**PINS, "model": "openai/gpt-5.2"})
        with self.assertRaisesRegex(reference.ReferenceError, "model"):
            reference.load(ref_dir, "holded", PINS)
        with self.assertRaisesRegex(reference.ReferenceError, "no measured target"):
            reference.load(ref_dir, "nobody", PINS)

    def test_a_catalogue_change_is_detected_with_the_tools_it_added_and_removed(self):
        ref_dir = self.cached({})
        (ref_dir / "targets" / "holded" / "run.json").write_text(json.dumps(
            {"server": {"catalogue": {"sha": "aaa"}, "tools": ["list_invoices", "create_invoice"]}}), encoding="utf-8")
        same = reference.catalogue_change(ref_dir, "holded", {"catalogue": {"sha": "aaa"},
                                                              "tools": ["create_invoice", "list_invoices"]})
        self.assertFalse(same["changed"])
        moved = reference.catalogue_change(ref_dir, "holded", {"catalogue": {"sha": "bbb"},
                                                               "tools": ["list_invoices", "list_products"]})
        self.assertEqual((moved["changed"], moved["added"], moved["removed"]),
                         (True, ["list_products"], ["create_invoice"]))
        # A description or schema edit keeps the names but moves the digest: still a change.
        reworded = reference.catalogue_change(ref_dir, "holded", {"catalogue": {"sha": "ccc"},
                                                                  "tools": ["list_invoices", "create_invoice"]})
        self.assertEqual((reworded["changed"], reworded["added"], reworded["removed"]), (True, [], []))

    def test_a_reference_without_a_recorded_catalogue_counts_as_changed(self):
        ref_dir = self.cached({})
        self.assertTrue(reference.catalogue_change(ref_dir, "holded", {"catalogue": {"sha": "x"}, "tools": []})["changed"])


if __name__ == "__main__":
    unittest.main()

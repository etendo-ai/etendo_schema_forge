"""A cached reference side for `mcp-compare` (ETP-6649).

Holded changes far less often than Etendo GO and is not ours to control, so the weekly comparison
measures only the subject and reuses the reference's last measurement, probe by probe:

* every comparison records, per target, a **fingerprint** of each probe as that platform sees it
  (the shared fields plus that platform's own block, anchors resolved) — `compare.json`
  `probeFingerprints`;
* `mcp-compare --reference-from <compareDir>` runs only the subject and copies, from that earlier
  comparison, the reference target's `run.json` and the records of every probe whose fingerprint
  is unchanged. A probe whose definition changed is **stale**: its reference side is not copied, so
  the report reads it as not evaluable and lists it — never a comparison against a reference that
  ran another probe;
* the reference must have been measured under the same pins that decide a result (model,
  temperature, prompt, rule, step cap, repeat, matcher, verdict schema): otherwise nothing is
  reused and the run is refused, because no probe of it compares.
"""

from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path
from typing import Any

import yaml

#: compare.json pins that must match for a cached reference to be comparable.
COMPARABLE_PINS = ("provider", "model", "temperature", "promptVersion", "ruleVersion", "maxSteps",
                   "repeat", "matcherVersion", "verdictSchemaVersion", "feedbackTools")


def fingerprints(suite_path: Path, platform: str | None) -> dict[str, str]:
    """Per probe id, a short hash of what `platform` runs: the probe minus the other platforms' blocks."""
    data = yaml.safe_load(suite_path.read_text(encoding="utf-8")) or {}
    out = {}
    for probe in data.get("probes") or []:
        view = {k: v for k, v in probe.items() if k != "platforms"}
        view["platform"] = (probe.get("platforms") or {}).get(platform) if platform else None
        digest = json.dumps(view, sort_keys=True, ensure_ascii=False, default=str)
        out[str(probe.get("id"))] = hashlib.sha256(digest.encode()).hexdigest()[:12]
    return out


class ReferenceError(ValueError):
    """The cached reference cannot be used at all (missing, another target, other pins)."""


def load(reference_dir: Path, name: str, pins: dict[str, Any]) -> dict[str, Any]:
    """The cached comparison's record for target `name`, checked against the current `pins`."""
    compare = _read(reference_dir / "compare.json")
    if compare is None:
        raise ReferenceError(f"{reference_dir}: no compare.json — not a comparison directory")
    meta = next((t for t in compare.get("targets") or [] if t.get("name") == name), None)
    if meta is None or not (reference_dir / "targets" / name / "run.json").exists():
        raise ReferenceError(f"{reference_dir}: no measured target {name!r} to reuse")
    old = compare.get("pins") or {}
    diff = [f"{k}: {old.get(k)!r} then, {pins.get(k)!r} now" for k in COMPARABLE_PINS if old.get(k) != pins.get(k)]
    if diff:
        raise ReferenceError(f"reference {compare.get('compareId')} is not comparable ({'; '.join(diff)}): "
                             f"measure {name} again")
    return {"compare": compare, "meta": meta,
            "fingerprints": ((compare.get("probeFingerprints") or {}).get(name) or {})}


def stage(reference_dir: Path, ref: dict[str, Any], name: str, compare_dir: Path,
          current: dict[str, str], probe_ids: list[str]) -> dict[str, Any]:
    """Copy the reusable part of the reference into `compare_dir/targets/<name>/`.

    Returns the `reference` block for compare.json: where it came from and which probes are stale.
    """
    source = reference_dir / "targets" / name
    dest = compare_dir / "targets" / name
    (dest / "probes").mkdir(parents=True, exist_ok=True)
    shutil.copy2(source / "run.json", dest / "run.json")
    reused, stale = [], []
    for pid in probe_ids:
        probe_dir = source / "probes" / pid
        if probe_dir.is_dir() and ref["fingerprints"].get(pid) and ref["fingerprints"].get(pid) == current.get(pid):
            shutil.copytree(probe_dir, dest / "probes" / pid, dirs_exist_ok=True)
            reused.append(pid)
        else:
            stale.append(pid)
    return {"compareId": ref["compare"].get("compareId"), "startedAt": ref["compare"].get("startedAt"),
            "target": name, "reused": len(reused), "staleProbes": stale}


def _read(path: Path) -> dict[str, Any] | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None

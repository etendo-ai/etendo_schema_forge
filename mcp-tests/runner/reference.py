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
  reused and the run is refused, because no probe of it compares;
* `python -m runner.reference check` reads the reference target's live `tools/list` (no LLM, no
  write) and compares its digest with the reference's: a vendor that added, removed or rewrote a
  tool makes the weekly CI measure that side again instead of reusing it.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import shutil
import sys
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


#: `check` exit codes: the reference still describes the live server / it no longer does / unknown.
UNCHANGED, CHANGED, ERROR = 0, 3, 2
_SHOWN = 10


def catalogue_change(reference_dir: Path, name: str, live: dict[str, Any]) -> dict[str, Any]:
    """Compare the live `describe_server` of target `name` with the reference's recorded catalogue."""
    run = _read(reference_dir / "targets" / name / "run.json") or {}
    server = run.get("server") or {}
    then = (server.get("catalogue") or {}).get("sha")
    now = (live.get("catalogue") or {}).get("sha")
    before, after = set(server.get("tools") or []), set(live.get("tools") or [])
    return {"changed": not then or then != now, "referenceSha": then, "liveSha": now,
            "added": sorted(after - before), "removed": sorted(before - after)}


async def _check(target: dict[str, Any], reference_dir: Path) -> int:
    from .mcp_client import describe_server  # the network client only when checking

    try:
        live = await describe_server(target)
    except Exception as exc:  # noqa: BLE001 - reported; the caller decides what unknown means
        print(f"could not read {target['name']!r}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return ERROR
    change = catalogue_change(reference_dir, target["name"], live)
    if not change["changed"]:
        print(f"{target['name']}: catalogue unchanged ({change['liveSha']})")
        return UNCHANGED
    moves = [f"+{t}" for t in change["added"]] + [f"-{t}" for t in change["removed"]]
    shown = ", ".join(moves[:_SHOWN]) + (f" and {len(moves) - _SHOWN} more" if len(moves) > _SHOWN else "")
    print(f"{target['name']}: catalogue changed {(change['referenceSha'] or 'none')[:12]} -> {(change['liveSha'] or '')[:12]}"
          + (f": {len(change['added'])} tool(s) added, {len(change['removed'])} removed ({shown})" if moves
             else " (same tool names: descriptions or schemas changed)"))
    return CHANGED


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="mcp-reference", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    check = sub.add_parser("check", help="Exit 0 if the reference still matches the live catalogue, 3 if not, 2 unknown")
    check.add_argument("--target", required=True)
    check.add_argument("--reference", required=True, help="The cached comparison directory")
    check.add_argument("--config", help="Path to config.toml")
    args = parser.parse_args(argv)

    from . import config as cfg
    from .mcp_client import AuthError, preflight

    try:
        target = cfg.target_settings(cfg.load_config(args.config), args.target)
        preflight(target, interactive=False)
    except (AuthError, KeyError, ValueError) as exc:
        print(f"cannot check {args.target!r}: {exc}", file=sys.stderr)
        return ERROR
    return asyncio.run(_check(target, Path(args.reference)))


def _read(path: Path) -> dict[str, Any] | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


if __name__ == "__main__":
    sys.exit(main())

---
name: ecspresso-audit
description: Evaluate how well ECSpresso fits a TypeScript application. Use when asked whether an app is fighting the framework, missing a built-in plugin, paying unnecessary integration costs, or exposing a gap worth fixing upstream. Compare alternatives when the choice of framework is in question.
---

# Audit an ECSpresso integration

Answer the decision the developer faces. They may need to keep an adapter,
simplify a feature after an upgrade, or choose what should own a whole
simulation. For an evaluation, deliver findings only. For normal feature
implementation, use the `ecspresso` skill. Library maintenance follows the
ECSpresso repository's own instructions.

## Trace the cost

1. **Establish the baseline.** Identify the consuming package, revision, runtime
   and target platforms. Compare its declared range, workspace lock and resolved
   installation. The `ecspresso` skill offers a read-only installation inspector.
   Check the installed export map, public declarations, changelog and actual
   plugin registration before claiming a feature is available. Report source
   aliases, version mismatches and missing evidence. Separate options available
   today from those requiring an upgrade, new peers or a different runtime.
2. **Follow a representative operation.** For a focused question, trace one
   failure or expensive path. For broader reviews, sample a path where ECS
   helps and one where the application does substantial work around it. Follow
   authoritative state from input through writers, readers and visible effects.
   Check phases, command playback, event timing, screen gates and cleanup where
   relevant. Look beyond query declarations for writes through aliases, helpers
   and resources.
3. **Identify what the extra work buys.** Look for duplicated ordering, state
   mirrored both ways, rebuilding indexes, repeated type declarations or
   escape hatches. Count copies, scans, allocation or edits across files where
   useful. Credit benefits such as stable save identities, inferred types,
   deterministic replay, independent entity lifetimes or plugin cleanup.
   A pure domain function inside a system can already be the simplest design.

## Test the explanation

For each material finding, identify the smallest change that would remove the
cost while preserving the behavior. Distinguish these cases.

| Cause | Evidence to seek |
| --- | --- |
| Application design | Two owners diverge, a command is observed before playback, or a gate is missing. Trace the responsible writer and the first incorrect observation. |
| Underused feature | An exported API or built-in plugin provides the required semantics in this installation. Check timing, data shape, ownership and peer dependencies. |
| Obsolete workaround | The original constraint can be reproduced on the old version but is resolved on the current one. Verify the replacement under the same scenario. |
| Framework gap | A minimal consumer still needs the workaround after trying the supported path. Identify the missing guarantee and which other apps would benefit. |
| Simpler boundary | A resource, a plain function or a smaller integration preserves the outcome with less synchronization or coupling. Name what the app would then own. |

For example, two ships at the same coordinates can be assigned to different
planets. If combat groups ships by destination and orbit state, compare the
scan with grouping by planet ID. If the rule is proximity, check that the
spatial index includes those ships and refreshes before selection. Replay a
ship crossing into range and a tie between two targets. Include the cost of
maintaining the index. A scan can be preferable for a small fleet.

Use [controlled comparisons](comparisons.md) for performance claims, competing
frameworks or architectural alternatives. For a suspected upstream gap, check
later releases and search [open and closed issues](https://github.com/DeeGeeGames/ecspresso/issues?q=is%3Aissue)
and related PRs by symptom and API. Distinguish an existing solution, pending
work and a new proposal. State which checks were unavailable.

## Give a decision

Lead with what to keep or change and why. Prioritize by impact and confidence.
For each finding give a source location or reproduction, observed cost,
recommended alternative, tradeoff and a way to verify the result. Label
unmeasured hypotheses. Explain what evidence would change the recommendation.

For a library proposal, separate documentation, plugin and core changes from
later adoption in the app. Include the smallest reproducer, desired behavior
and related issues. Only file or update issues, modify the app or change
dependencies when authorized.

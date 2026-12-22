# Compare equivalent workloads

Choose the smallest experiment that could change the recommendation. A code
trace can establish duplicate ownership. A claim about frame cost requires
measurement on the path in question.

## Separate the framework from the integration

Start with the existing path. Compare one plausible alternative at a time.
For example, if combat data is reconciled into ECS entities every tick, run
the same domain step directly, as one system over a resource, and through the
current reconciliation path. This separates scheduling from copying and
per-entity work. Include equivalent lifecycle and presentation work or
explicitly bound the comparison to the shared simulation.

For other frameworks compare who owns scheduling, inputs, pause, assets,
rendering, disposal and save conversion. Distinguish a greenfield choice from
the migration decision, including code to replace, behavior to preserve,
runtime support, bundle cost and ongoing maintenance. Label unbuilt options
as design estimates.

## Prove equivalence before timing

- Start each variant from fresh identical state. Replay the same seeded
  workload, inputs, update deltas, fixed steps and entity churn. Include a
  representative quiet case and a stressful case when scale matters.
- Check meaningful intermediate and final state, event order, removals and
  externally visible IDs or decisions. Explain any numeric tolerance. Verify
  that each path actually did the work. A different result is a behavior
  finding, so resolve it or report the mismatch before ranking timings.
- Keep setup, validation and logging outside the timed section unless they are
  the cost being investigated. Include required index rebuilds, conversions,
  command playback and cleanup at the same cadence as the application.

## Bound the conclusion

Warm up each variant, interleave repeated runs and keep runtime, build settings
and hardware fixed. Use diagnostics when available to localize expensive work,
then confirm with equal instrumentation across variants. Report the measured
unit, sample count, median, spread and any order sensitivity. Distinguish
elapsed whole-update time from individual system timings.

A headless result describes that workload. For a frame-pacing claim replay
the production scene on the target runtime and check rendering, input
latency and stalls separately. If results overlap or the environment is too
noisy, give the uncertainty and the next useful measurement.

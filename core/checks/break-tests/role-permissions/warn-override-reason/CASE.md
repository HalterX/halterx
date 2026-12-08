# Outside the zone with a reason: warning only

Dev 2 changes `tests/acceptance/` with `Override-reason:`. T8 does not block, it only warns (T1 in stage 3 requires QA's approval). The `warn-` case shows this is a warning, not a failure.

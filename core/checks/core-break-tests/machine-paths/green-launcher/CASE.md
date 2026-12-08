# Green: the script calls the harness through the launcher

The changed script runs `node .harness/run.mjs gate --fast`, which finds HalterX at run time. No added line holds the path
of `.harness/halterx.local`. The check must not report red.

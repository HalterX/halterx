# Nested zones: the last matching zone decides

Acceptance tests live in `src/acceptance/`, declared after `src/**`. Dev 2 changes a file there. The broad zone `src/**` (dev) does not open the nested zone `src/acceptance/**` (qa), like the last-matching-line rule of CODEOWNERS. T8 must block.

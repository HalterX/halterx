# Red: a script calls HalterX by this machine's path

`.harness/halterx.local` says HalterX is at `C:/HalterX-test`. A changed script runs the gate through
`c:\halterx-test\core\cli.mjs` (lower case, backslashes) instead of the project's launcher. The core's K14 only
knows paths to Halter, so the line is found by HalterX's part of K14 alone. The check must report red.

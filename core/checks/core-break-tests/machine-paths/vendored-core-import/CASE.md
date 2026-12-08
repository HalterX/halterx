# Red: a QA script imports a file of the core pinned inside HalterX

On a linked clone `.harness/halterx.local` names HalterX and `.harness/halter.local` names the core inside it
(`<HalterX>/vendor/halter`). A new acceptance script imports the core's screenshot tool by a `file:///` URL with `%20`
for the space. Both parts of K14 find the line; it must be reported (once, with HalterX's message: tested in core/gate.test.mjs).

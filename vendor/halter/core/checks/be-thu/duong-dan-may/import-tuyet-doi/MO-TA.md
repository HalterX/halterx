Red case for K14: a project's QA script imports Halter's evidence tool by an absolute file:/// URL to Halter on this machine
(`.harness/halter.local` says Halter is at `C:/Halter-thu`). This is the real fault of debt 19: the web sample project committed
such an import, which breaks on any other machine. The check must report red on the import line.

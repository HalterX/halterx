Red case for K14: a script that used the launcher is changed to call Halter's gate by the machine path, written in lower
case with escaped backslashes (`c:\halter-thu\core\gate.mjs`) while `.harness/halter.local` says `C:/Halter-thu`.
The comparison ignores case and slash style, so the check must report red on the changed line.

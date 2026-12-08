# Green: the evidence of a work item tells what happened on this machine

QA commits the evidence of AC-01. A stack trace in it names a file of HalterX on the QA's machine. Evidence and logs are
records nobody runs or follows later, so the check skips them (`.harness/work-items/*/evidence/**`, `*.jsonl`, `*.log`).

Green case for K14: records hold the machine path because they tell what happened on this machine. QA's evidence carries a
stack trace thrown inside Halter's evidence tools, and a cost log line names the command that ran. Nobody runs or follows
these later, and blocking them would stop QA from committing its evidence (seen on mascot-ai). Records are
`.harness/viec/**`, `*.jsonl` and `*.log`, so the check must not report red.

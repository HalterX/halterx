# Working with HalterX, role by role

What each person does with HalterX today. Read [concepts.md](concepts.md) first for items, zones, branches and the gate. Parts marked **(planned)** are designed but not released yet; until then the team does them by hand or with the platform's own approvals.

In the examples the story is `ABC-101`.

## Everyone

Once per machine and per version: [install the plugin](install.md#1-install-on-each-machine-everyone-once-per-version). After each clone: `/harness:setup`.

The daily loop:

1. **Claim** the item you will work on: `/harness:claim ABC-101/s1`. If someone holds it, the command says who; pick another item or talk to them.
2. **Branch** with the name the command printed, from the right base (see the table in [concepts.md](concepts.md#branches)): `git switch -c slice/ABC-101-s1 origin/story/ABC-101`.
3. **Work**, yourself or with your role's agent: `/harness:run dev ABC-101/s1 --prompt "<what to do>"` (on macOS and Linux, `node .harness/run.mjs run dev ABC-101/s1 --prompt "…"` in your own terminal). Watch the agent's session; stop it with Esc when it goes wrong. The agent commits for itself.
4. **Commit** your own changes from your own terminal, ending the message with `Agent: human`: `git commit -m "<what>" -m "Agent: human"`. The gate runs before each commit. When it is red, read the fix it gives; never use `--no-verify`.
5. **Open a merge request or pull request** into the branch's target. CI runs the gate again; the platform asks the right people to approve (CODEOWNERS).
6. When the work is merged or abandoned, **release** the item if it is still yours: `/harness:claim release ABC-101/s1`.

`/harness:claim status` shows who holds what.

## PO

- You approve what the product should do: changes to `docs/requests/**` and `docs/prd/**` need your approval (with a BA for specs, as your project sets it).
- You approve changes to `.harness/team.json` with the SM.
- You accept a story by approving the merge request or pull request of `story/ABC-101` into `main`, after QA has signed off quality.
- Checkpoints that HalterX checks for you (the order of approvals, who may accept on your behalf, records of each decision) are **(planned)**: until then, the platform's approvals are the record.

## PM

- Write requests in `docs/requests/` yourself, or with the PM agent on a story: `/harness:run pm ABC-101`.
- The PM agent splits the work among the other roles, keeps the status of items and prepares the acceptance report; it writes no product code.
- An inbox that hands each step to the next person, and sprint plans that HalterX checks, are **(planned)**.

## BA

1. `/harness:claim ABC-101/ba`, then branch `prd/ABC-101` from `main`.
2. Write the spec in `docs/prd/`, yourself or with `/harness:run ba ABC-101/ba`. The BA agent restates the idea, asks about unclear points and writes acceptance criteria (`AC-01`, `AC-02`…); it makes no product decision for the PO.
3. Open a merge request or pull request into `main` as a draft; mark it ready when you have reviewed it. QA and the Tech Lead review it, the PO approves.

## Tech Lead

- **Architecture and slices.** `/harness:claim ABC-101/arch`, branch `arch/ABC-101` from `main`, write `docs/architecture.md` and the plan of slices with the architect agent (`/harness:run architect ABC-101/arch`). It chooses the framework, the data model and the boundaries, splits the story into small slices that can be verified one by one, and scaffolds the skeleton. You approve its merge request.
- **The story branch.** When a story has two slices or more, create `story/ABC-101` from `main` once `arch/ABC-101` is merged. A story with one slice has no story branch.
- **Code reviews.** You or another Dev review each slice's merge request; never the person who wrote it or supervised the agent that wrote it.
- **Settings.** You approve changes to `.harness/config.json` (zones, commands), the launcher, the git hooks and `.claude/settings.json`, with the SM.

## Dev

1. Claim a slice whose dependencies are merged: `/harness:claim ABC-101/s2`.
2. Branch `slice/ABC-101-s2` from `story/ABC-101` (or from `main` for a one-slice story).
3. Write the code and its unit tests yourself, or with `/harness:run dev ABC-101/s2`. The dev agent works only in the code zone, fixes what the gate reports, and never edits specs or acceptance tests. Several Devs, each with their own agent, work on different slices at the same time.
4. Open a merge request or pull request into `story/ABC-101` (into `main` for a one-slice story: that request is then the one the PO accepts). The `--full` gate must be green; another Dev or the Tech Lead reviews.

## QA

1. `/harness:claim ABC-101/qa`, branch `qa/ABC-101` from `story/ABC-101` (from the slice branch for a one-slice story).
2. Write the acceptance tests in `tests/acceptance/`, yourself or with `/harness:run qa ABC-101/qa`. The QA agent drives the real app like a user and collects evidence for each criterion in `.harness/work-items/ABC-101/evidence/`; it never edits product code.
3. Open a merge request or pull request into `story/ABC-101` (into the slice branch for a one-slice story). You approve acceptance tests and sign off the quality of the story before the PO accepts it.
4. When code changes after your run, the evidence is out of date: run again.

## SM

- **Install** HalterX into the product repository and keep `.harness/team.json` true to the team: [install.md](install.md).
- **Platform settings**, with the Tech Lead: [gitlab.md](gitlab.md) or [github.md](github.md); check them with `/harness:platform-check` after any change.
- **Groups or teams** of each role on the platform must match `team.json`: CODEOWNERS names them, and CI turns red when CODEOWNERS and `team.json` disagree.
- **Claims.** The ledger lets only you release an item someone else holds, with a reason (for someone who left or is away). The command for it is **(planned)**: today `/harness:claim release` releases only your own items.
- **Upgrades** of HalterX, through a change request: [install.md](install.md#upgrading).
- **Agent accounts.** Each person who runs agents needs an agent account on the platform, its email in `team.json` (`agent_git_email`) and its signing key on their machine (`git config halterx.agentSigningKey`).

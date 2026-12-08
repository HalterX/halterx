// GitHub (DEC 0008): the variables and the event file a workflow job reads, and the words people see.
// https://docs.github.com/actions/reference/variables-reference
// https://docs.github.com/webhooks/webhook-events-and-payloads (push: "before"; every event: "repository.default_branch")

export const name = 'github';

/** Words in messages: "{cr}", "{changeRequest}", "{platform}" in core/i18n are filled from here. */
export const words = {
  platform: 'GitHub',
  cr: 'PR',
  changeRequest: 'pull request',
  ciFile: '.github/workflows/halterx.yml',
  ciTemplate: '.github/workflows/halterx.yml',
  ciPin: 'the @v ref of the HalterX workflow in .github/workflows/halterx.yml',
  ownersGroup: 'GitHub team',
  ciRun: 'workflow run',
  ciGuide: 'docs/guide/github.md',
  ciSettings: 'image access, the required status check "gate", branch rules',
};

/** The variable that carries each value, for messages when a job lacks it. */
export const variables = { targetBranch: 'GITHUB_BASE_REF', before: 'GITHUB_EVENT_PATH ("before" of the push event)' };

const EVENTS = { pull_request: 'change-request', pull_request_target: 'change-request', push: 'push', schedule: 'schedule', workflow_dispatch: 'manual' };

/**
 * { event, branch, targetBranch, before, defaultBranch } of the workflow run; null where GitHub gives nothing. The push's
 * previous head and the default branch come from the event file (GITHUB_EVENT_PATH), read with readFile(path).
 */
export function ciContext(env, { readFile }) {
  let payload = {};
  if (env.GITHUB_EVENT_PATH) {
    try {
      payload = JSON.parse(readFile(env.GITHUB_EVENT_PATH)) ?? {};
    } catch {
      payload = {};
    }
  }
  const event = EVENTS[env.GITHUB_EVENT_NAME] ?? null;
  const isChangeRequest = event === 'change-request';
  const onBranch = env.GITHUB_REF_TYPE !== 'tag';
  return {
    event,
    branch: (isChangeRequest ? env.GITHUB_HEAD_REF : onBranch ? env.GITHUB_REF_NAME : null) || null,
    targetBranch: (isChangeRequest && env.GITHUB_BASE_REF) || null,
    before: (event === 'push' && payload.before) || null,
    // A scheduled run always runs on the default branch.
    defaultBranch: payload.repository?.default_branch || (event === 'schedule' ? env.GITHUB_REF_NAME : null) || null,
  };
}

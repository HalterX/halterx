// GitLab (spec 6.7, DEC 0008): the variables a pipeline job reads, and the words people see.
// https://docs.gitlab.com/ci/variables/predefined_variables/

export const name = 'gitlab';

/** Words in messages: "{cr}", "{changeRequest}", "{platform}" in core/i18n are filled from here. */
export const words = {
  platform: 'GitLab',
  cr: 'MR',
  changeRequest: 'merge request',
  ciFile: '.gitlab-ci.yml',
  ciTemplate: 'ci/project.gitlab-ci.yml',
  ciPin: 'the include ref and HALTERX_IMAGE in .gitlab-ci.yml',
  ownersGroup: 'GitLab group',
  ciRun: 'pipeline',
  ciGuide: 'docs/guide/gitlab.md',
  ciSettings: 'image, Pipelines must succeed, protected branches',
};

/** The variable that carries each value, for messages when a job lacks it. */
export const variables = { targetBranch: 'CI_MERGE_REQUEST_TARGET_BRANCH_NAME', before: 'CI_COMMIT_BEFORE_SHA' };

const EVENTS = { merge_request_event: 'change-request', push: 'push', schedule: 'schedule', web: 'manual', api: 'manual', trigger: 'manual' };

/** { event, branch, targetBranch, before, defaultBranch } of the pipeline; null where GitLab gives nothing. */
export function ciContext(env) {
  return {
    event: EVENTS[env.CI_PIPELINE_SOURCE] ?? null,
    branch: env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME || env.CI_COMMIT_BRANCH || null,
    targetBranch: env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME || null,
    before: env.CI_COMMIT_BEFORE_SHA || null,
    defaultBranch: env.CI_DEFAULT_BRANCH || null,
  };
}

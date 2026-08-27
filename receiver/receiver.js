/*
Copyright 2026 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
*/

const openwhisk = require('openwhisk');
const utils = require('../utils.js');

/*
 * Thin GitHub webhook receiver. This becomes the GitHub App's Webhook URL
 * (in place of cla-checker). Its only job is to:
 *   1. cheaply decide whether this event is one we act on,
 *   2. dispatch cla-checker asynchronously (non-blocking), and
 *   3. return 202 to GitHub immediately, well inside GitHub's ~10s window.
 *
 * It NEVER calls the Checks API, so it cannot pass/fail a PR. The PR's
 * `Adobe CLA Signed?` check is only ever set by cla-checker -> cla-setgithubcheck.
 */

const valid_pr_events = ['opened', 'reopened', 'synchronize'];

async function main (params) {
  // ---- (optional hardening) verify the GitHub webhook HMAC here. ----
  // Requires deploying this action with raw-body handling (--web raw) so we can
  // HMAC the exact bytes GitHub signed, plus a webhook secret in config.json.
  // The current cla-checker does no signature check, so this is left as a
  // clearly-marked TODO rather than silently changing the security posture.
  // if (!verify_signature(params, config.githubWebhookSecret)) {
  //   return { statusCode: 401, body: 'invalid signature' };
  // }

  // Same guard cla-checker uses today (checker.js:24-33) -- cheap, no I/O.
  const isMergeQueue = params.merge_group && params.action === 'checks_requested';
  const isValidPrEvent = params.pull_request && valid_pr_events.includes(params.action);

  if (!isMergeQueue && !isValidPrEvent) {
    return {
      statusCode: 202,
      body: 'Ignored: not a PR (re)open/synchronize or a merge_group checks_requested event'
    };
  }

  // Strip Adobe I/O Runtime web-action metadata so we forward only the GitHub
  // payload to the checker (which reads params.action, params.pull_request,
  // params.installation, params.repository, params.sender, params.merge_group).
  const {
    __ow_headers, __ow_method, __ow_path, __ow_body, __ow_query,
    ...payload
  } = params;

  const ow = openwhisk();
  try {
    await ow.actions.invoke({
      name: utils.CHECKER, // 'cla-checker' (or 'cla-checker-stage' in staging)
      blocking: false,     // fire-and-forget: returns an activation id, not the result
      result: false,
      params: payload
    });
  } catch (e) {
    // We still 202 GitHub so it doesn't treat this as a failed delivery and so
    // the retry behavior stays predictable. The dispatch error is captured in
    // this receiver's own activation record for debugging.
    return {
      statusCode: 202,
      body: `Accepted, but failed to dispatch cla-checker: ${e}`
    };
  }

  return {
    statusCode: 202,
    body: 'Accepted; CLA check dispatched asynchronously.'
  };
}

exports.main = main;

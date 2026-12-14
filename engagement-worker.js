'use strict';

// CEASER ENGAGEMENT worker bridge.
// This is intentionally separate from webpoller.js, which handles WhatsApp pairing.
// It only receives campaign-review requests and acknowledges receipt. It does not
// generate followers, likes, views, reactions, or perform automated account activity.

const DEFAULT_INTERVAL = 4000;

function startEngagementWorker(options = {}) {
  const baseUrl = String(
    options.url || process.env.ENGAGEMENT_URL || ''
  ).trim().replace(/\/+$/, '');
  const secret = String(
    options.secret || process.env.ENGAGEMENT_POLL_SECRET || ''
  ).trim();
  const interval = Math.max(2000, Number(options.interval) || DEFAULT_INTERVAL);

  if (!baseUrl) {
    console.log('[engagement-worker] ENGAGEMENT_URL is not set; worker not started.');
    return null;
  }
  if (!secret) {
    console.log('[engagement-worker] ENGAGEMENT_POLL_SECRET is not set; worker not started.');
    return null;
  }
  if (typeof fetch !== 'function') {
    console.error('[engagement-worker] Node.js 18+ with global fetch is required.');
    return null;
  }

  let stopped = false;
  let busy = false;
  let timer = null;

  async function poll() {
    if (stopped || busy) return;
    busy = true;

    try {
      const response = await fetch(baseUrl + '/api/pending-jobs', {
        method: 'GET',
        headers: { 'x-poll-secret': secret, accept: 'application/json' },
        signal: AbortSignal.timeout(15000)
      });

      if (!response.ok) {
        const detail = (await response.text()).slice(0, 180);
        throw new Error('Poll failed (' + response.status + '): ' + detail);
      }

      const jobs = await response.json();
      if (!Array.isArray(jobs)) throw new Error('Unexpected pending-jobs response.');

      for (const job of jobs) {
        if (stopped) break;

        // Only accept the campaign-review job type. Never execute bot actions.
        if (!job || job.type !== 'campaign_review' || typeof job.id !== 'string') {
          console.warn('[engagement-worker] Ignored unsupported job.');
          continue;
        }

        const result = await fetch(
          baseUrl + '/api/job/' + encodeURIComponent(job.id) + '/result',
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-poll-secret': secret,
              accept: 'application/json'
            },
            body: JSON.stringify({
              success: true,
              message: 'Campaign request received for manual review. No automated engagement was performed.'
            }),
            signal: AbortSignal.timeout(15000)
          }
        );

        if (!result.ok) {
          const detail = (await result.text()).slice(0, 180);
          throw new Error('Result update failed (' + result.status + '): ' + detail);
        }

        console.log('[engagement-worker] Campaign ' + job.id + ' acknowledged for manual review.');
      }
    } catch (error) {
      console.error('[engagement-worker] ' + (error.message || error));
    } finally {
      busy = false;
    }
  }

  console.log('[engagement-worker] Connected to ' + baseUrl);
  poll();
  timer = setInterval(poll, interval);

  return function stopEngagementWorker() {
    stopped = true;
    if (timer) clearInterval(timer);
    console.log('[engagement-worker] Stopped.');
  };
}

module.exports = startEngagementWorker;
module.exports.start = startEngagementWorker;

if (require.main === module) {
  startEngagementWorker();
}

import { getCompanyDataPayload } from './db';
import { holidayAllowsDispatch } from './holidayPolicy';
import { dispatchTenantTelegramAlert } from './telegramDispatch';
import { tickJobQueue, QueueTickSummary } from './jobQueueService';
import cron, { ScheduledTask } from 'node-cron';
import {
  getAllScheduledPosts,
  getAllCompanies,
  getAllLeads,
  getCompanyReviews,
  getCompanyById,
  getCompanyIntegration,
} from './db';
import { executePublishingJob } from './publishingEngine';
import { isGlobalEmergencyStopActive, isGlobalEmergencyStopActiveAsync, runAutonomousCycle } from './autonomousEngine';
import { evaluateSchedulerAuthorization } from './security';

function getDashboardUrl(): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.origin;
    } catch {
      // Fall back to default
    }
  }
  return 'https://bga.aaditechs.in';
}

async function sendTenantScheduledAlert(companyId: string, message: string): Promise<boolean> {
  if (!companyId) return false;
  const integration = await getCompanyIntegration(companyId, 'telegram_bot');
  if (!integration) return false;
  const res = await dispatchTenantTelegramAlert(integration, companyId, message);
  return res.success === true;
}

// Global registration guard for development hot-reloads and container lifecycles
declare global {
  // eslint-disable-next-line no-var
  var __abga_scheduler_started: boolean | undefined;
  // eslint-disable-next-line no-var
  var __abga_cron_tasks: ScheduledTask[] | undefined;
}

interface SchedulerStatus {
  running: boolean;
  tasksCount: number;
  lastPublishRun?: string;
  lastDailyDigestRun?: string;
  lastHourlyReminderRun?: string;
  stats: {
    totalPostsPublished: number;
    totalDailyDigestsSent: number;
    totalHourlyRemindersSent: number;
  };
}

const schedulerStatus: SchedulerStatus = {
  running: false,
  tasksCount: 0,
  stats: {
    totalPostsPublished: 0,
    totalDailyDigestsSent: 0,
    totalHourlyRemindersSent: 0,
  },
};

/**
 * Interpret legacy wall-clock schedules in Asia/Kolkata, independently of server TZ.
 * Explicit offsets are respected. Invalid or ambiguous values never become due.
 */
export function resolveScheduledTimestamp(
  scheduledDate?: string | null,
  scheduledTime?: string | null,
  timeSlot?: string | null
): number | null {
  const date = typeof scheduledDate === 'string' ? scheduledDate.trim() : '';
  if (!date) return null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
  const full = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?)(Z|[+-]\d{2}:\d{2})?$/i;
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i;
  const validDate = (value: string): boolean => {
    if (!dateOnly.test(value)) return false;
    const epoch = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 10) === value;
  };
  const parseFull = (value: string): number | null => {
    const match = value.match(full);
    if (!match || !validDate(match[1])) return null;
    const [h, m, sec = '0'] = match[2].split(':');
    if (+h > 23 || +m > 59 || +sec >= 60) return null;
    const epoch = Date.parse(match[1] + 'T' + match[2] + (match[3] || '+05:30'));
    return Number.isFinite(epoch) ? epoch : null;
  };
  if (!dateOnly.test(date)) return parseFull(date);
  if (!validDate(date)) return null;

  // Old rows sometimes stored "Immediate" alongside a real time_slot.
  const explicit = scheduledTime?.trim() || '';
  const raw = !explicit || explicit.toLowerCase() === 'immediate' ? timeSlot?.trim() || '' : explicit;
  const fullTime = raw.match(full);
  if (fullTime) return fullTime[1] === date ? parseFull(raw) : null;
  const match = raw.match(clock);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] || 0);
  const meridiem = match[4]?.toUpperCase();
  if (minute > 59 || second > 59 || (meridiem ? hour < 1 || hour > 12 : hour > 23)) return null;
  if (meridiem) hour = hour % 12 + (meridiem === 'PM' ? 12 : 0);
  const pad = (value: number) => String(value).padStart(2, '0');
  return parseFull(date + 'T' + pad(hour) + ':' + pad(minute) + ':' + pad(second));
}

export function isScheduledTimePassed(
  scheduledDate?: string | null,
  scheduledTime?: string | null,
  timeSlot?: string | null
): boolean {
  const timestamp = resolveScheduledTimestamp(scheduledDate, scheduledTime, timeSlot);
  return timestamp !== null && timestamp <= Date.now();
}

/**
 * JOB A: Auto-publish scheduled content posts.
 * Runs every 5 minutes. Finds content_posts with status='scheduled' whose
 * scheduled_date has passed, flips them to status='published', and sends a
 * Telegram notification confirming auto-publish.
 */
export async function runAutoPublishJob(): Promise<{
  processed: number;
  publishedCount: number;
  publishedPosts: Array<{ id: string; title: string; companyId: string }>;
}> {
  const timestamp = new Date().toISOString();
  schedulerStatus.lastPublishRun = timestamp;
  console.log(`[Scheduler:AutoPublish] [${timestamp}] Checking scheduled content posts...`);

  if (await isGlobalEmergencyStopActiveAsync()) {
    console.warn('[Scheduler:AutoPublish] Auto-publishing skipped: Global Emergency Kill Switch is ACTIVE.');
    return {
      processed: 0,
      publishedCount: 0,
      publishedPosts: [],
    };
  }

  const scheduledPosts = await getAllScheduledPosts();
  const publishedPosts: Array<{ id: string; title: string; companyId: string }> = [];

  for (const post of scheduledPosts) {
    if (isScheduledTimePassed(post.scheduled_date, post.scheduled_time, post.time_slot)) {
      try {
        // Evaluate the authoritative post again inside the publishing engine, not just the cron snapshot.
        const jobResult = await executePublishingJob(post, {
          triggeredBy: 'scheduler',
          scheduledGuard: async (currentPost) => {
            if (isGlobalEmergencyStopActive() || !currentPost.company_id ||
                !isScheduledTimePassed(currentPost.scheduled_date, currentPost.scheduled_time, currentPost.time_slot)) return false;
            const comp = await getCompanyById(currentPost.company_id);
            return Boolean(comp?.autopilot_enabled) && !isGlobalEmergencyStopActive() && await holidayAllowsDispatch(currentPost.company_id, getCompanyDataPayload);
          },
        });

        if (jobResult.overallStatus === 'PUBLISHED') {
          publishedPosts.push({
            id: post.id,
            title: post.title || post.caption.slice(0, 40),
            companyId: post.company_id,
          });

          schedulerStatus.stats.totalPostsPublished += 1;
          console.log(
            `[Scheduler:AutoPublish] Successfully published post "${post.id}" ("${post.title || post.caption.slice(0, 30)}") for company "${post.company_id}". Providers: ${jobResult.message}`
          );

          // Fetch company details for rich Telegram alert
          let compName = post.company_id;
          try {
            const comp = await getCompanyById(post.company_id);
            if (comp?.name) compName = comp.name;
          } catch {}

          const mediaBadge = post.video_url ? '\n🎬 *Format:* 15-Second Remotion MP4 Reel Video' : '';
          const platforms = jobResult.platformResults.filter(result => result.status === 'PUBLISHED').map(result => result.platform);

          const alertMsg = `🚀 *AUTONOMOUS ENGINE: POST PUBLISHED!*

🏢 *Business:* ${compName}
📝 *Title:* ${post.title || 'Campaign Update'}
🏷️ *Platforms:* ${platforms.join(', ')}${mediaBadge}
⏰ *Scheduled For:* ${post.scheduled_date} ${post.scheduled_time || post.time_slot || ''}
💬 *Caption Preview:* "${post.caption.slice(0, 140)}${post.caption.length > 140 ? '...' : ''}"

⚡ Published autonomously by ABGA Autopilot Engine. Status: ${jobResult.overallStatus}`;

          // Send tenant-scoped Telegram alert confirming verified auto-publish
          sendTenantScheduledAlert(post.company_id, alertMsg).catch((err) => {
            console.warn('[Scheduler:AutoPublish] Telegram alert dispatch notice:', err?.message);
          });
        } else if (jobResult.overallStatus === 'SKIPPED_ALREADY_PUBLISHED') {
          console.log(`[Scheduler:AutoPublish] Post "${post.id}" was already published. Skipped duplicate dispatch.`);
        } else if (jobResult.overallStatus === 'SKIPPED_NOT_ELIGIBLE' || jobResult.overallStatus === 'IN_PROGRESS') {
          console.log(`[Scheduler:AutoPublish] Deferred post "${post.id}": ${jobResult.message}`);
        } else if (jobResult.overallStatus === 'UNKNOWN') {
          console.warn(
            `[Scheduler:AutoPublish] Post "${post.id}" provider status is UNKNOWN (timeout/unconfirmed): ${jobResult.message}. Post marked as UNKNOWN.`
          );
        } else {
          console.warn(
            `[Scheduler:AutoPublish] Post "${post.id}" failed auto-publish requirements: ${jobResult.message}. Post marked as FAILED.`
          );
        }
      } catch (err: any) {
        console.error(`[Scheduler:AutoPublish] Failed to execute publishing job for post ${post.id}:`, err?.message);
      }
    }
  }

  console.log(
    `[Scheduler:AutoPublish] Finished. Examined ${scheduledPosts.length} posts, verified published ${publishedPosts.length}.`
  );

  return {
    processed: scheduledPosts.length,
    publishedCount: publishedPosts.length,
    publishedPosts,
  };
}

/**
 * JOB B: Compile and send Daily Morning Digest.
 * Runs once daily (e.g. 8:00 AM IST).
 * For each company: compiles new leads count (last 24h), new reviews count (last 24h),
 * and average rating change, and dispatches via sendTelegramPushAlert.
 */
export async function runDailyDigestJob(): Promise<{
  companiesProcessed: number;
  digestsSent: number;
}> {
  const timestamp = new Date().toISOString();
  schedulerStatus.lastDailyDigestRun = timestamp;
  console.log(`[Scheduler:DailyDigest] [${timestamp}] Generating morning business digests...`);

  if (await isGlobalEmergencyStopActiveAsync()) {
    console.warn('[Scheduler:DailyDigest] Skipped: Global Emergency Kill Switch is ACTIVE.');
    return { companiesProcessed: 0, digestsSent: 0 };
  }

  const companies = await getAllCompanies();
  const now = Date.now();
  const twentyFourHoursMs = 24 * 60 * 60 * 1000;
  let digestsSent = 0;

  for (const comp of companies) {
    try {
      if (!comp.autopilot_enabled || isGlobalEmergencyStopActive() || !(await holidayAllowsDispatch(comp.id, getCompanyDataPayload))) {
        continue;
      }
      // 1. Inbound Leads in last 24h
      const allLeads = await getAllLeads(comp.id);
      const recentLeads = allLeads.filter((l) => {
        if (!l.created_at) return false;
        const leadTime = new Date(l.created_at).getTime();
        return !isNaN(leadTime) && (now - leadTime) <= twentyFourHoursMs;
      });

      // 2. Reviews in last 24h and rating statistics
      const allReviews = await getCompanyReviews(comp.id);
      const recentReviews = allReviews.filter((r) => {
        let revTime = r.created_at ? new Date(r.created_at).getTime() : 0;
        if (!revTime || isNaN(revTime)) {
          revTime = Date.parse(r.date);
        }
        return !isNaN(revTime) && revTime > 0 && (now - revTime) <= twentyFourHoursMs;
      });

      // Overall average rating (only from reviews with authentic numeric ratings)
      const ratedReviews = allReviews.filter((r) => typeof r.rating === 'number' && !isNaN(r.rating));
      const overallAvgRating = ratedReviews.length > 0
        ? ratedReviews.reduce((sum, r) => sum + Number(r.rating), 0) / ratedReviews.length
        : 0;

      // Reviews prior to the last 24 hours
      const olderReviews = allReviews.filter((r) => {
        let revTime = r.created_at ? new Date(r.created_at).getTime() : 0;
        if (!revTime || isNaN(revTime)) {
          revTime = Date.parse(r.date);
        }
        return !isNaN(revTime) && revTime > 0 && (now - revTime) > twentyFourHoursMs;
      });

      const olderRatedReviews = olderReviews.filter((r) => typeof r.rating === 'number' && !isNaN(r.rating));
      const olderAvgRating = olderRatedReviews.length > 0
        ? olderRatedReviews.reduce((sum, r) => sum + Number(r.rating), 0) / olderRatedReviews.length
        : overallAvgRating;

      // Calculate rating delta
      const ratingDiff = (recentReviews.length > 0 && olderReviews.length > 0)
        ? (overallAvgRating - olderAvgRating)
        : 0;

      let deltaSummary = 'Stable';
      if (ratingDiff > 0.05) {
        deltaSummary = `+${ratingDiff.toFixed(2)} ★ (Improved)`;
      } else if (ratingDiff < -0.05) {
        deltaSummary = `${ratingDiff.toFixed(2)} ★ (Decreased)`;
      } else if (recentReviews.length > 0) {
        deltaSummary = 'Unchanged';
      }

      const dateHeader = new Date().toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'long',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });

      const latestReview = recentReviews[0];
      const latestRatingLabel = typeof latestReview?.rating === 'number' && !isNaN(latestReview.rating)
        ? `${latestReview.rating}★`
        : 'unrated';
      const autopilotLine = comp.autopilot_enabled ? 'Autopilot is ON.' : 'Autopilot is paused.';
      const digestMessage = `DAILY MORNING DIGEST — ${comp.name}
City: ${comp.city || 'National'}
Date: ${dateHeader}

24-Hour Operations Summary:
- New Inbound Leads: ${recentLeads.length}
- New Customer Reviews: ${recentReviews.length}
- Average Rating: ${overallAvgRating > 0 ? `${overallAvgRating.toFixed(1)} ★` : 'No ratings yet'} (${deltaSummary})
- Local Growth Score: ${comp.score !== null && comp.score !== undefined ? `${comp.score} / 100` : 'N/A (Pending initial data)'}

${recentLeads.length > 0 ? `Recent Inquiry: ${recentLeads[0].name} (${recentLeads[0].service || 'Consultation'})` : `No new leads in last 24h. ${autopilotLine}`}
${latestReview ? `Latest Review: ${latestReview.author} (${latestRatingLabel})` : ''}

Dashboard: ${getDashboardUrl()}`;

      const sent = await sendTenantScheduledAlert(comp.id, digestMessage);
      if (sent) {
        digestsSent += 1;
        schedulerStatus.stats.totalDailyDigestsSent += 1;
      }
      console.log(`[Scheduler:DailyDigest] Processed digest for "${comp.name}" (sent: ${sent}).`);
    } catch (err: any) {
      console.error(`[Scheduler:DailyDigest] Error generating digest for company "${comp.id}":`, err?.message);
    }
  }

  console.log(`[Scheduler:DailyDigest] Completed. Sent ${digestsSent} digests across ${companies.length} companies.`);
  return {
    companiesProcessed: companies.length,
    digestsSent,
  };
}

/**
 * JOB C: Hourly Review Reply Reminder.
 * Runs every hour (e.g. 0 * * * *).
 * Finds reviews where reply_text is empty/null and created_at is older than 24 hours,
 * and sends a single batched Telegram reminder per company listing how many reviews
 * still need a reply.
 */
export async function runHourlyReviewReminderJob(): Promise<{
  companiesChecked: number;
  remindersSent: number;
  totalPendingReviews: number;
}> {
  const timestamp = new Date().toISOString();
  schedulerStatus.lastHourlyReminderRun = timestamp;
  console.log(`[Scheduler:HourlyReviewReminder] [${timestamp}] Checking unanswered reviews older than 24h...`);

  if (await isGlobalEmergencyStopActiveAsync()) {
    console.warn('[Scheduler:HourlyReviewReminder] Skipped: Global Emergency Kill Switch is ACTIVE.');
    return { companiesChecked: 0, remindersSent: 0, totalPendingReviews: 0 };
  }

  const companies = await getAllCompanies();
  const now = Date.now();
  const twentyFourHoursMs = 24 * 60 * 60 * 1000;
  let remindersSent = 0;
  let totalPendingReviews = 0;

  for (const comp of companies) {
    try {
      if (!comp.autopilot_enabled || isGlobalEmergencyStopActive() || !(await holidayAllowsDispatch(comp.id, getCompanyDataPayload))) {
        continue;
      }
      const reviews = await getCompanyReviews(comp.id);

      const unrepliedOlderThan24h = reviews.filter((r) => {
        const hasReply = Boolean(r.replied) || Boolean(r.reply_text && r.reply_text.trim().length > 0);
        if (hasReply) return false;

        let revTime = 0;
        if (r.created_at) {
          revTime = new Date(r.created_at).getTime();
        }
        if (!revTime || isNaN(revTime)) {
          revTime = Date.parse(r.date);
        }

        if (isNaN(revTime) || revTime === 0) {
          // Check relative time strings like "2 days ago", "1 week ago", "3 weeks ago"
          const dateStr = (r.relative_time || r.date || '').toLowerCase();
          if (
            dateStr.includes('day') ||
            dateStr.includes('week') ||
            dateStr.includes('month') ||
            dateStr.includes('year')
          ) {
            return true;
          }
          return false;
        }

        return (now - revTime) > twentyFourHoursMs;
      });

      if (unrepliedOlderThan24h.length > 0) {
        totalPendingReviews += unrepliedOlderThan24h.length;
        const ratedPending = unrepliedOlderThan24h
          .map((r) => (typeof r.rating === 'number' && !isNaN(r.rating) ? r.rating : null))
          .filter((v): v is number => v !== null);
        const lowestRatingLabel = ratedPending.length > 0 ? `${Math.min(...ratedPending)} ★` : 'Unrated';
        const sampleReview = unrepliedOlderThan24h[0];
        const sampleRatingLabel = typeof sampleReview.rating === 'number' && !isNaN(sampleReview.rating)
          ? `${sampleReview.rating} ★`
          : 'unrated';
        const count = unrepliedOlderThan24h.length;

        const reminderMsg = `ACTION REQUIRED: UNREPLIED REVIEWS (>24H) — ${comp.name}

${count} customer review${count > 1 ? 's' : ''} older than 24 hours ${count > 1 ? 'are' : 'is'} awaiting your reply.
Lowest Pending Rating: ${lowestRatingLabel}
Sample Reviewer: ${sampleReview.author} (${sampleRatingLabel})
Excerpt: "${sampleReview.content ? sampleReview.content.slice(0, 110) + (sampleReview.content.length > 110 ? '...' : '') : 'No review text provided'}"

Open ${getDashboardUrl()}/ to review and draft replies.`;

        const sent = await sendTenantScheduledAlert(comp.id, reminderMsg);
        if (sent) {
          remindersSent += 1;
          schedulerStatus.stats.totalHourlyRemindersSent += 1;
        }
        console.log(
          `[Scheduler:HourlyReviewReminder] Alerted ${comp.name} for ${count} pending review(s) (sent: ${sent}).`
        );
      }
    } catch (err: any) {
      console.error(`[Scheduler:HourlyReviewReminder] Error for company "${comp.id}":`, err?.message);
    }
  }

  console.log(
    `[Scheduler:HourlyReviewReminder] Completed. Sent ${remindersSent} reminders for ${totalPendingReviews} total pending reviews.`
  );

  return {
    companiesChecked: companies.length,
    remindersSent,
    totalPendingReviews,
  };
}

/**
 * Starts the in-process background automation scheduler.
 * Guards against duplicate registrations caused by development hot-reloads.
 */
export function startScheduler(): void {
  if (global.__abga_scheduler_started) {
    console.log('[Scheduler] Background automation scheduler is already running. Skipping duplicate initialization.');
    return;
  }

  console.log('[Scheduler] Initializing ABGA Autonomous Background Engine...');

  const tasks: ScheduledTask[] = [];

  // JOB 1: Every 5 minutes (Auto-publish scheduled content posts)
  // Cron: */5 * * * *
  const autoPublishTask = cron.schedule('*/5 * * * *', async () => {
    try {
      await runAutoPublishJob();
    } catch (err: any) {
      console.error('[Scheduler:Cron:AutoPublish] Unhandled execution error:', err?.message);
    }
  });
  tasks.push(autoPublishTask);

  // JOB 2: Daily morning digest at 8:00 AM IST (Asia/Kolkata)
  // Cron: 0 8 * * *
  const dailyDigestTask = cron.schedule(
    '0 8 * * *',
    async () => {
      try {
        await runDailyDigestJob();
      } catch (err: any) {
        console.error('[Scheduler:Cron:DailyDigest] Unhandled execution error:', err?.message);
      }
    },
    {
      timezone: 'Asia/Kolkata',
    }
  );
  tasks.push(dailyDigestTask);

  // JOB 3: Hourly review reply reminder
  // Cron: 0 * * * *
  const hourlyReminderTask = cron.schedule('0 * * * *', async () => {
    try {
      await runHourlyReviewReminderJob();
    } catch (err: any) {
      console.error('[Scheduler:Cron:HourlyReminder] Unhandled execution error:', err?.message);
    }
  });
  tasks.push(hourlyReminderTask);

  let queueTickRunning = false;
  let autonomousCycleRunning = false;

  // JOB 4: Every 2 minutes (Process durable background job queue)
  const queueTask = cron.schedule('*/2 * * * *', async () => {
    if (queueTickRunning || isGlobalEmergencyStopActive()) return;
    queueTickRunning = true;
    try {
      await tickJobQueue(`cron_${process.pid}`);
    } catch (err: any) {
      console.error('[Scheduler:Cron:JobQueue] Unhandled execution error:', err?.message);
    } finally {
      queueTickRunning = false;
    }
  });
  tasks.push(queueTask);

  // JOB 5: Every 30 minutes (Run autonomous cycle for active workspaces with autopilot ON and not holiday paused)
  const autonomousTask = cron.schedule('*/30 * * * *', async () => {
    if (autonomousCycleRunning || isGlobalEmergencyStopActive()) return;
    autonomousCycleRunning = true;
    try {
      const companies = await getAllCompanies();
      for (const comp of companies) {
        if (!comp.autopilot_enabled || isGlobalEmergencyStopActive()) continue;
        const holidayAllowed = await holidayAllowsDispatch(comp.id, getCompanyDataPayload);
        if (!holidayAllowed) continue;
        try {
          await runAutonomousCycle(comp.id);
        } catch (compErr: any) {
          console.error(`[Scheduler:Cron:Autonomous] Error for company "${comp.id}":`, compErr?.message);
        }
      }
    } catch (err: any) {
      console.error('[Scheduler:Cron:Autonomous] Unhandled execution error:', err?.message);
    } finally {
      autonomousCycleRunning = false;
    }
  });
  tasks.push(autonomousTask);

  // Mark as started in memory and global scope
  global.__abga_scheduler_started = true;
  global.__abga_cron_tasks = tasks;
  schedulerStatus.running = true;
  schedulerStatus.tasksCount = tasks.length;

  console.log(
    `[Scheduler] ABGA Background Engine initialized successfully with ${tasks.length} active cron jobs:
   • Job Queue: Every 2 minutes (*/2 * * * *)
   • Auto-Publish: Every 5 minutes (*/5 * * * *)
   • Autonomous Cycle: Every 30 minutes (*/30 * * * *)
   • Review Alerts: Hourly at :00 (0 * * * *)
   • Daily Digest: Daily at 8:00 AM IST (0 8 * * * [Asia/Kolkata])`
  );
}

/**
 * Stops all registered background cron tasks.
 */
export function stopScheduler(): void {
  if (global.__abga_cron_tasks && Array.isArray(global.__abga_cron_tasks)) {
    for (const task of global.__abga_cron_tasks) {
      try {
        task.stop();
      } catch {}
    }
    global.__abga_cron_tasks = [];
  }
  global.__abga_scheduler_started = false;
  schedulerStatus.running = false;
  schedulerStatus.tasksCount = 0;
  console.log('[Scheduler] Background automation engine stopped.');
}



/**
 * Universal Scheduler & Queue Tick.
 * Can be executed by:
 * 1. Internal in-process timer
 * 2. External HTTP webhook ping (Hostinger hPanel cron: POST /api/scheduler/tick)
 */
export async function runSchedulerTick(): Promise<{
  timestamp: string;
  autoPublish: any;
  queue: QueueTickSummary;
}> {
  const timestamp = new Date().toISOString();
  if (await isGlobalEmergencyStopActiveAsync()) {
    console.warn('[Scheduler:Tick] Skipped: Global Emergency Kill Switch is ACTIVE.');
    return {
      timestamp,
      autoPublish: { processed: 0, publishedCount: 0, publishedPosts: [] },
      queue: {
        workerId: `scheduler_${process.pid}`,
        processedCount: 0,
        succeededCount: 0,
        failedCount: 0,
        jobs: [],
        timestamp,
      },
    };
  }
  // 1. Process due jobs in persistent job queue
  const queueResult = await tickJobQueue(`scheduler_${process.pid}`);

  // 2. Process any scheduled posts
  const autoPublishResult = await runAutoPublishJob();

  return {
    timestamp,
    autoPublish: autoPublishResult,
    queue: queueResult,
  };
}

export function createSchedulerTickHandler(deps: {
  getAuthUser: (req: any) => Promise<{ id: string; is_platform_admin?: boolean | number | null } | null>;
  runTick?: () => Promise<{ timestamp: string; autoPublish: any; queue: QueueTickSummary }>;
}) {
  const executeTick = deps.runTick ?? runSchedulerTick;
  return async function handleSchedulerTick(req: any, res: any): Promise<void> {
    try {
      const headerSecret = typeof req.headers?.['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'].trim() : '';
      const expectedSecret = process.env.CRON_SECRET?.trim() || '';

      // Mandatory authorization in EVERY environment: valid CRON_SECRET header OR authenticated platform_admin.
      const user = await deps.getAuthUser(req);
      const authDecision = evaluateSchedulerAuthorization({
        headerSecret,
        expectedSecret,
        isPlatformAdmin: Boolean(user && user.is_platform_admin),
      });

      if (!authDecision.authorized) {
        res.status(authDecision.status).json({ success: false, error: authDecision.error });
        return;
      }

      const result = await executeTick();
      res.json({
        success: true,
        status: 'ok',
        result,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message });
    }
  };
}

/**
 * Returns current health and diagnostic statistics for the scheduler.
 */
export function getSchedulerStatus(): SchedulerStatus {
  return { ...schedulerStatus };
}

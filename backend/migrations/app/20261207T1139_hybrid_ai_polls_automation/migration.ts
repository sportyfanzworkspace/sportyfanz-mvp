#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/34103dbe4cfd345db9fcd1d91c858927108d93dcaacc1317de2d11f05aa96ea0/contract';
import endContract from '../../snapshots/34103dbe4cfd345db9fcd1d91c858927108d93dcaacc1317de2d11f05aa96ea0/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c47bccb3145f9d967257a1091a47c61385d036a3142e38d53529c0c8ee98aa7d/contract';
import startContract from '../../snapshots/c47bccb3145f9d967257a1091a47c61385d036a3142e38d53529c0c8ee98aa7d/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'poll_automation_publications',
        columns: [
          col('category', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('contentFingerprint', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('jobId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('pollId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('publicationDate', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('publicationKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('publishedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'poll_automation_publications_category_check_35266e26',
            "\"category\" IN ('GENERAL', 'SCHEDULED', 'BREAKING_NEWS', 'PRE_MATCH', 'LIVE_MATCH', 'POST_MATCH')",
          ),
          checkExpression(
            'poll_publication_category_check_6c625e20',
            "\"category\" IN ('SCHEDULED', 'BREAKING_NEWS', 'PRE_MATCH', 'LIVE_MATCH', 'POST_MATCH')",
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'poll_automation_request_successes',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('kind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('requestNumber', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('totalTokens', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('usageDate', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['usageDate', 'kind', 'requestNumber']),
          checkExpression(
            'poll_request_success_kind_check_406eb68e',
            "\"kind\" IN ('TEXT', 'IMAGE')",
          ),
          checkExpression('poll_request_success_number_check_23bdddb4', '"requestNumber" >= 1'),
          checkExpression('poll_request_success_tokens_check_f07f2a4b', '"totalTokens" >= 0'),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'poll_automation_settings',
        columns: [
          col('breakingPollsPerDay', 'int4', {
            notNull: true,
            default: lit(2),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('enabled', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('footballPriority', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('generateImages', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('liveMatchPollsPerDay', 'int4', {
            notNull: true,
            default: lit(3),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('liveMatchPriority', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('maxImageRequestsPerDay', 'int4', {
            notNull: true,
            default: lit(16),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('maxTextRequestsPerDay', 'int4', {
            notNull: true,
            default: lit(40),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('pointsReward', 'int4', {
            notNull: true,
            default: lit(2),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('postMatchPollsPerDay', 'int4', {
            notNull: true,
            default: lit(3),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('preMatchPollsPerDay', 'int4', {
            notNull: true,
            default: lit(3),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('publicationHours', 'int4', {
            notNull: true,
            default: lit(24),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('revision', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('scheduledPollsPerDay', 'int4', {
            notNull: true,
            default: lit(5),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('settingsKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sports', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('timezone', 'text', {
            notNull: true,
            default: lit('Africa/Lagos'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('updatedByAdminId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['settingsKey']),
          checkExpression(
            'poll_auto_breaking_check_bdc2ce9d',
            '"breakingPollsPerDay" BETWEEN 0 AND 2',
          ),
          checkExpression('poll_auto_duration_check_024ee3df', '"publicationHours" = 24'),
          checkExpression(
            'poll_auto_image_limit_check_7976f472',
            '"maxImageRequestsPerDay" BETWEEN 0 AND 16',
          ),
          checkExpression(
            'poll_auto_live_match_check_00b7464d',
            '"liveMatchPollsPerDay" BETWEEN 0 AND 3',
          ),
          checkExpression(
            'poll_auto_post_match_check_c8051df5',
            '"postMatchPollsPerDay" BETWEEN 0 AND 3',
          ),
          checkExpression(
            'poll_auto_pre_match_check_737d9ef3',
            '"preMatchPollsPerDay" BETWEEN 0 AND 3',
          ),
          checkExpression('poll_auto_revision_check_6165c89f', '"revision" >= 1'),
          checkExpression('poll_auto_reward_check_87640de7', '"pointsReward" = 2'),
          checkExpression(
            'poll_auto_scheduled_check_de7ebc75',
            '"scheduledPollsPerDay" BETWEEN 0 AND 5',
          ),
          checkExpression(
            'poll_auto_text_limit_check_9d5ba72c',
            '"maxTextRequestsPerDay" BETWEEN 0 AND 40',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'poll_automation_usage',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('imageRequests', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('imageTokens', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('successfulImageRequests', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('successfulTextRequests', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('textRequests', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('textTokens', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('usageDate', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['usageDate']),
          checkExpression(
            'poll_usage_requests_check_f0887892',
            '"textRequests" >= 0 AND "imageRequests" >= 0',
          ),
          checkExpression(
            'poll_usage_success_check_e3dc7859',
            '"successfulTextRequests" BETWEEN 0 AND "textRequests" AND "successfulImageRequests" BETWEEN 0 AND "imageRequests"',
          ),
          checkExpression(
            'poll_usage_tokens_check_6822cc35',
            '"textTokens" >= 0 AND "imageTokens" >= 0',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'poll_automation_worker_leases',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('lockExpiresAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('lockToken', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('workerKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['workerKey'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'poll_content_verifications',
        columns: [
          col('contentFingerprint', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('evidenceData', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('jobId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('rejectionCode', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('verificationData', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('verificationMethod', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('verified', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('verifierModel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'poll_event_candidates',
        columns: [
          col('category', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('competitionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('detectedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('eventAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('eventKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('eventType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('evidenceData', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('evidenceFingerprint', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('expiresAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('fixtureId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('fixtureProvider', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('priority', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('providerStatus', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('sport', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'poll_event_candidates_category_check_35266e26',
            "\"category\" IN ('GENERAL', 'SCHEDULED', 'BREAKING_NEWS', 'PRE_MATCH', 'LIVE_MATCH', 'POST_MATCH')",
          ),
          checkExpression(
            'poll_event_candidates_status_check_3e069c82',
            "\"status\" IN ('PENDING', 'QUEUED', 'PUBLISHED', 'REJECTED', 'EXPIRED')",
          ),
          checkExpression(
            'poll_event_category_check_39fa7ffc',
            "\"category\" IN ('BREAKING_NEWS', 'PRE_MATCH', 'LIVE_MATCH', 'POST_MATCH')",
          ),
          checkExpression('poll_event_expiry_check_83607546', '"expiresAt" > "detectedAt"'),
          checkExpression('poll_event_priority_check_4cba7590', '"priority" >= 0'),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'poll_generation_jobs',
        columns: [
          col('attempts', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('category', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('competitionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('completedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('eventCandidateId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('expiresAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('fixtureId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('fixtureProvider', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('generatedContent', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('heartbeatAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('imageManifest', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('imageModel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('jobKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('lastErrorCode', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('lockExpiresAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('lockToken', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('maxAttempts', 'int4', {
            notNull: true,
            default: lit(3),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('nextRetryAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('priority', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('scheduleDate', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('scheduleSlot', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('scheduledAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('settingsRevision', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('settingsSnapshot', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sport', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('stage', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('startedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('startsAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('PENDING'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('textModel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('verificationData', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'poll_generation_jobs_category_check_35266e26',
            "\"category\" IN ('GENERAL', 'SCHEDULED', 'BREAKING_NEWS', 'PRE_MATCH', 'LIVE_MATCH', 'POST_MATCH')",
          ),
          checkExpression(
            'poll_generation_jobs_status_check_5efaf795',
            "\"status\" IN ('PENDING', 'RUNNING', 'RETRY', 'COMPLETED', 'FAILED', 'CANCELLED')",
          ),
          checkExpression(
            'poll_job_attempts_check_82fd4534',
            '"attempts" >= 0 AND "maxAttempts" BETWEEN 1 AND 3 AND "attempts" <= "maxAttempts"',
          ),
          checkExpression(
            'poll_job_category_check_6c625e20',
            "\"category\" IN ('SCHEDULED', 'BREAKING_NEWS', 'PRE_MATCH', 'LIVE_MATCH', 'POST_MATCH')",
          ),
          checkExpression('poll_job_expiry_check_484a86c4', '"expiresAt" > "startsAt"'),
          checkExpression('poll_job_priority_check_4cba7590', '"priority" >= 0'),
          checkExpression('poll_job_revision_check_ecd459f3', '"settingsRevision" >= 1'),
          checkExpression('poll_job_slot_check_52820e21', '"scheduleSlot" >= 0'),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'polls',
        column: col('category', 'text', {
          notNull: true,
          default: lit('GENERAL'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'polls',
        column: col('competitionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'polls',
        column: col('fixtureId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'polls',
        column: col('fixtureProvider', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'polls',
        column: col('imageAttribution', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'polls',
        column: col('publishedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-string@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'polls',
        column: col('source', 'text', {
          notNull: true,
          default: lit('MANUAL'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'polls',
        column: col('sport', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'poll_automation_publications',
        constraint: 'poll_automation_publications_jobId_key',
        columns: ['jobId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'poll_automation_publications',
        constraint: 'poll_automation_publications_pollId_key',
        columns: ['pollId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'poll_automation_publications',
        constraint: 'poll_automation_publications_publicationKey_key',
        columns: ['publicationKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'poll_content_verifications',
        constraint: 'poll_content_verifications_jobId_contentFingerprint_key',
        columns: ['jobId', 'contentFingerprint'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'poll_event_candidates',
        constraint: 'poll_event_candidates_eventKey_key',
        columns: ['eventKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'poll_generation_jobs',
        constraint: 'poll_generation_jobs_jobKey_key',
        columns: ['jobKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'poll_generation_jobs',
        constraint: 'poll_generation_jobs_scheduleDate_category_scheduleSlot_key',
        columns: ['scheduleDate', 'category', 'scheduleSlot'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'polls',
        constraint: 'polls_category_check_35266e26',
        expression:
          "\"category\" IN ('GENERAL', 'SCHEDULED', 'BREAKING_NEWS', 'PRE_MATCH', 'LIVE_MATCH', 'POST_MATCH')",
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'polls',
        constraint: 'polls_source_check_4dd74e17',
        expression: "\"source\" IN ('MANUAL', 'AI', 'TEMPLATE')",
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_automation_publications',
        index: 'poll_automation_publications_contentFingerprint_idx_2653e33f',
        columns: ['contentFingerprint'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_automation_publications',
        index: 'poll_automation_publications_publishedAt_idx_36121b91',
        columns: ['publishedAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_automation_publications',
        index: 'poll_pub_pub_date_category_idx',
        columns: ['publicationDate', 'category'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_automation_worker_leases',
        index: 'poll_automation_worker_leases_lockExpiresAt_idx_146ec41e',
        columns: ['lockExpiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_content_verifications',
        index: 'poll_content_verifications_jobId_idx_623c8f77',
        columns: ['jobId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_content_verifications',
        index: 'poll_content_verifications_verified_idx_1612bd14',
        columns: ['verified'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_event_candidates',
        index: 'poll_event_candidates_status_expiresAt_idx_c206f415',
        columns: ['status', 'expiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_event_candidates',
        index: 'poll_event_candidates_status_priority_idx_ad7c5cea',
        columns: ['status', 'priority'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_event_candidates',
        index: 'poll_event_provider_sport_fixture_idx',
        columns: ['fixtureProvider', 'sport', 'fixtureId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_generation_jobs',
        index: 'poll_generation_jobs_eventCandidateId_idx_3fbada0d',
        columns: ['eventCandidateId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_generation_jobs',
        index: 'poll_generation_jobs_status_lockExpiresAt_idx_fbaeb482',
        columns: ['status', 'lockExpiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_generation_jobs',
        index: 'poll_generation_jobs_status_nextRetryAt_idx_58d36316',
        columns: ['status', 'nextRetryAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_generation_jobs',
        index: 'poll_generation_jobs_status_priority_idx_ad7c5cea',
        columns: ['status', 'priority'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'poll_generation_jobs',
        index: 'poll_generation_jobs_status_scheduledAt_idx_62252894',
        columns: ['status', 'scheduledAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'polls',
        index: 'polls_category_status_idx_31341d58',
        columns: ['category', 'status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'polls',
        index: 'polls_fixtureProvider_sport_fixtureId_idx_fe90c2a6',
        columns: ['fixtureProvider', 'sport', 'fixtureId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'polls',
        index: 'polls_source_idx_c937a07d',
        columns: ['source'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'polls',
        index: 'polls_sport_status_idx_8aeed333',
        columns: ['sport', 'status'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'poll_automation_publications',
        foreignKey: {
          name: 'poll_automation_publications_jobId_fkey',
          columns: ['jobId'],
          references: { schema: 'public', table: 'poll_generation_jobs', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'poll_automation_publications',
        foreignKey: {
          name: 'poll_automation_publications_pollId_fkey',
          columns: ['pollId'],
          references: { schema: 'public', table: 'polls', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'poll_content_verifications',
        foreignKey: {
          name: 'poll_content_verifications_jobId_fkey',
          columns: ['jobId'],
          references: { schema: 'public', table: 'poll_generation_jobs', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'poll_generation_jobs',
        foreignKey: {
          name: 'poll_generation_jobs_eventCandidateId_fkey',
          columns: ['eventCandidateId'],
          references: { schema: 'public', table: 'poll_event_candidates', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

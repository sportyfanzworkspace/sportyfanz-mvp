#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1adcc58a2d5db7668d0f847bc9059609191de33075f6da1dd83c20ae1845e7f1/contract';
import endContract from '../../snapshots/1adcc58a2d5db7668d0f847bc9059609191de33075f6da1dd83c20ae1845e7f1/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/4036fe3831005c3d0198dbba9046e72b3c908802cd93d154b192c709cb3608e9/contract';
import startContract from '../../snapshots/4036fe3831005c3d0198dbba9046e72b3c908802cd93d154b192c709cb3608e9/contract.json' with { type: 'json' };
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
        table: 'trivia_automation_publications',
        columns: [
          col('format', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('jobId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('publicationKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('publishedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('questionCount', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('questionId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('quizId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'trivia_publication_target_check_f3c67781',
            '("format" = \'SINGLE\' AND "questionId" IS NOT NULL AND "quizId" IS NULL AND "questionCount" = 1) OR ("format" = \'MULTIPLE\' AND "quizId" IS NOT NULL AND "questionId" IS NULL AND "questionCount" BETWEEN 2 AND 20)',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'trivia_automation_settings',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('difficulties', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('enabled', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('generateImages', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('maxImageRequestsPerDay', 'int4', {
            notNull: true,
            default: lit(20),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('maxTextRequestsPerDay', 'int4', {
            notNull: true,
            default: lit(50),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('multipleQuizTotalReward', 'int4', {
            notNull: true,
            default: lit(5),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('multipleQuizzesPerDay', 'int4', {
            notNull: true,
            default: lit(2),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('publicationHours', 'int4', {
            notNull: true,
            default: lit(24),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('questionsPerQuiz', 'int4', {
            notNull: true,
            default: lit(5),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('quizDurationSeconds', 'int4', {
            notNull: true,
            default: lit(120),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('revision', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('settingsKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('singleDurationSeconds', 'int4', {
            notNull: true,
            default: lit(30),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('singleQuestionReward', 'int4', {
            notNull: true,
            default: lit(3),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('singleQuestionsPerDay', 'int4', {
            notNull: true,
            default: lit(5),
            codecRef: { codecId: 'pg/int4@1' },
          }),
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
            'trivia_auto_image_limit_check_02051e2e',
            '"maxImageRequestsPerDay" BETWEEN 0 AND 20',
          ),
          checkExpression(
            'trivia_auto_publication_hours_check_66113ee4',
            '"publicationHours" BETWEEN 1 AND 168',
          ),
          checkExpression(
            'trivia_auto_quiz_count_check_dfe2bb08',
            '"multipleQuizzesPerDay" BETWEEN 0 AND 5',
          ),
          checkExpression(
            'trivia_auto_quiz_reward_check_d92ee14d',
            '"multipleQuizTotalReward" BETWEEN 0 AND 100',
          ),
          checkExpression(
            'trivia_auto_quiz_size_check_b8ace610',
            '"questionsPerQuiz" BETWEEN 2 AND 20',
          ),
          checkExpression(
            'trivia_auto_quiz_timer_check_8f63daef',
            '"quizDurationSeconds" BETWEEN 30 AND 3600',
          ),
          checkExpression('trivia_auto_revision_check_6165c89f', '"revision" >= 1'),
          checkExpression(
            'trivia_auto_single_count_check_99ef035c',
            '"singleQuestionsPerDay" BETWEEN 0 AND 20',
          ),
          checkExpression(
            'trivia_auto_single_reward_check_68dba1eb',
            '"singleQuestionReward" BETWEEN 0 AND 100',
          ),
          checkExpression(
            'trivia_auto_single_timer_check_67f87cde',
            '"singleDurationSeconds" BETWEEN 10 AND 600',
          ),
          checkExpression(
            'trivia_auto_text_limit_check_c236b396',
            '"maxTextRequestsPerDay" BETWEEN 0 AND 50',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'trivia_automation_usage',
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
            'trivia_usage_requests_check_f0887892',
            '"textRequests" >= 0 AND "imageRequests" >= 0',
          ),
          checkExpression(
            'trivia_usage_success_check_e3dc7859',
            '"successfulTextRequests" BETWEEN 0 AND "textRequests" AND "successfulImageRequests" BETWEEN 0 AND "imageRequests"',
          ),
          checkExpression(
            'trivia_usage_tokens_check_6822cc35',
            '"textTokens" >= 0 AND "imageTokens" >= 0',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'trivia_generation_jobs',
        columns: [
          col('attempts', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('completedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('endsAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('format', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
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
          col('questionCount', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('scheduleDate', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('scheduleSlot', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('scheduledAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('settingsRevision', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('settingsSnapshot', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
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
            'trivia_generation_jobs_status_check_5efaf795',
            "\"status\" IN ('PENDING', 'RUNNING', 'RETRY', 'COMPLETED', 'FAILED', 'CANCELLED')",
          ),
          checkExpression(
            'trivia_job_attempts_check_82fd4534',
            '"attempts" >= 0 AND "maxAttempts" BETWEEN 1 AND 3 AND "attempts" <= "maxAttempts"',
          ),
          checkExpression(
            'trivia_job_format_count_check_edfa5ccc',
            '("format" = \'SINGLE\' AND "questionCount" = 1) OR ("format" = \'MULTIPLE\' AND "questionCount" BETWEEN 2 AND 20)',
          ),
          checkExpression('trivia_job_revision_check_ecd459f3', '"settingsRevision" >= 1'),
          checkExpression('trivia_job_schedule_check_20c1ac54', '"endsAt" > "startsAt"'),
          checkExpression('trivia_job_slot_check_52820e21', '"scheduleSlot" >= 0'),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'trivia_question_verifications',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('difficulty', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('evidenceData', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('fingerprint', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('jobId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('questionId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('questionOrder', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('reason', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sourceUrls', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sport', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('topic', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('verified', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('verifiedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('verifierModel', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'trivia_verification_order_check_8125c63f',
            '"questionOrder" BETWEEN 1 AND 20',
          ),
          checkExpression(
            'trivia_verification_published_check_57a9c581',
            '"questionId" IS NULL OR "verified" = true',
          ),
          checkExpression(
            'trivia_verification_timestamp_check_f8bbbddd',
            'NOT "verified" OR "verifiedAt" IS NOT NULL',
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_automation_publications',
        constraint: 'trivia_automation_publications_jobId_key',
        columns: ['jobId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_automation_publications',
        constraint: 'trivia_automation_publications_publicationKey_key',
        columns: ['publicationKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_automation_publications',
        constraint: 'trivia_automation_publications_questionId_key',
        columns: ['questionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_automation_publications',
        constraint: 'trivia_automation_publications_quizId_key',
        columns: ['quizId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_generation_jobs',
        constraint: 'trivia_generation_jobs_jobKey_key',
        columns: ['jobKey'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_generation_jobs',
        constraint: 'trivia_generation_jobs_scheduleDate_format_scheduleSlot_key',
        columns: ['scheduleDate', 'format', 'scheduleSlot'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_question_verifications',
        constraint: 'trivia_question_verifications_questionId_key',
        columns: ['questionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_question_verifications',
        constraint: 'trivia_question_verifications_jobId_questionOrder_key',
        columns: ['jobId', 'questionOrder'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_automation_publications',
        index: 'trivia_automation_publications_publishedAt_idx_36121b91',
        columns: ['publishedAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_generation_jobs',
        index: 'trivia_generation_jobs_status_lockExpiresAt_idx_fbaeb482',
        columns: ['status', 'lockExpiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_generation_jobs',
        index: 'trivia_generation_jobs_status_nextRetryAt_idx_58d36316',
        columns: ['status', 'nextRetryAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_generation_jobs',
        index: 'trivia_generation_jobs_status_scheduledAt_idx_62252894',
        columns: ['status', 'scheduledAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_question_verifications',
        index: 'trivia_question_verifications_fingerprint_idx_4346f1a6',
        columns: ['fingerprint'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_question_verifications',
        index: 'trivia_question_verifications_jobId_idx_623c8f77',
        columns: ['jobId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_question_verifications',
        index: 'trivia_question_verifications_verified_idx_1612bd14',
        columns: ['verified'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_automation_publications',
        foreignKey: {
          name: 'trivia_automation_publications_jobId_fkey',
          columns: ['jobId'],
          references: { schema: 'public', table: 'trivia_generation_jobs', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_automation_publications',
        foreignKey: {
          name: 'trivia_automation_publications_questionId_fkey',
          columns: ['questionId'],
          references: { schema: 'public', table: 'trivia_questions', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_automation_publications',
        foreignKey: {
          name: 'trivia_automation_publications_quizId_fkey',
          columns: ['quizId'],
          references: { schema: 'public', table: 'trivia_quizzes', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_question_verifications',
        foreignKey: {
          name: 'trivia_question_verifications_jobId_fkey',
          columns: ['jobId'],
          references: { schema: 'public', table: 'trivia_generation_jobs', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_question_verifications',
        foreignKey: {
          name: 'trivia_question_verifications_questionId_fkey',
          columns: ['questionId'],
          references: { schema: 'public', table: 'trivia_questions', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

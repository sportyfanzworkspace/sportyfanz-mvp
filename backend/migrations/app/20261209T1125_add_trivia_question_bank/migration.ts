#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/218109b0115d9ae4abac4dd2284cccd32529d67fdea4571fb7d6955ff5b9f0c7/contract';
import startContract from '../../snapshots/218109b0115d9ae4abac4dd2284cccd32529d67fdea4571fb7d6955ff5b9f0c7/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/82819b2c139b5cd86381f74c71e790e966aad4c8dcf56325f77bfdb819555549/contract';
import endContract from '../../snapshots/82819b2c139b5cd86381f74c71e790e966aad4c8dcf56325f77bfdb819555549/contract.json' with { type: 'json' };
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
        table: 'trivia_question_bank',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('difficulty', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('fingerprint', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('isActive', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('questionId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('reusableUntil', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('sport', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('topic', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('verifiedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('trivia_bank_freshness_check_3c1d76c7', '"reusableUntil" > "verifiedAt"'),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        columns: [
          col('assignmentId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('bankQuestionId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('correctOption', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('explanation', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('imageUrl', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('optionA', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('optionB', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('optionC', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('optionD', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('position', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('questionId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('questionText', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'trivia_assigned_option_check_932075d4',
            "\"correctOption\" IN ('A', 'B', 'C', 'D')",
          ),
          checkExpression('trivia_assigned_position_check_f0158beb', '"position" BETWEEN 1 AND 20'),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'trivia_quiz_assignments',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('maximumReward', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('questionCount', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('questionDurationSeconds', 'int4', {
            notNull: true,
            default: lit(30),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('quizId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('userId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'trivia_assignment_count_check_6d1bf392',
            '"questionCount" BETWEEN 2 AND 20',
          ),
          checkExpression(
            'trivia_assignment_reward_check_88dd108d',
            '"maximumReward" BETWEEN 0 AND 100',
          ),
          checkExpression(
            'trivia_assignment_timer_check_02c30c21',
            '"questionDurationSeconds" = 30',
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_question_bank',
        constraint: 'trivia_question_bank_questionId_key',
        columns: ['questionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_question_bank',
        constraint: 'trivia_question_bank_fingerprint_key',
        columns: ['fingerprint'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        constraint: 'trivia_quiz_assignment_questions_assignmentId_position_key',
        columns: ['assignmentId', 'position'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        constraint: 'trivia_quiz_assignment_questions_assignmentId_bankQuestionId_key',
        columns: ['assignmentId', 'bankQuestionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        constraint: 'trivia_quiz_assignment_questions_assignmentId_questionId_key',
        columns: ['assignmentId', 'questionId'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'trivia_quiz_assignments',
        constraint: 'trivia_quiz_assignments_userId_quizId_key',
        columns: ['userId', 'quizId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_question_bank',
        index: 'trivia_question_bank_isActive_reusableUntil_idx_3e17f7bd',
        columns: ['isActive', 'reusableUntil'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_question_bank',
        index: 'trivia_question_bank_sport_difficulty_idx_ea349a8b',
        columns: ['sport', 'difficulty'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        index: 'trivia_quiz_assignment_questions_assignmentId_idx_8cfb4ac4',
        columns: ['assignmentId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        index: 'trivia_quiz_assignment_questions_bankQuestionId_idx_ce590741',
        columns: ['bankQuestionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        index: 'trivia_quiz_assignment_questions_questionId_idx_fdb42076',
        columns: ['questionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_quiz_assignments',
        index: 'trivia_quiz_assignments_quizId_idx_c721979c',
        columns: ['quizId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'trivia_quiz_assignments',
        index: 'trivia_quiz_assignments_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_question_bank',
        foreignKey: {
          name: 'trivia_question_bank_questionId_fkey',
          columns: ['questionId'],
          references: { schema: 'public', table: 'trivia_questions', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        foreignKey: {
          name: 'trivia_quiz_assignment_questions_assignmentId_fkey',
          columns: ['assignmentId'],
          references: { schema: 'public', table: 'trivia_quiz_assignments', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        foreignKey: {
          name: 'trivia_quiz_assignment_questions_bankQuestionId_fkey',
          columns: ['bankQuestionId'],
          references: { schema: 'public', table: 'trivia_question_bank', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        foreignKey: {
          name: 'trivia_quiz_assignment_questions_questionId_fkey',
          columns: ['questionId'],
          references: { schema: 'public', table: 'trivia_questions', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_quiz_assignments',
        foreignKey: {
          name: 'trivia_quiz_assignments_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trivia_quiz_assignments',
        foreignKey: {
          name: 'trivia_quiz_assignments_quizId_fkey',
          columns: ['quizId'],
          references: { schema: 'public', table: 'trivia_quizzes', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

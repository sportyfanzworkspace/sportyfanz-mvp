#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/0b48ab2328abea9db8b31ad35a89578caca759829c42c0f26dd4a2a8f4082b3d/contract';
import endContract from '../../snapshots/0b48ab2328abea9db8b31ad35a89578caca759829c42c0f26dd4a2a8f4082b3d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/1adcc58a2d5db7668d0f847bc9059609191de33075f6da1dd83c20ae1845e7f1/contract';
import startContract from '../../snapshots/1adcc58a2d5db7668d0f847bc9059609191de33075f6da1dd83c20ae1845e7f1/contract.json' with { type: 'json' };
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
        table: 'trivia_automation_request_successes',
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
            'trivia_request_success_kind_check_406eb68e',
            "\"kind\" IN ('TEXT', 'IMAGE')",
          ),
          checkExpression('trivia_request_success_number_check_23bdddb4', '"requestNumber" >= 1'),
          checkExpression('trivia_request_success_tokens_check_f07f2a4b', '"totalTokens" >= 0'),
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

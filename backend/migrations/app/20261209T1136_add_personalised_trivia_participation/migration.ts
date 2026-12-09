#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4a6149a1fb5db684f3cff0687b702e57058c5350b93cbc8d96f71f802d011f35/contract';
import endContract from '../../snapshots/4a6149a1fb5db684f3cff0687b702e57058c5350b93cbc8d96f71f802d011f35/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/82819b2c139b5cd86381f74c71e790e966aad4c8dcf56325f77bfdb819555549/contract';
import startContract from '../../snapshots/82819b2c139b5cd86381f74c71e790e966aad4c8dcf56325f77bfdb819555549/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        column: col('answeredAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-string@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        column: col('expiresAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-string@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        column: col('isCorrect', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        column: col('pointsAwarded', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        column: col('selectedOption', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        column: col('startedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-string@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

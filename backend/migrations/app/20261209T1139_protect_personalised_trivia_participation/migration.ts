#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4a6149a1fb5db684f3cff0687b702e57058c5350b93cbc8d96f71f802d011f35/contract';
import startContract from '../../snapshots/4a6149a1fb5db684f3cff0687b702e57058c5350b93cbc8d96f71f802d011f35/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/5888947b7d97103270f608c6daf5fc32c32dfc2c58eccc901c4d4a351378c495/contract';
import endContract from '../../snapshots/5888947b7d97103270f608c6daf5fc32c32dfc2c58eccc901c4d4a351378c495/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addCheckConstraint({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        constraint: 'trivia_assigned_answer_state_check_e4c60a21',
        expression:
          '( "answeredAt" IS NULL AND "selectedOption" IS NULL AND "isCorrect" IS NULL AND "pointsAwarded" = 0 ) OR ( "answeredAt" IS NOT NULL AND "startedAt" IS NOT NULL AND "expiresAt" IS NOT NULL AND "selectedOption" IS NOT NULL AND "selectedOption" IN (\'A\', \'B\', \'C\', \'D\') AND "isCorrect" IS NOT NULL AND "answeredAt" >= "startedAt" AND "answeredAt" < "expiresAt" )',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        constraint: 'trivia_assigned_correctness_check_b38cd2dd',
        expression: '"answeredAt" IS NULL OR "isCorrect" = ("selectedOption" = "correctOption")',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        constraint: 'trivia_assigned_countdown_check_c0c756d5',
        expression:
          '( "startedAt" IS NULL AND "expiresAt" IS NULL ) OR ( "startedAt" IS NOT NULL AND "expiresAt" IS NOT NULL AND "expiresAt" > "startedAt" AND "expiresAt" <= "startedAt" + INTERVAL \'30 seconds\' )',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'trivia_quiz_assignment_questions',
        constraint: 'trivia_assigned_reward_check_16cde4da',
        expression:
          '"pointsAwarded" BETWEEN 0 AND 100 AND ( "pointsAwarded" = 0 OR "isCorrect" IS TRUE )',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

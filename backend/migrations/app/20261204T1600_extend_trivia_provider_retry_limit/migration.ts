#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/0b48ab2328abea9db8b31ad35a89578caca759829c42c0f26dd4a2a8f4082b3d/contract';
import startContract from '../../snapshots/0b48ab2328abea9db8b31ad35a89578caca759829c42c0f26dd4a2a8f4082b3d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c47bccb3145f9d967257a1091a47c61385d036a3142e38d53529c0c8ee98aa7d/contract';
import endContract from '../../snapshots/c47bccb3145f9d967257a1091a47c61385d036a3142e38d53529c0c8ee98aa7d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'trivia_generation_jobs',
        constraint: 'trivia_job_attempts_check_82fd4534',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'trivia_generation_jobs',
        constraint: 'trivia_job_attempts_check_dee23fe1',
        expression:
          '"attempts" >= 0 AND "maxAttempts" BETWEEN 1 AND 6 AND "attempts" <= "maxAttempts"',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

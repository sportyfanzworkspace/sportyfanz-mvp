#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/9b2ce6e9f4a271b4480666a683748764a27be86061adbd1cdcc1e95f7601f78d/contract';
import startContract from '../../snapshots/9b2ce6e9f4a271b4480666a683748764a27be86061adbd1cdcc1e95f7601f78d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ba5d04faf0f0c973cfcf95d4b2a7ea91be5b46102b369ba05d95231ec7fc8834/contract';
import endContract from '../../snapshots/ba5d04faf0f0c973cfcf95d4b2a7ea91be5b46102b369ba05d95231ec7fc8834/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'prediction_automation_leases',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('heartbeatAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('leaseKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('lockExpiresAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('lockToken', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [primaryKey(['leaseKey'])],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

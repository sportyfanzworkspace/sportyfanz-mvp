#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4036fe3831005c3d0198dbba9046e72b3c908802cd93d154b192c709cb3608e9/contract';
import endContract from '../../snapshots/4036fe3831005c3d0198dbba9046e72b3c908802cd93d154b192c709cb3608e9/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ba5d04faf0f0c973cfcf95d4b2a7ea91be5b46102b369ba05d95231ec7fc8834/contract';
import startContract from '../../snapshots/ba5d04faf0f0c973cfcf95d4b2a7ea91be5b46102b369ba05d95231ec7fc8834/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'matches',
        column: col('providerObservedAt', 'timestamptz', {
          codecRef: { codecId: 'pg/timestamptz-string@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

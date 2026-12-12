#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/9b2ce6e9f4a271b4480666a683748764a27be86061adbd1cdcc1e95f7601f78d/contract';
import endContract from '../../snapshots/9b2ce6e9f4a271b4480666a683748764a27be86061adbd1cdcc1e95f7601f78d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/fb7aabe97435b6bbf2c27da15dc4bfb749eca68da8a15b9631c8af028a1684fc/contract';
import startContract from '../../snapshots/fb7aabe97435b6bbf2c27da15dc4bfb749eca68da8a15b9631c8af028a1684fc/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'matches',
        column: col('providerFixtureId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'matches',
        column: col('providerName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'matches',
        constraint: 'matches_providerName_providerFixtureId_key',
        columns: ['providerName', 'providerFixtureId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

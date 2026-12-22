#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/218109b0115d9ae4abac4dd2284cccd32529d67fdea4571fb7d6955ff5b9f0c7/contract';
import endContract from '../../snapshots/218109b0115d9ae4abac4dd2284cccd32529d67fdea4571fb7d6955ff5b9f0c7/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/34103dbe4cfd345db9fcd1d91c858927108d93dcaacc1317de2d11f05aa96ea0/contract';
import startContract from '../../snapshots/34103dbe4cfd345db9fcd1d91c858927108d93dcaacc1317de2d11f05aa96ea0/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'authentication_sessions',
        columns: [
          col('adminUserId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('expiresAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('idleExpiresAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('lastActivityAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('revokedAt', 'timestamptz', { codecRef: { codecId: 'pg/timestamptz-string@1' } }),
          col('userId', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'auth_session_activity_check_aec2e696',
            '"lastActivityAt" >= "createdAt"',
          ),
          checkExpression(
            'auth_session_expiry_check_176d427b',
            '"expiresAt" > "createdAt" AND "idleExpiresAt" > "lastActivityAt" AND "idleExpiresAt" <= "expiresAt" AND "idleExpiresAt" <= "lastActivityAt" + INTERVAL \'10 minutes\' AND "expiresAt" <= "createdAt" + INTERVAL \'168 hours\'',
          ),
          checkExpression(
            'auth_session_owner_check_affd42be',
            '("userId" IS NOT NULL AND "adminUserId" IS NULL) OR ("userId" IS NULL AND "adminUserId" IS NOT NULL)',
          ),
          checkExpression(
            'auth_session_revocation_check_2a5746b4',
            '"revokedAt" IS NULL OR "revokedAt" >= "createdAt"',
          ),
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'authentication_sessions',
        index: 'authentication_sessions_adminUserId_idx_0ce093a3',
        columns: ['adminUserId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'authentication_sessions',
        index: 'authentication_sessions_expiresAt_idx_6b6b8c10',
        columns: ['expiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'authentication_sessions',
        index: 'authentication_sessions_idleExpiresAt_idx_b6e96886',
        columns: ['idleExpiresAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'authentication_sessions',
        index: 'authentication_sessions_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'authentication_sessions',
        foreignKey: {
          name: 'authentication_sessions_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'authentication_sessions',
        foreignKey: {
          name: 'authentication_sessions_adminUserId_fkey',
          columns: ['adminUserId'],
          references: { schema: 'public', table: 'admin_users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

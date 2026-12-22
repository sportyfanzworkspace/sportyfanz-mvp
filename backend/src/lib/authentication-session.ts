import { randomUUID } from "node:crypto";
import { db } from "@/lib/prisma";

export type SessionKind = "fan" | "admin";

export type SessionIdentity = {
  sessionId: string;
  accountId: number;
  kind: SessionKind;
  sessionVersion?: number;
};

export const SESSION_IDLE_SECONDS = 600;
export const SESSION_MAX_SECONDS = 604800;

const sessionRow = {
  id: "pg/text@1",
  idleExpiresAt: "pg/timestamptz-string@1",
  expiresAt: "pg/timestamptz-string@1",
  serverNow: "pg/timestamptz-string@1",
} as const;

export async function createAuthenticationSession(
  kind: SessionKind,
  accountId: number
) {
  const sessionId = randomUUID();

  const plan = db.raw.sql`
    WITH stamp AS (
      SELECT clock_timestamp() AS now
    )
    INSERT INTO public.authentication_sessions (
      "id", "userId", "adminUserId",
      "createdAt", "lastActivityAt",
      "idleExpiresAt", "expiresAt"
    )
    SELECT
      ${sessionId},
      CASE
        WHEN ${kind} = 'fan'
        THEN ${accountId}::integer
        ELSE NULL::integer
      END,
      CASE
        WHEN ${kind} = 'admin'
        THEN ${accountId}::integer
        ELSE NULL::integer
      END,
      now,
      now,
      now + INTERVAL '10 minutes',
      now + INTERVAL '168 hours'
    FROM stamp
    RETURNING "id"
  `.returnsRow({
    id: "pg/text@1",
  }).build();

  await db.transaction(async tx => {
    let created = false;

    for await (const row of tx.query(plan)) {
      created = row.id === sessionId;
    }

    if (!created) {
      throw new Error("AUTH_SESSION_CREATION_FAILED");
    }
  });

  return sessionId;
}

export async function validateAuthenticationSession(
  identity: SessionIdentity,
  touch = false
) {
  const { sessionId, accountId, kind } = identity;

  return db.transaction(async tx => {
    const lock = db.raw.sql`
      SELECT "id"
      FROM public.authentication_sessions
      WHERE "id" = ${sessionId}
        AND (
          (${kind} = 'fan' AND "userId" = ${accountId})
          OR
          (${kind} = 'admin' AND "adminUserId" = ${accountId})
        )
      FOR UPDATE
    `.returnsRow({
      id: "pg/text@1",
    }).build();

    let found = false;

    for await (const row of tx.query(lock)) {
      found = row.id === sessionId;
    }

    if (!found) return null;

    if (kind === "admin") {
      const admin = await tx.orm.public.AdminUser.first({
        id: accountId,
      });

      if (
        !admin ||
        admin.status !== "ACTIVE" ||
        admin.role !== "ADMIN" ||
        admin.sessionVersion !== identity.sessionVersion
      ) {
        return null;
      }
    } else {
      const user = await tx.orm.public.User.first({
        id: accountId,
      });

      if (!user || user.status !== "ACTIVE") {
        return null;
      }
    }

    const plan = touch
      ? db.raw.sql`
          WITH stamp AS (
            SELECT clock_timestamp() AS now
          )
          UPDATE public.authentication_sessions AS s
          SET
            "lastActivityAt" = stamp.now,
            "idleExpiresAt" = LEAST(
              stamp.now + INTERVAL '10 minutes',
              s."expiresAt"
            )
          FROM stamp
          WHERE s."id" = ${sessionId}
            AND s."revokedAt" IS NULL
            AND s."idleExpiresAt" > stamp.now
            AND s."expiresAt" > stamp.now
            AND s."lastActivityAt" <= stamp.now
          RETURNING
            s."id",
            s."idleExpiresAt",
            s."expiresAt",
            stamp.now AS "serverNow"
        `.returnsRow(sessionRow).build()
      : db.raw.sql`
          WITH stamp AS (
            SELECT clock_timestamp() AS now
          )
          SELECT
            s."id",
            s."idleExpiresAt",
            s."expiresAt",
            stamp.now AS "serverNow"
          FROM public.authentication_sessions AS s
          CROSS JOIN stamp
          WHERE s."id" = ${sessionId}
            AND s."revokedAt" IS NULL
            AND s."idleExpiresAt" > stamp.now
            AND s."expiresAt" > stamp.now
        `.returnsRow(sessionRow).build();

    for await (const row of tx.query(plan)) {
      return row;
    }

    return null;
  });
}

export async function revokeAuthenticationSession(
  identity: SessionIdentity
) {
  const plan = db.raw.sql`
    UPDATE public.authentication_sessions
    SET "revokedAt" = GREATEST(
      clock_timestamp(),
      "createdAt"
    )
    WHERE "id" = ${identity.sessionId}
      AND "revokedAt" IS NULL
      AND (
        (
          ${identity.kind} = 'fan'
          AND "userId" = ${identity.accountId}
        )
        OR
        (
          ${identity.kind} = 'admin'
          AND "adminUserId" = ${identity.accountId}
        )
      )
    RETURNING "id"
  `.returnsRow({
    id: "pg/text@1",
  }).build();

  await db.transaction(async tx => {
    for await (const row of tx.query(plan)) {
      void row;
    }
  });
}

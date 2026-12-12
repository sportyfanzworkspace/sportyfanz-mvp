import { cookies } from "next/headers";
import { jwtVerify, SignJWT } from "jose";
import bcrypt from "bcryptjs";
import {
  createAuthenticationSession,
  validateAuthenticationSession,
  revokeAuthenticationSession,
  SESSION_MAX_SECONDS,
  type SessionIdentity,
  type SessionKind,
} from "@/lib/authentication-session";

const FAN_SESSION_COOKIE = "sportyfanz_session";
const ADMIN_SESSION_COOKIE = "sportyfanz_admin_session";

function getSecret() {
  const value = process.env.AUTH_SECRET;

  if (!value || value.length < 32) {
    throw new Error(
      "AUTH_SECRET must be configured with at least 32 characters."
    );
  }

  return new TextEncoder().encode(value);
}

function isValidId(id: unknown): id is number {
  return (
    typeof id === "number" &&
    Number.isSafeInteger(id) &&
    id > 0
  );
}

function cookieName(kind: SessionKind) {
  return kind === "fan"
    ? FAN_SESSION_COOKIE
    : ADMIN_SESSION_COOKIE;
}

async function readIdentity(
  kind: SessionKind
): Promise<SessionIdentity | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(cookieName(kind))?.value;

  if (!token) return null;

  try {
    const { payload } = await jwtVerify(
      token,
      getSecret(),
      { algorithms: ["HS256"] }
    );

    const accountId = kind === "fan"
      ? payload.userId
      : payload.adminUserId;

    if (
      !isValidId(accountId) ||
      payload.kind !== kind ||
      typeof payload.sessionId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(payload.sessionId)
    ) {
      return null;
    }

    const identity: SessionIdentity = {
      kind,
      accountId,
      sessionId: payload.sessionId,
    };

    if (kind === "admin") {
      const version = payload.sessionVersion;

      if (
        typeof version !== "number" ||
        !Number.isSafeInteger(version) ||
        version < 0
      ) {
        return null;
      }

      identity.sessionVersion = version;
    }

    return identity;
  } catch {
    return null;
  }
}

async function setSession(
  kind: SessionKind,
  accountId: number,
  sessionVersion = 0
) {
  if (!isValidId(accountId)) {
    throw new Error("A valid account ID is required.");
  }

  if (
    kind === "admin" &&
    (
      !Number.isSafeInteger(sessionVersion) ||
      sessionVersion < 0
    )
  ) {
    throw new Error("Invalid admin session version.");
  }

  const secret = getSecret();
  const previous = await readIdentity(kind);

  const sessionId = await createAuthenticationSession(
    kind,
    accountId
  );

  const claims = kind === "fan"
    ? { kind, sessionId, userId: accountId }
    : {
        kind,
        sessionId,
        adminUserId: accountId,
        sessionVersion,
      };

  const token = await new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(secret);

  if (previous) {
    await revokeAuthenticationSession(previous);
  }

  const cookieStore = await cookies();

  cookieStore.set(cookieName(kind), token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SESSION_MAX_SECONDS,
    path: "/",
  });
}

export async function getSessionStatus(
  kind: SessionKind,
  touch = false
) {
  const identity = await readIdentity(kind);

  if (!identity) return null;

  const session = await validateAuthenticationSession(
    identity,
    touch
  );

  if (!session) return null;

  return {
    identity,
    session,
  };
}

export async function createSession(userId: number) {
  await setSession("fan", userId);
}

export async function getCurrentUserId() {
  const result = await getSessionStatus("fan");
  return result?.identity.accountId ?? null;
}

export async function getAdminSession() {
  const result = await getSessionStatus("admin");

  if (!result) return null;

  return {
    adminUserId: result.identity.accountId,
    sessionVersion: result.identity.sessionVersion!,
  };
}

export async function createAdminSession(
  adminUserId: number,
  sessionVersion = 0
) {
  await setSession(
    "admin",
    adminUserId,
    sessionVersion
  );
}

export async function getCurrentAdminUserId() {
  const session = await getAdminSession();
  return session?.adminUserId ?? null;
}

async function endSession(kind: SessionKind) {
  const identity = await readIdentity(kind);

  if (identity) {
    await revokeAuthenticationSession(identity);
  }

  const cookieStore = await cookies();

  cookieStore.set(cookieName(kind), "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    expires: new Date(0),
    path: "/",
  });
}

export async function logout() {
  await endSession("fan");
}

export async function logoutAdmin() {
  await endSession("admin");
}

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(
  password: string,
  hash: string
) {
  return bcrypt.compare(password, hash);
}

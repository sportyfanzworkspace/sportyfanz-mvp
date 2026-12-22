import { authenticationSessionResponse } from "@/lib/authentication-session-response";

export async function GET() {
  return authenticationSessionResponse("admin", false);
}

export async function POST() {
  return authenticationSessionResponse("admin", true);
}

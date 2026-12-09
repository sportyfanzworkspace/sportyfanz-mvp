import { authenticationSessionResponse } from "@/lib/authentication-session-response";

export async function GET() {
  return authenticationSessionResponse("fan", false);
}

export async function POST() {
  return authenticationSessionResponse("fan", true);
}

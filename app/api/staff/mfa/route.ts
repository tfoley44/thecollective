import { handleStudioStaffMfa } from "@/lib/studio-staff";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return handleStudioStaffMfa(request);
}
export function POST(request: Request) {
  return handleStudioStaffMfa(request);
}

import { handleStudioStaffAuth } from "@/lib/studio-staff";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return handleStudioStaffAuth(request);
}
export function POST(request: Request) {
  return handleStudioStaffAuth(request);
}

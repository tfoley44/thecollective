import { handleStudioStaffReviews } from "@/lib/studio-staff";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return handleStudioStaffReviews(request);
}

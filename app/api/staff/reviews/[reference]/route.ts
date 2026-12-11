import { handleStudioStaffReviews } from "@/lib/studio-staff";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ reference: string }> };
export async function GET(request: Request, context: Context) {
  return handleStudioStaffReviews(request, (await context.params).reference);
}
export async function PATCH(request: Request, context: Context) {
  return handleStudioStaffReviews(request, (await context.params).reference);
}

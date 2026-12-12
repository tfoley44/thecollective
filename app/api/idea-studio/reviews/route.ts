import { handleStudioReview } from "@/lib/studio-leads";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function POST(request: Request) {
  return handleStudioReview(request);
}

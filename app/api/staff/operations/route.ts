import { handleStudioStaffOperations } from "@/lib/studio-operations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleStudioStaffOperations(request);
}

// Prevent framework-generated HEAD/OPTIONS or mutation responses from bypassing
// the handler's GET-only denial and private response-header contract.
export const HEAD = GET;
export const OPTIONS = GET;
export const POST = GET;
export const PUT = GET;
export const PATCH = GET;
export const DELETE = GET;

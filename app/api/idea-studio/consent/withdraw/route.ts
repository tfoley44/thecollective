import { handleStudioConsent, studioConsentPage } from "@/lib/studio-leads";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET() {
  return studioConsentPage("withdraw");
}
export function POST(request: Request) {
  return handleStudioConsent(request, "withdraw");
}

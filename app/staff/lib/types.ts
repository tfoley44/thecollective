import type { StudioBrief } from "@/lib/idea-studio";
import type { StudioOperationsStatus } from "@/lib/studio-operations";

export type { StudioOperationsStatus };
export type Enrollment = { factorId: string; qrCode?: string; secret?: string };
export type ConsoleState = "loading" | "login" | "mfa" | "reviews";
export type Factor = { id: string; name: string; status: string };
export type Summary = { reference: string; status: string; created_at: string };
export type Review = {
  reference: string;
  status: string;
  createdAt: string;
  consentState: string;
  suppressed: boolean;
  notificationStatus: string;
  snapshot: {
    name: string;
    email: string;
    company: string;
    source: string;
    mode: string;
    brief: StudioBrief;
  };
};
export type Result = {
  ok: boolean;
  message: string;
  httpStatus?: number;
  mfaRequired?: boolean;
  factors?: Factor[];
  factorId?: string;
  qrCode?: string;
  secret?: string;
  reviews?: Summary[];
  review?: Review;
  operations?: StudioOperationsStatus;
};

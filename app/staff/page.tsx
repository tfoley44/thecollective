import type { Metadata } from "next";
import StaffConsole from "./StaffConsole";
export const metadata: Metadata = {
  title: "Private Studio review desk",
  robots: { index: false, follow: false, nocache: true },
};
export default function StaffPage() {
  return <StaffConsole />;
}

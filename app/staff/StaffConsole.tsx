"use client";
import LoginForm from "./components/LoginForm";
import MfaForm from "./components/MfaForm";
import OperationsPanel from "./components/OperationsPanel";
import ReviewDetail from "./components/ReviewDetail";
import ReviewList from "./components/ReviewList";
import { button } from "./components/styles";
import { useStaffConsole } from "./lib/useStaffConsole";

export default function StaffConsole() {
  const desk = useStaffConsole();
  return (
    <section className="mx-auto max-w-5xl px-5 py-12 text-slate-900">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm uppercase tracking-wider text-slate-500">
            Individual staff access
          </p>
          <h1 className="text-3xl font-semibold">Studio review desk</h1>
        </div>
        {desk.state !== "login" && desk.state !== "loading" && (
          <button className={button} disabled={desk.busy} onClick={desk.logout}>
            Sign out
          </button>
        )}
      </div>
      <p
        className="mb-6 rounded-lg bg-slate-100 p-4 text-sm"
        role="status"
        aria-live="polite"
      >
        {desk.message || "Checking staff access…"}
      </p>
      {desk.state === "reviews" && <OperationsPanel {...desk} />}
      {desk.state === "login" && <LoginForm {...desk} />}
      {desk.state === "mfa" && <MfaForm {...desk} />}
      {desk.state === "reviews" && (
        <div className="grid gap-8 md:grid-cols-[260px_1fr]">
          <ReviewList {...desk} />
          <ReviewDetail {...desk} />
        </div>
      )}
    </section>
  );
}

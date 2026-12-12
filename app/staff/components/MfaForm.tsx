import type { FormEvent } from "react";
import type { Enrollment, Factor } from "../lib/types";
import { button, control } from "./styles";
export default function MfaForm({
  busy,
  factors,
  enrollment,
  enroll,
  verify,
}: {
  busy: boolean;
  factors: Factor[];
  enrollment?: Enrollment;
  enroll: () => Promise<void>;
  verify: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  const qr = enrollment?.qrCode;
  const qrSource = qr?.startsWith("data:image/svg+xml")
    ? qr
    : qr?.startsWith("<svg")
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`
      : undefined;
  return (
    <div className="max-w-lg space-y-5">
      <h2 className="text-xl font-semibold">Verify your authenticator</h2>
      <p>
        No records are accessible until your individual account completes MFA.
      </p>
      {!factors.length && !enrollment && (
        <button className={button} disabled={busy} onClick={enroll}>
          Enroll an authenticator
        </button>
      )}
      {enrollment && (
        <div className="rounded-lg border p-4">
          <p>
            Scan this QR code in your authenticator. Do not share or screenshot
            this secret.
          </p>
          {qrSource && (
            <img
              src={qrSource}
              width={220}
              height={220}
              alt="Authenticator enrollment QR code"
            />
          )}
          <p className="mt-2 break-all font-mono text-sm">
            Manual secret: {enrollment.secret}
          </p>
        </div>
      )}
      <form onSubmit={verify} className="space-y-4">
        {!enrollment && (
          <label className="block">
            Authenticator
            <select name="factorId" className={control} required>
              {factors.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          Six-digit code
          <input
            name="code"
            className={control}
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            autoComplete="one-time-code"
            required
          />
        </label>
        <button
          className={button}
          disabled={busy || (!enrollment && !factors.length)}
        >
          Verify MFA
        </button>
      </form>
      <p className="text-sm text-slate-500">
        An interrupted enrollment or lost authenticator requires the approved
        staff administrator recovery procedure. This area does not reset MFA.
      </p>
    </div>
  );
}

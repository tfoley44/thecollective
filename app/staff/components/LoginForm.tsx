import type { FormEvent } from "react";
import { button, control } from "./styles";
export default function LoginForm({
  busy,
  login,
}: {
  busy: boolean;
  login: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  return (
    <form onSubmit={login} className="max-w-md space-y-4">
      <p>
        Use your approved staff account. Public signup and shared credentials
        are not supported. Saved briefs require MFA.
      </p>
      <label className="block">
        Staff email
        <input
          className={control}
          name="email"
          type="email"
          autoComplete="username"
          required
          maxLength={254}
        />
      </label>
      <label className="block">
        Password
        <input
          className={control}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={200}
        />
      </label>
      <button className={button} disabled={busy}>
        Sign in
      </button>
    </form>
  );
}

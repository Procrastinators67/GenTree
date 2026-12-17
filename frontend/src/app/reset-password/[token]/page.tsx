"use client";

import { motion } from "motion/react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { api, errorMessage } from "@/lib/api";
import { BrandMark } from "@/components/BrandLogo";

type Status = "loading" | "ready" | "invalid" | "done";

export default function ResetPasswordPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token;

  const [status, setStatus] = useState<Status>("loading");
  const [email, setEmail] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setStatus("invalid");
      return;
    }

    api
      .checkResetToken(token)
      .then((data) => {
        if (!data.valid) {
          setStatus("invalid");
          return;
        }
        setEmail(data.email ?? null);
        setStatus("ready");
      })
      .catch((err) => {
        // A link that cannot be checked is shown as unavailable, but the
        // reason is kept in the console so a dead server is not mistaken
        // for an expired link.
        console.error("Could not check the reset link.", err);
        setStatus("invalid");
      });
  }, [token]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      await api.resetPassword(token!, password);
      setStatus("done");
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not change your password. Please try again, or ask for a new reset link.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f7faf9] px-4">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-[400px] rounded-2xl border border-[#e3e5e9] bg-white p-7 shadow-sm"
      >
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-[#e3e5e9]">
          <BrandMark size={32} />
        </div>

        {status === "loading" && (
          <p className="text-center text-[13.5px] text-[#6b7280]">
            Checking reset link…
          </p>
        )}

        {status === "ready" && (
          <>
            <h1 className="text-center text-[19px] font-bold text-[#1f2937]">
              Choose a new password
            </h1>
            {email && (
              <p className="mt-2 text-center text-[13px] leading-relaxed text-[#6b7280]">
                For the account <strong>{email}</strong>
              </p>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-3">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] text-red-700">
                  {error}
                </div>
              )}

              <label className="block">
                <span className="text-[12px] font-medium text-[#4b5563]">
                  New password
                </span>
                <input
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2.5 text-[13.5px] outline-none transition focus:border-[#349783]"
                />
              </label>

              <label className="block">
                <span className="text-[12px] font-medium text-[#4b5563]">
                  Confirm new password
                </span>
                <input
                  required
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2.5 text-[13.5px] outline-none transition focus:border-[#349783]"
                />
              </label>

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-[#349783] px-3 py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-[#2b7c6b] disabled:opacity-50"
              >
                {busy ? "Please wait…" : "Change password"}
              </button>
            </form>
          </>
        )}

        {status === "invalid" && (
          <>
            <h1 className="text-center text-[17px] font-bold text-[#1f2937]">
              Reset link unavailable
            </h1>
            <p className="mt-2 text-center text-[13px] leading-relaxed text-[#6b7280]">
              This reset link is not valid, or it has expired. Ask for a new one
              and use the newest link.
            </p>
            <a
              href="/login"
              className="mt-5 block w-full rounded-lg bg-[#349783] px-4 py-2.5 text-center text-[13.5px] font-semibold text-white transition hover:bg-[#2b7c6b]"
            >
              Request a new link
            </a>
          </>
        )}

        {status === "done" && (
          <>
            <h1 className="text-center text-[19px] font-bold text-[#1f2937]">
              Your password has been changed
            </h1>
            <p className="mt-2 text-center text-[13px] leading-relaxed text-[#6b7280]">
              You can now sign in with your new password.
            </p>
            <a
              href="/login"
              className="mt-5 block w-full rounded-lg bg-[#349783] px-4 py-2.5 text-center text-[13.5px] font-semibold text-white transition hover:bg-[#2b7c6b]"
            >
              Go to sign in
            </a>
          </>
        )}
      </motion.div>
    </main>
  );
}

"use client";

import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError, clearTokens, setTokens } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";

export default function LoginPage() {
  const router = useRouter();
  const setSession = useAppStore((s) => s.setSession);
  const logout = useAppStore((s) => s.logout);
  const currentUser = useAppStore((s) => s.user);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adminBusy, setAdminBusy] = useState(false);

  // Landing here while already signed in means the visitor wants to switch
  // accounts. Drop the previous session so the new credentials are used.
  useEffect(() => {
    if (currentUser) {
      logout();
      clearTokens();
    }
  }, [currentUser, logout]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "register") {
        await api.register({ username, email, password });
      }
      const tokens = await api.login(username, password);
      setTokens(tokens.access, tokens.refresh);
      const profile = await api.me();
      setSession(tokens.access, profile);
      router.push("/tree");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Something went wrong. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  /** Sign in as the built-in administrator without entering credentials. */
  async function handleAdminLogin() {
    setAdminBusy(true);
    setError(null);
    try {
      const tokens = await api.adminLogin();
      setTokens(tokens.access, tokens.refresh);
      const profile = await api.me();
      setSession(tokens.access, profile);
      router.push("/tree");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Admin access is not available on this server.",
      );
    } finally {
      setAdminBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f7faf9] px-4">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="w-full max-w-[380px] rounded-2xl border border-[#e3e5e9] bg-white p-7 shadow-sm"
      >
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#349783] text-[19px] font-bold text-white">
            G
          </div>
          <div>
            <h1 className="text-[19px] font-bold leading-tight text-[#1f2937]">
              GenTree
            </h1>
            <p className="text-[12.5px] text-[#6b7280]">
              Map your family, together.
            </p>
          </div>
        </div>

        <div className="mb-5 flex rounded-lg bg-[#f7faf9] p-0.5">
          {(["login", "register"] as const).map((item) => (
            <button
              key={item}
              onClick={() => {
                setMode(item);
                setError(null);
              }}
              className={`flex-1 rounded-md py-1.5 text-[12.5px] font-semibold transition ${
                mode === item
                  ? "bg-white text-[#349783] shadow-sm"
                  : "text-[#6b7280]"
              }`}
            >
              {item === "login" ? "Sign in" : "Create account"}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] text-red-700">
              {error}
            </div>
          )}

          <label className="block">
            <span className="text-[12px] font-medium text-[#4b5563]">Username</span>
            <input
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2.5 text-[13.5px] outline-none transition focus:border-[#349783]"
            />
          </label>

          {mode === "register" && (
            <label className="block">
              <span className="text-[12px] font-medium text-[#4b5563]">Email</span>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2.5 text-[13.5px] outline-none transition focus:border-[#349783]"
              />
            </label>
          )}

          <label className="block">
            <span className="text-[12px] font-medium text-[#4b5563]">Password</span>
            <input
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={
                mode === "register" ? "new-password" : "current-password"
              }
              className="mt-1 w-full rounded-lg border border-[#e3e5e9] px-3 py-2.5 text-[13.5px] outline-none transition focus:border-[#349783]"
            />
          </label>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-[#349783] px-3 py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-[#2b7c6b] disabled:opacity-50"
          >
            {busy
              ? "Please wait…"
              : mode === "login"
                ? "Sign in"
                : "Create account"}
          </button>
        </form>

        <div className="mt-4 flex items-center gap-3">
          <span className="h-px flex-1 bg-[#e3e5e9]" />
          <span className="text-[11px] uppercase tracking-wide text-[#949aa6]">
            or
          </span>
          <span className="h-px flex-1 bg-[#e3e5e9]" />
        </div>

        <button
          type="button"
          onClick={handleAdminLogin}
          disabled={adminBusy}
          className="mt-4 w-full rounded-lg border border-[#e3e5e9] bg-[#f7faf9] px-3 py-2.5 text-[13.5px] font-semibold text-[#4b5563] transition hover:border-[#349783] hover:text-[#2b7c6b] disabled:opacity-50"
        >
          {adminBusy ? "Please wait…" : "Admin access"}
        </button>

        <p className="mt-5 text-center text-[11.5px] leading-relaxed text-[#949aa6]">
          GenTree keeps your family history private. Share only what you choose.
        </p>
      </motion.div>
    </main>
  );
}

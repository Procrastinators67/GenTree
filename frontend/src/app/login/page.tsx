"use client";

import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, clearTokens, setTokens } from "@/lib/api";
import { useAppStore } from "@/store/useAppStore";
import { BrandMark, BrandWordmark } from "@/components/BrandLogo";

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

  // Landing here while already signed in means the visitor wants to switch
  // accounts. Drop the previous session so the new credentials are used.
  //
  // This must only consider the session that existed when the page loaded.
  // Deriving it from the reactive `currentUser` value would also fire right
  // after a successful sign-in and wipe the token we just issued, bouncing
  // the user back to the "please sign in" screen.
  const initialUser = useRef(currentUser);
  useEffect(() => {
    if (initialUser.current) {
      logout();
      clearTokens();
    }
  }, [logout]);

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
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Something went wrong. Try again.",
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
        transition={{ duration: 0.35 }}
        className="w-full max-w-[380px] rounded-2xl border border-[#e3e5e9] bg-white p-7 shadow-sm"
      >
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white ring-1 ring-[#e3e5e9]">
            <BrandMark size={30} />
          </div>
          <div>
            <h1>
              <BrandWordmark height={22} />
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

        <p className="mt-5 text-center text-[11.5px] leading-relaxed text-[#949aa6]">
          GenTree keeps your family history private. Share only what you choose.
        </p>
      </motion.div>
    </main>
  );
}

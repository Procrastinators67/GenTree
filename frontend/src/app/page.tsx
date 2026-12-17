"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { useAppStore } from "@/store/useAppStore";
import { BrandMark, BrandWordmark } from "@/components/BrandLogo";
import { ensureTestSession, isUnifiedUserEnabled } from "@/lib/api";

export default function HomePage() {
  const router = useRouter();
  const token = useAppStore((s) => s.token);

  useEffect(() => {
    if (token) {
      router.replace("/tree");
      return;
    }
    // With the development-only flag on, the app signs in as the fixed test
    // account and goes straight to the tree, so the landing page never asks
    // the visitor to sign in.
    if (!isUnifiedUserEnabled()) return;
    let cancelled = false;
    ensureTestSession()
      .then(() => {
        if (!cancelled) router.replace("/tree");
      })
      .catch(() => {
        // A failure here leaves the visitor on the landing page with the
        // usual "Get started" link, which is the normal way in.
      });
    return () => {
      cancelled = true;
    };
  }, [token, router]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#f7faf9] px-6 text-center">
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="max-w-[560px]"
      >
        <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-sm ring-1 ring-[#e3e5e9]">
          <BrandMark size={40} />
        </div>
        <h1 className="flex justify-center">
          <BrandWordmark height={44} />
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-[#6b7280]">
          A collaborative family tree that understands real genealogies —
          multiple marriages, adoptions, cousin marriages and approximate
          dates, all laid out on one infinite canvas.
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
          <Link
            href="/login"
            className="rounded-lg bg-[#349783] px-5 py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-[#2b7c6b]"
          >
            Get started
          </Link>
        </div>

        <ul className="mt-12 grid gap-3 text-left sm:grid-cols-2">
          {[
            ["Animated canvas", "Pan, zoom and search across an infinite tree."],
            ["Auto-scaling layout", "Hierarchy, fan chart and timeline views."],
            ["Kinship path finder", "Second cousin, once removed — computed."],
            ["Shared editing", "Invite links with viewer, editor and branch roles."],
          ].map(([title, body]) => (
            <li
              key={title}
              className="rounded-xl border border-[#e3e5e9] bg-white p-4"
            >
              <p className="text-[13.5px] font-semibold text-[#1f2937]">{title}</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-[#6b7280]">
                {body}
              </p>
            </li>
          ))}
        </ul>
      </motion.div>
    </main>
  );
}

"use client";

import { motion } from "motion/react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { api, errorMessage } from "@/lib/api";
import { BrandMark } from "@/components/BrandLogo";
import { useAppStore } from "@/store/useAppStore";

export default function InvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const setActiveTree = useAppStore((s) => s.setActiveTree);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [treeName, setTreeName] = useState("");
  const [role, setRole] = useState("");

  useEffect(() => {
    const inviteToken = params?.token;
    if (!inviteToken) {
      setStatus("error");
      setMessage("This invite link is malformed.");
      return;
    }

    api
      .previewInvite(inviteToken)
      .then((data) => {
        setTreeName(data.tree_name);
        setRole(data.role);
        if (!data.usable) {
          setStatus("error");
          setMessage("This invite link has expired or been revoked.");
        } else {
          setStatus("ready");
        }
      })
      .catch((err) => {
        console.error("Could not check the invite link.", err);
        setStatus("error");
        setMessage(
          errorMessage(
            err,
            "We could not check this invite link. Check your connection and try again.",
          ),
        );
      });
  }, [params]);

  async function accept() {
    try {
      const result = await api.acceptInvite(params!.token);
      setActiveTree(result.tree.id);
      router.push("/tree");
    } catch (err) {
      setStatus("error");
      setMessage(
        errorMessage(
          err,
          "We could not accept this invite. The link may have expired. Ask for a new one and try again.",
        ),
      );
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f7faf9] px-4">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-[400px] rounded-2xl border border-[#e3e5e9] bg-white p-7 text-center shadow-sm"
      >
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-[#e3e5e9]">
          <BrandMark size={32} />
        </div>

        {status === "loading" && (
          <p className="text-[13.5px] text-[#6b7280]">Checking invite…</p>
        )}

        {status === "ready" && (
          <>
            <h1 className="text-[19px] font-bold text-[#1f2937]">
              Join “{treeName}”
            </h1>
            <p className="mt-2 text-[13px] leading-relaxed text-[#6b7280]">
              You have been invited as a <strong>{role}</strong>.{" "}
              {role === "editor"
                ? "You will be able to add and edit family members."
                : "You will be able to browse the tree."}
            </p>
            {token ? (
              <button
                onClick={accept}
                className="mt-5 w-full rounded-lg bg-[#349783] px-4 py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-[#2b7c6b]"
              >
                Accept invitation
              </button>
            ) : (
              <a
                href="/login"
                className="mt-5 block w-full rounded-lg bg-[#349783] px-4 py-2.5 text-[13.5px] font-semibold text-white transition hover:bg-[#2b7c6b]"
              >
                Sign in to accept
              </a>
            )}
          </>
        )}

        {status === "error" && (
          <>
            <h1 className="text-[17px] font-bold text-[#1f2937]">
              Invite unavailable
            </h1>
            <p className="mt-2 text-[13px] text-[#6b7280]">{message}</p>
            <a
              href="/login"
              className="mt-5 block w-full rounded-lg border border-[#e3e5e9] px-4 py-2.5 text-[13.5px] font-semibold text-[#4b5563] transition hover:bg-[#f7faf9]"
            >
              Go to GenTree
            </a>
          </>
        )}
      </motion.div>
    </main>
  );
}

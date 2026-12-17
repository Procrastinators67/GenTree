"use client";

import { motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { Copy, Link2, Shield, UserPlus, X } from "lucide-react";

import { api, errorMessage } from "@/lib/api";
import type { Invite, Member, Person } from "@/lib/types";

interface SharePanelProps {
  treeId: number;
  people: Person[];
  isOwner: boolean;
  onClose: () => void;
}

export function SharePanel({ treeId, people, isOwner, onClose }: SharePanelProps) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviteRole, setInviteRole] = useState("viewer");
  const [inviteScope, setInviteScope] = useState("");
  const [addUsername, setAddUsername] = useState("");
  const [addRole, setAddRole] = useState("viewer");
  const [addScope, setAddScope] = useState("");

  const load = useCallback(async () => {
    try {
      const [memberData, inviteData] = await Promise.all([
        api.members(treeId),
        api.invites(treeId),
      ]);
      setMembers(memberData);
      setInvites(inviteData);
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not load the sharing settings. Check your connection and try again.",
        ),
      );
    }
  }, [treeId]);

  useEffect(() => {
    load();
  }, [load]);

  async function createInvite() {
    setError(null);
    try {
      await api.createInvite(treeId, {
        role: inviteRole,
        scope_person: inviteScope ? Number(inviteScope) : null,
      });
      await load();
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not create the invite link. Please try again.",
        ),
      );
    }
  }

  async function copyInvite(token: string) {
    const url = `${window.location.origin}/invite/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(token);
      window.setTimeout(() => setCopied(null), 1800);
    } catch (err) {
      console.error("Could not copy the invite link to the clipboard.", err);
      setError("Could not copy to the clipboard.");
    }
  }

  async function addMember() {
    setError(null);
    try {
      await api.addMember(treeId, {
        username: addUsername,
        role: addRole,
        scope_person: addScope ? Number(addScope) : null,
      });
      setAddUsername("");
      await load();
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not add this member. Check that the username exists and try again.",
        ),
      );
    }
  }

  async function removeMember(id: number) {
    try {
      await api.removeMember(treeId, id);
      await load();
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not remove this member. Please try again.",
        ),
      );
    }
  }

  async function revokeInvite(id: number) {
    try {
      await api.revokeInvite(treeId, id);
      await load();
    } catch (err) {
      setError(
        errorMessage(
          err,
          "We could not revoke this invite link. Please try again.",
        ),
      );
    }
  }

  return (
    <motion.aside
      initial={{ x: 40, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 40, opacity: 0 }}
      transition={{ type: "spring", stiffness: 280, damping: 30 }}
      className="panel-scroll absolute right-0 top-0 z-20 flex h-full w-[400px] flex-col overflow-y-auto border-l border-[#e3e5e9] bg-white shadow-xl"
      data-testid="share-panel"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-[#e3e5e9] bg-white px-4 py-3">
        <h2 className="flex items-center gap-1.5 text-[14px] font-semibold text-[#1f2937]">
          <Shield size={16} className="text-[#349783]" />
          Share & permissions
        </h2>
        <button
          onClick={onClose}
          aria-label="Close sharing"
          className="rounded-md p-1 text-[#6b7280] transition hover:bg-[#e3e5e9]"
        >
          <X size={16} />
        </button>
      </header>

      <div className="space-y-5 px-4 py-4">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] text-red-700">
            {error}
          </div>
        )}

        {/* Members */}
        <section>
          <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#6b7280]">
            Members ({members.length})
          </h3>
          <ul className="space-y-1.5">
            {members.map((member) => (
              <li
                key={member.id}
                className="flex items-center justify-between rounded-lg border border-[#e3e5e9] px-2.5 py-2"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-[#1f2937]">
                    {member.username}
                  </div>
                  <div className="truncate text-[11px] text-[#6b7280]">
                    {member.role}
                    {member.scope_person_name
                      ? ` · ${member.scope_person_name}'s branch`
                      : ""}
                  </div>
                </div>
                {isOwner && member.role !== "owner" && (
                  <button
                    onClick={() => removeMember(member.id)}
                    className="rounded-md px-2 py-1 text-[11.5px] font-medium text-red-600 transition hover:bg-red-50"
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>

          {isOwner && (
            <div className="mt-2.5 rounded-xl border border-[#e3e5e9] p-3">
              <p className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-[#4b5563]">
                <UserPlus size={13} className="text-[#349783]" />
                Add a member
              </p>
              <div className="space-y-2">
                <input
                  value={addUsername}
                  onChange={(e) => setAddUsername(e.target.value)}
                  placeholder="Username"
                  className="w-full rounded-lg border border-[#e3e5e9] px-2.5 py-1.5 text-[12.5px] outline-none focus:border-[#349783]"
                />
                <div className="flex gap-2">
                  <select
                    value={addRole}
                    onChange={(e) => setAddRole(e.target.value)}
                    className="flex-1 rounded-lg border border-[#e3e5e9] bg-white px-2 py-1.5 text-[12.5px] outline-none focus:border-[#349783]"
                  >
                    <option value="viewer">Viewer</option>
                    <option value="editor">Editor</option>
                  </select>
                  <select
                    value={addScope}
                    onChange={(e) => setAddScope(e.target.value)}
                    className="flex-1 rounded-lg border border-[#e3e5e9] bg-white px-2 py-1.5 text-[12.5px] outline-none focus:border-[#349783]"
                  >
                    <option value="">Whole tree</option>
                    {people.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  onClick={addMember}
                  disabled={!addUsername.trim()}
                  className="w-full rounded-lg bg-[#349783] px-3 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#2b7c6b] disabled:opacity-40"
                >
                  Add member
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Invite links */}
        {isOwner && (
          <section>
            <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-[#6b7280]">
              Invite links
            </h3>

            <div className="rounded-xl border border-[#e3e5e9] p-3">
              <div className="flex gap-2">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="flex-1 rounded-lg border border-[#e3e5e9] bg-white px-2 py-1.5 text-[12.5px] outline-none focus:border-[#349783]"
                >
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                </select>
                <select
                  value={inviteScope}
                  onChange={(e) => setInviteScope(e.target.value)}
                  className="flex-1 rounded-lg border border-[#e3e5e9] bg-white px-2 py-1.5 text-[12.5px] outline-none focus:border-[#349783]"
                >
                  <option value="">Whole tree</option>
                  {people.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.full_name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                onClick={createInvite}
                className="mt-2 w-full rounded-lg bg-[#349783] px-3 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#2b7c6b]"
              >
                Create invite link
              </button>
            </div>

            <ul className="mt-2.5 space-y-1.5">
              {invites.length === 0 && (
                <li className="text-[12px] text-[#949aa6]">No invite links yet.</li>
              )}
              {invites.map((invite) => (
                <li
                  key={invite.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#e3e5e9] px-2.5 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[11px] text-[#4b5563]">
                      {invite.token}
                    </div>
                    <div className="text-[11px] text-[#6b7280]">
                      {invite.role} · used {invite.use_count} time
                      {invite.use_count === 1 ? "" : "s"}
                      {invite.revoked ? " · revoked" : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      onClick={() => copyInvite(invite.token)}
                      className="rounded-md p-1.5 text-[#349783] transition hover:bg-[#e5f5ef]"
                      aria-label="Copy invite link"
                    >
                      {copied === invite.token ? (
                        <span className="text-[11px] font-semibold">✓</span>
                      ) : (
                        <Copy size={14} />
                      )}
                    </button>
                    {!invite.revoked && (
                      <button
                        onClick={() => revokeInvite(invite.id)}
                        className="rounded-md p-1.5 text-[#6b7280] transition hover:bg-red-50 hover:text-red-600"
                        aria-label="Revoke invite"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!isOwner && (
          <p className="rounded-lg bg-[#f7faf9] px-3 py-2.5 text-[12px] text-[#6b7280]">
            Only the tree owner can manage members and invite links.
          </p>
        )}

        <p className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-[#949aa6]">
          <Link2 size={13} className="mt-0.5 shrink-0" />
          Invite links let family members browse without an account. Scope a link
          to a branch to grant edit rights over just that subtree.
        </p>
      </div>
    </motion.aside>
  );
}

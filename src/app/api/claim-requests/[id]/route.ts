import { NextRequest, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { requireEditor, getServiceClient } from "@/lib/auth"
import {
  claimApprovedHtml,
  claimApprovedText,
  claimDeniedHtml,
  claimDeniedText,
  sendClaimEmail,
} from "@/lib/emails/claim-emails"
import { applyNodeInvite } from "@/lib/node-invite"
import { promoteGhostToAccount } from "@/lib/promote-ghost"
import { awardContributionTokens } from "@/lib/tokens"
import { trackServerEvent } from "@/lib/track-server"
import type { ClaimRequest } from "@/types"

function trackError(origin: string, tag: string, payload: Record<string, unknown>) {
  void fetch(`${origin}/api/track/claim-error`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tag, payload }),
  }).catch(() => {})
}

const NODE_MISSING_ERROR =
  "The profile this request points at no longer exists, so it cannot be approved. Refresh the page and use Close request."

/** Whether the claim's people row still exists. ok: false = lookup failed, so do not act on it. */
async function nodeExists(
  db: SupabaseClient,
  nodeId: string,
): Promise<{ ok: true; exists: boolean } | { ok: false }> {
  const { data, error } = await db.from("people").select("id").eq("id", nodeId).maybeSingle()
  if (error) {
    console.error("[admin claim PATCH] node lookup failed:", error)
    return { ok: false }
  }
  return { ok: true, exists: !!data }
}

/**
 * The fold repoints every claim_request on the node to the account. Any other
 * open one would linger in the queue against a profile that is now taken.
 */
async function denyCompetingClaims(
  db: SupabaseClient,
  args: { claimRequestId: string; accountId: string; adminId: string; nowIso: string },
): Promise<number> {
  const { data, error } = await db
    .from("claim_requests")
    .update({
      status: "denied",
      status_reason: "target_already_claimed",
      resolved_at: args.nowIso,
      resolved_by: args.adminId,
      updated_at: args.nowIso,
    })
    .eq("node_id", args.accountId)
    .neq("id", args.claimRequestId)
    .in("status", ["pending", "vouched"])
    .select("id")
  if (error) console.error("[admin claim PATCH] competing claims not closed:", error)
  return data?.length ?? 0
}

type Action =
  | { action: "approve" }
  | { action: "deny" }
  | { action: "close" }
  | { action: "update_notes"; editor_notes: string | null }

function parseAction(body: unknown): Action | null {
  if (!body || typeof body !== "object") return null
  const b = body as Record<string, unknown>
  if (b.action === "approve") return { action: "approve" }
  if (b.action === "deny") return { action: "deny" }
  if (b.action === "close") return { action: "close" }
  if (b.action === "update_notes") {
    const n = b.editor_notes
    if (n === null || typeof n === "string") {
      return { action: "update_notes", editor_notes: n }
    }
  }
  return null
}

// ── PATCH /api/claim-requests/[id] ────────────────────────────────────────────
// Admin-only. Body is one of:
//   { action: "approve" }
//   { action: "deny" }
//   { action: "close" }  (orphaned requests only: the people row is gone; no email)
//   { action: "update_notes", editor_notes: string | null }
//
// Approve path: the claimed node is folded into the claimant's account
// (profiles row) by promoteGhostToAccount, for member claims and for email
// claims whose email already has an account. An email claim with no account yet
// gets an invite and folds at signup. The older merge_person RPC is not used:
// it looks for a people row claimed_by the claimant, which accounts do not
// have, so it marked the node claimed in place and left it as a second page the
// claimant's account had no link to.
//
// Deny + update_notes paths are unchanged from Session 2 — simple field
// writes with a race guard on status.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const { user, response: authResponse } = await requireEditor()
  if (authResponse) return authResponse

  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const action = parseAction(raw)
  if (!action) {
    return NextResponse.json(
      { error: "action must be one of: approve, deny, close, update_notes" },
      { status: 400 },
    )
  }

  const db = getServiceClient()

  const { data: existing, error: fetchError } = await db
    .from("claim_requests")
    .select("*")
    .eq("id", id)
    .maybeSingle()
  if (fetchError) {
    console.error("[admin claim PATCH] fetch failed:", fetchError)
    return NextResponse.json({ error: "Failed to load claim request" }, { status: 500 })
  }
  if (!existing) {
    return NextResponse.json({ error: "Claim request not found" }, { status: 404 })
  }

  const current = existing as ClaimRequest
  const origin = req.headers.get("origin") ?? req.nextUrl.origin
  const nowIso = new Date().toISOString()

  // ── update_notes is a simple field write; no transition ──
  if (action.action === "update_notes") {
    const { data: updated, error } = await db
      .from("claim_requests")
      .update({
        editor_notes: action.editor_notes,
        updated_at: nowIso,
      })
      .eq("id", id)
      .select("*")
      .single()
    if (error || !updated) {
      console.error("[admin claim PATCH update_notes]", error)
      return NextResponse.json({ error: "Failed to update notes" }, { status: 500 })
    }
    return NextResponse.json(updated)
  }

  // ── approve / deny / close: status transition ──
  if (current.status !== "pending" && current.status !== "vouched") {
    return NextResponse.json(
      { error: `Claim is already ${current.status}; cannot ${action.action}` },
      { status: 409 },
    )
  }

  // ── CLOSE: resolve an orphaned request quietly ───────────────────────────
  // Only when the people row is really gone, re-checked here rather than
  // trusting the card. No email: the claimant may already own the profile by
  // another route, and the denial copy would be wrong.
  if (action.action === "close") {
    const node = await nodeExists(db, current.node_id)
    if (!node.ok) {
      return NextResponse.json({ error: "Failed to check the claimed profile" }, { status: 500 })
    }
    if (node.exists) {
      return NextResponse.json(
        { error: "This profile still exists; approve or deny the claim instead" },
        { status: 409 },
      )
    }
    const { data: closed, error: closeError } = await db
      .from("claim_requests")
      .update({
        status: "denied",
        status_reason: "node_missing_closed",
        resolved_at: nowIso,
        resolved_by: user.id,
        updated_at: nowIso,
      })
      .eq("id", id)
      .eq("status", current.status) // race guard against another editor
      .select("*")
      .single()
    if (closeError || !closed) {
      console.error("[admin claim PATCH close]", closeError)
      return NextResponse.json(
        { error: "Status changed in another session; please refresh" },
        { status: 409 },
      )
    }
    trackServerEvent(origin, "claim-event", "claim_status_changed", {
      claim_request_id: id,
      from: current.status,
      to: "denied",
      reason: "node_missing_closed",
    }, { actorId: user.id })
    return NextResponse.json(closed)
  }

  // ── APPROVE (public_invite): email-first claim ───────────────────────────
  // node-claim-by-admin-invite. Mark the claim approved, then run the shared
  // applyNodeInvite steps (stamp invite_email, flip catalog -> unclaimed). If
  // the email already has an account the node folds in right there; otherwise
  // the account-creating invite goes out and the fold-in happens at signup (see
  // /api/public/admin-invite-complete). Idempotent: re-approve is blocked by the
  // status guard above. The claim-update runs FIRST so a racing second approver
  // loses on the status race guard and never re-stamps or double-emails.
  if (action.action === "approve" && current.claim_kind === "public_invite") {
    const email = current.claimant_email
    if (!email) {
      return NextResponse.json({ error: "Claim has no email to invite" }, { status: 400 })
    }
    // Without this a vanished node would be marked approved with no invite sent.
    const node = await nodeExists(db, current.node_id)
    if (!node.ok) {
      return NextResponse.json({ error: "Failed to check the claimed profile" }, { status: 500 })
    }
    if (!node.exists) {
      return NextResponse.json({ error: NODE_MISSING_ERROR }, { status: 409 })
    }

    const { data: updated, error: updErr } = await db
      .from("claim_requests")
      .update({
        status: "approved",
        status_reason: "admin_approved",
        resolved_at: nowIso,
        resolved_by: user.id,
        updated_at: nowIso,
      })
      .eq("id", id)
      .eq("status", current.status) // race guard against another editor
      .select("*")
      .single()
    if (updErr || !updated) {
      console.error("[admin claim PATCH approve invite]", updErr)
      return NextResponse.json(
        { error: "Status changed in another session; please refresh" },
        { status: 409 },
      )
    }

    const invite = await applyNodeInvite(db, {
      nodeId: current.node_id,
      email,
      origin,
      approvedClaim: { id, adminId: user.id },
    })
    const accountId = invite.ok ? invite.accountId : null
    if (accountId) {
      await denyCompetingClaims(db, { claimRequestId: id, accountId, adminId: user.id, nowIso })
    }
    if (!invite.ok) {
      // The claim is approved; a missing node only means the invite email/stamp
      // could not run. Log rather than 500 on this edge (a real visitor claim
      // always has its node).
      console.error("[admin claim PATCH approve invite] node missing:", current.node_id)
    }

    trackServerEvent(origin, "claim-event", "claim_node_approved", {
      claim_request_id: id,
      node_id: current.node_id,
      verification_tier: current.verification_tier,
      folded: !!accountId,
    }, { actorId: user.id })

    return NextResponse.json({ ...updated, outcome: accountId ? "linked" : "invited" })
  }

  // ── APPROVE (member): fold the node into the claimant's account ──────────
  // Fold first, status second. The fold is one transaction that row-locks the
  // node, so a racing approver gets "does not exist"; a crash in between leaves
  // a request the queue shows as already owned by the claimant, closable.
  if (action.action === "approve") {
    const claimantId = current.claimant_id
    if (!claimantId) {
      return NextResponse.json({ error: "Claim has no claimant account" }, { status: 400 })
    }

    const [nodeRes, profileRes, userRes] = await Promise.all([
      db
        .from("people")
        .select("display_name, invited_by, claimed_by")
        .eq("id", current.node_id)
        .maybeSingle(),
      db.from("profiles").select("id, is_archived").eq("id", claimantId).maybeSingle(),
      db.auth.admin.getUserById(claimantId),
    ])
    if (nodeRes.error || profileRes.error) {
      console.error("[admin claim PATCH approve lookup]", nodeRes.error ?? profileRes.error)
      return NextResponse.json({ error: "Failed to check the claimed profile" }, { status: 500 })
    }
    const node = nodeRes.data
    if (!node) return NextResponse.json({ error: NODE_MISSING_ERROR }, { status: 409 })
    if (node.claimed_by) {
      return NextResponse.json({ error: "This profile is already claimed" }, { status: 409 })
    }
    if (!profileRes.data || profileRes.data.is_archived) {
      return NextResponse.json(
        { error: "The claimant has no active account to link this profile to" },
        { status: 409 },
      )
    }

    // Read before the fold deletes the row.
    const personName = (node.display_name as string | null) ?? "your profile"
    const inviterId = (node.invited_by as string | null) ?? null
    const email = userRes.data.user?.email?.toLowerCase() ?? null

    const fold = await promoteGhostToAccount(db, {
      ghostId: current.node_id,
      userId: claimantId,
      placeholderName: email ? email.split("@")[0] : "",
      note: "admin_approved_member_claim",
      adminId: user.id,
      claimRequestId: id,
    })
    if (!fold.claimed) {
      if (fold.error?.includes("ghost_row_missing")) {
        return NextResponse.json({ error: NODE_MISSING_ERROR }, { status: 409 })
      }
      trackError(origin, "merge_partial_failure", { claim_request_id: id, message: fold.error })
      return NextResponse.json({ error: "Merge failed; nothing was changed" }, { status: 500 })
    }

    const { data: resolved, error: resolveErr } = await db
      .from("claim_requests")
      .update({
        status: "approved",
        status_reason: "admin_approved",
        resolved_at: nowIso,
        resolved_by: user.id,
        updated_at: nowIso,
      })
      .eq("id", id)
      .select("*")
      .single()
    const autoDenied = await denyCompetingClaims(db, {
      claimRequestId: id, accountId: claimantId, adminId: user.id, nowIso,
    })

    // Token earning (brief §5.1): an approved claim is the point where an
    // invite converts to a real member, worth +5 to the inviter. Self-claims
    // where the inviter is the claimant earn nothing.
    if (inviterId && inviterId !== claimantId) {
      await awardContributionTokens(db, inviterId, 5, "contribution_onboard")
    }

    trackServerEvent(origin, "claim-event", "claim_approved", {
      claim_request_id: id,
      path: "merge",
      noop: false,
      ghost_id: current.node_id,
      canonical_id: claimantId,
      claim_requests_auto_denied: autoDenied,
    }, { actorId: user.id })

    if (email) {
      const profileLink = `${origin}/people/${claimantId}`
      void sendClaimEmail({
        to: email,
        subject: `Your claim was approved`,
        html: claimApprovedHtml(personName, profileLink),
        text: claimApprovedText(personName, profileLink),
      })
    }

    if (resolveErr || !resolved) {
      console.error("[admin claim PATCH approve resolve]", resolveErr)
      return NextResponse.json(
        { error: "The profile was linked, but the request could not be marked approved. Refresh and use Close request." },
        { status: 500 },
      )
    }
    return NextResponse.json({ ...resolved, outcome: "linked" })
  }

  // ── DENY path: simple status flip (no merge) ─────────────────────────────
  const { data: updated, error: updateError } = await db
    .from("claim_requests")
    .update({
      status: "denied",
      status_reason: "editor_denied",
      resolved_at: nowIso,
      resolved_by: user.id,
      updated_at: nowIso,
    })
    .eq("id", id)
    .eq("status", current.status) // race guard against another editor
    .select("*")
    .single()

  if (updateError || !updated) {
    console.error("[admin claim PATCH deny]", updateError)
    return NextResponse.json(
      { error: "Status changed in another session; please refresh" },
      { status: 409 },
    )
  }

  trackServerEvent(origin, "claim-event", "claim_status_changed", {
    claim_request_id: id,
    from: current.status,
    to: "denied",
    reason: "editor_denied",
  }, { actorId: user.id })

  try {
    const { data: person } = await db
      .from("people")
      .select("display_name")
      .eq("id", current.node_id)
      .maybeSingle()
    const personName = person?.display_name ?? "your profile"
    // public_invite claims have no claimant_id; email the submitted address.
    // member claims look the email up off the account.
    let email: string | null | undefined
    if (current.claim_kind === "public_invite") {
      email = current.claimant_email ?? null
    } else if (current.claimant_id) {
      const { data: claimantUser } = await db.auth.admin.getUserById(current.claimant_id)
      email = claimantUser.user?.email
    }
    if (email) {
      void sendClaimEmail({
        to: email,
        subject: `About your claim on ${personName}`,
        html: claimDeniedHtml(personName, updated.editor_notes ?? null),
        text: claimDeniedText(personName, updated.editor_notes ?? null),
      })
    }
  } catch (err) {
    console.error("[admin claim PATCH deny email/lookup]", err)
  }

  return NextResponse.json(updated)
}

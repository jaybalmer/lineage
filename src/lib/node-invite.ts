import type { SupabaseClient } from "@supabase/supabase-js"
import {
  claimApprovedHtml,
  claimApprovedText,
  claimInviteHtml,
  claimInviteText,
  sendClaimEmail,
} from "@/lib/emails/claim-emails"
import { promoteGhostToAccount } from "@/lib/promote-ghost"
import { STORY_GUIDE_INVITE_SUBJECT, storyGuideInviteHtml, storyGuideInviteText } from "@/lib/emails/story-guide-emails"

export type NodeInviteResult =
  // accountId is set when the node was folded straight into an existing account.
  | { ok: true; personName: string; accountId: string | null }
  | { ok: false; reason: "node_not_found" }

// node-claim-by-admin-invite (PR #138). The post-approval steps shared by the
// visitor-submitted approval branch of PATCH /api/claim-requests/[id] and the
// editor-initiated POST /api/admin/invite-node. Stamps the node's invite_email
// so signup can bind on the verified email, flips a catalog node to unclaimed,
// and sends the account-creating invite magic link. Keeping both entry points on
// one helper means invite semantics stay single-sourced: admin-invite-complete
// then folds the node in at signup unchanged, regardless of which path sent it.
//
// approvedClaim is passed only by the approval branch. The claimant may already
// have an account under that email (they signed up, signed out, then used the
// signed-out claim form). Their account would never reach /auth/complete on its
// own, so the node would sit unclaimed beside it. With a confirmed email and a
// live profile there is nothing to wait for: fold now and send the plain
// "approved" email. The editor-initiated invite never folds early, because
// nobody on the other end has asked for the profile yet.
//
// Best-effort email: sendClaimEmail no-ops without RESEND_API_KEY and never
// throws, so a preview/dev run still stamps the node and returns ok.
export async function applyNodeInvite(
  db: SupabaseClient,
  args: {
    nodeId: string
    email: string
    origin: string
    approvedClaim?: { id: string; adminId: string }
    /** Story Guide gift ticked (first testers brief, Piece D): the link returns
     *  to /me/story-guide and the email uses the guide invite wording. */
    storyGuide?: boolean
  },
): Promise<NodeInviteResult> {
  const { nodeId, email, origin, approvedClaim, storyGuide } = args

  const { data: node } = await db
    .from("people")
    .select("id, display_name, node_status")
    .eq("id", nodeId)
    .maybeSingle()
  if (!node) return { ok: false, reason: "node_not_found" }
  const personName = (node as { display_name: string | null }).display_name ?? "your profile"

  // Stamp invite_email so completion binds on the verified email, and flip a
  // catalog node to unclaimed (completion + claim-complete both match unclaimed).
  const nodeUpdate: Record<string, unknown> = { invite_email: email }
  if ((node as { node_status: string | null }).node_status === "catalog") {
    nodeUpdate.node_status = "unclaimed"
  }
  await db.from("people").update(nodeUpdate).eq("id", nodeId)

  // Account-creating invite magic link. magiclink creates the user on first use,
  // so this is the invite-into-account step.
  try {
    const { data: linkData, error: linkErr } = await db.auth.admin.generateLink({
      type: "magiclink",
      email,
      options: {
        redirectTo: storyGuide && !approvedClaim
          ? `${origin}/auth/complete?returnTo=${encodeURIComponent("/me/story-guide")}`
          : `${origin}/auth/complete`,
      },
    })
    const account = linkData?.user
    if (approvedClaim && !linkErr && account?.email_confirmed_at) {
      const { data: profile } = await db
        .from("profiles")
        .select("id, is_archived")
        .eq("id", account.id)
        .maybeSingle()
      if (profile && !profile.is_archived) {
        const { claimed } = await promoteGhostToAccount(db, {
          ghostId: nodeId,
          userId: account.id,
          placeholderName: email.split("@")[0],
          note: "admin_approved_email_claim",
          adminId: approvedClaim.adminId,
          claimRequestId: approvedClaim.id,
        })
        if (claimed) {
          // By id, not slug: the page canonicalizes, and a name can collide.
          const profileLink = `${origin}/people/${account.id}`
          void sendClaimEmail({
            to: email,
            subject: `Your claim was approved`,
            html: claimApprovedHtml(personName, profileLink),
            text: claimApprovedText(personName, profileLink),
          })
          return { ok: true, personName, accountId: account.id }
        }
        // Fold failed and rolled back: fall through to the sign-in link, which
        // retries the fold in admin-invite-complete.
      }
    }

    const link = linkData?.properties?.action_link
    if (!linkErr && link) {
      void sendClaimEmail(
        storyGuide && !approvedClaim
          ? {
              to: email,
              subject: STORY_GUIDE_INVITE_SUBJECT,
              html: storyGuideInviteHtml({ personName, link }),
              text: storyGuideInviteText({ personName, link }),
            }
          : {
              to: email,
              subject: `Your claim on ${personName} was approved`,
              html: claimInviteHtml({ personName, link }),
              text: claimInviteText({ personName, link }),
            },
      )
    } else {
      console.error("[applyNodeInvite] generateLink failed:", linkErr?.message ?? linkErr)
    }
  } catch (err) {
    console.error("[applyNodeInvite email]", err)
  }

  return { ok: true, personName, accountId: null }
}

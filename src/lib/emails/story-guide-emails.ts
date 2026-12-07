// Story Guide access emails (first testers brief, Piece B, decision D4).
// Server only. Both go through sendClaimEmail, which no-ops without Resend
// and never throws. No em dashes in any copy.

import { ADMIN_NOTIFY_EMAIL, escapeHtml, sendClaimEmail, shell } from "@/lib/emails/claim-emails"

/** Admin alert: a member asked for the Story Guide. Internal, never suppressed. */
export async function sendStoryGuideRequestAdminAlert(args: {
  name: string
  email: string
  origin: string
}): Promise<void> {
  const link = `${args.origin}/admin`
  const subject = `Story Guide access requested by ${args.name}`
  await sendClaimEmail({
    to: ADMIN_NOTIFY_EMAIL,
    subject,
    html: shell(
      escapeHtml(subject),
      `<p style="margin:0 0 14px;"><strong style="color:#e5e5e5;">${escapeHtml(args.name)}</strong> asked for the Story Guide.</p>
       <p style="margin:0;">Email: <strong style="color:#e5e5e5;">${escapeHtml(args.email)}</strong></p>`,
      { label: "Switch it on in admin", href: link },
    ),
    text: `${args.name} asked for the Story Guide.\n\nEmail: ${args.email}\n\nSwitch it on in admin (look for the Requested badge):\n${link}\n`,
    listUnsubscribe: false,
  })
}

/** Member email: their requested Story Guide is now switched on. Honors suppression. */
export async function sendStoryGuideReadyEmail(args: { to: string; origin: string }): Promise<void> {
  const link = `${args.origin}/me/story-guide`
  await sendClaimEmail({
    to: args.to,
    subject: "Your Story Guide is ready",
    html: shell(
      "Your Story Guide is ready",
      `<p style="margin:0 0 14px;">Thanks for asking. The Story Guide is now switched on for your account.</p>
       <p style="margin:0;">It is an AI chatbot that asks about your snowboarding, one question at a time, and turns your answers into a private draft that is yours to publish.</p>`,
      { label: "Open the Story Guide", href: link },
    ),
    text: `Thanks for asking. The Story Guide is now switched on for your account.\n\nIt is an AI chatbot that asks about your snowboarding, one question at a time, and turns your answers into a private draft that is yours to publish.\n\nOpen the Story Guide:\n${link}\n\nthe Linestry team\n`,
  })
}

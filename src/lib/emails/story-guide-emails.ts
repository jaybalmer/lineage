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
  const link = `${args.origin}/admin/users`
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

/** Invite email for a person gifted the Story Guide (Piece D). Replaces the claim-approved wording. */
export function storyGuideInviteHtml(args: { personName: string; link: string }): string {
  return shell(
    "You are invited to try the Linestry Story Guide",
    `<p style="margin:0 0 14px;">You are invited to talk with the Story Guide, an AI chatbot that is curious about your snowboarding. It only knows what you tell it, so the stories are yours to share and it will dig in from there.</p>
     <p style="margin:0 0 14px;">Everything lands in a private draft, and it is yours to publish as you please. Your profile on Linestry, <strong style="color:#e5e5e5;">${escapeHtml(args.personName)}</strong>, comes with you when you sign in.</p>
     <p style="margin:0;font-size:12px;">If the button does not work, open this link: <a href="${args.link}" style="color:#60a5fa;word-break:break-all;">${escapeHtml(args.link)}</a></p>`,
    { label: "Open the Story Guide", href: args.link },
  )
}

export function storyGuideInviteText(args: { personName: string; link: string }): string {
  return `You are invited to talk with the Story Guide, an AI chatbot that is curious about your snowboarding. It only knows what you tell it, so the stories are yours to share and it will dig in from there.\n\nEverything lands in a private draft, and it is yours to publish as you please. Your profile on Linestry, ${args.personName}, comes with you when you sign in.\n\nOpen the Story Guide:\n${args.link}\n\nthe Linestry team\n`
}

export const STORY_GUIDE_INVITE_SUBJECT = "You are invited to try the Linestry Story Guide"

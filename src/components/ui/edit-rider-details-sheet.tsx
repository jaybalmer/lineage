"use client"

// Editor-only "Edit details" for an unclaimed rider node: first season, birth
// year and bio. Saves through PATCH /api/admin/people/[id]; the caller patches
// the catalog copy with the saved row so the card updates in place.

import { useState } from "react"

export type RiderDetails = { birth_year: number | null; riding_since: number | null; bio: string | null }

export function EditRiderDetailsSheet({
  personId,
  personName,
  initial,
  onClose,
  onSaved,
}: {
  personId: string
  personName: string
  initial: { birth_year?: number | null; riding_since?: number | null; bio?: string | null }
  onClose: () => void
  onSaved: (saved: RiderDetails) => void
}) {
  const [ridingSince, setRidingSince] = useState(initial.riding_since ? String(initial.riding_since) : "")
  const [birthYear, setBirthYear] = useState(initial.birth_year ? String(initial.birth_year) : "")
  const [bio, setBio] = useState(initial.bio ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/people/${encodeURIComponent(personId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          riding_since: ridingSince.trim() ? Number(ridingSince) : null,
          birth_year: birthYear.trim() ? Number(birthYear) : null,
          bio: bio.trim() || null,
        }),
      })
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; person?: RiderDetails }
      if (!res.ok || !d.ok || !d.person) {
        setError(d.error ?? "Couldn't save. Try again.")
        return
      }
      onSaved(d.person)
      onClose()
    } catch {
      setError("Couldn't save. Try again.")
    } finally {
      setSaving(false)
    }
  }

  const input =
    "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <form onSubmit={submit}>
          <h2 className="mb-1 text-base font-bold text-gray-900">Edit {personName}&apos;s details</h2>
          <p className="mb-4 text-sm leading-relaxed text-gray-600">
            Editor fix for an unclaimed rider. Once they claim the profile, they edit these themselves.
          </p>

          <div className="mb-3 grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-gray-700">First season</span>
              <input
                type="number"
                inputMode="numeric"
                min={1900}
                max={new Date().getFullYear()}
                placeholder="e.g. 1985"
                value={ridingSince}
                onChange={(e) => setRidingSince(e.target.value)}
                className={input}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-gray-700">Birth year</span>
              <input
                type="number"
                inputMode="numeric"
                min={1900}
                max={new Date().getFullYear()}
                placeholder="Optional"
                value={birthYear}
                onChange={(e) => setBirthYear(e.target.value)}
                className={input}
              />
            </label>
          </div>

          <label className="mb-4 block">
            <span className="mb-1 block text-xs font-semibold text-gray-700">Bio</span>
            <textarea
              rows={4}
              maxLength={2000}
              placeholder="Optional"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className={`${input} resize-none`}
            />
          </label>

          {error && <p className="mb-3 text-xs text-red-600">{error}</p>}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-lg border border-gray-300 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-lg bg-gray-900 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-gray-800 disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

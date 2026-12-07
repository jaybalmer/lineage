"use client"

// Photos, a YouTube link and a link URL for one draft story (brief Phase 2
// "Wrap-up media"). Photos upload straight to the story-images bucket the same
// way AddStoryModal does; the URLs are kept on the draft item and passed to
// POST /api/stories when the story is saved.

import { useState } from "react"
import { supabase } from "@/lib/supabase"
import type { DraftItem, ItemPatch } from "@/lib/story-guide/types"

const MAX_PHOTOS = 6

export function hasMedia(i: DraftItem) {
  return i.photos.length > 0 || !!i.youtube_url || !!i.link_url
}

export function StoryMedia({ item, meId, onPatch, disabled }: { item: DraftItem; meId: string; onPatch: (patch: ItemPatch) => void; disabled?: boolean }) {
  const [uploading, setUploading] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [yt, setYt] = useState(item.youtube_url ?? "")
  const [link, setLink] = useState(item.link_url ?? "")

  async function upload(files: FileList | null) {
    if (!files) return
    setError(null)
    const room = MAX_PHOTOS - item.photos.length
    const picked = Array.from(files).filter((f) => f.type.startsWith("image/")).slice(0, room)
    if (!picked.length) return
    setUploading((n) => n + picked.length)
    const urls: string[] = []
    for (const file of picked) {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "jpg"
      const path = `${meId}/story-guide-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
      const { data, error: e } = await supabase.storage.from("story-images").upload(path, file, { contentType: file.type })
      if (e || !data) setError("A photo did not upload. Try it again.")
      else urls.push(supabase.storage.from("story-images").getPublicUrl(data.path).data.publicUrl)
      setUploading((n) => n - 1)
    }
    if (urls.length) onPatch({ photos: [...item.photos, ...urls].slice(0, MAX_PHOTOS) })
  }

  const field = "w-full rounded-lg border border-border-default bg-surface-2 px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted focus:border-[#3B82F6]/60 focus:outline-none disabled:opacity-50"

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {item.photos.map((url) => (
          <div key={url} className="group relative h-14 w-14 overflow-hidden rounded-lg border border-border-default">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="" className="h-full w-full object-cover" />
            {!disabled && (
              <button
                type="button"
                onClick={() => onPatch({ photos: item.photos.filter((u) => u !== url) })}
                className="absolute right-0.5 top-0.5 hidden rounded bg-black/70 px-1 text-[10px] text-foreground group-hover:block"
                aria-label="Remove photo"
              >
                ✕
              </button>
            )}
          </div>
        ))}
        {item.photos.length < MAX_PHOTOS && !disabled && (
          <label className="flex h-14 cursor-pointer items-center justify-center rounded-lg border border-dashed border-border-default px-3 text-xs text-muted hover:border-muted hover:text-foreground">
            {uploading ? "Uploading…" : "+ Add a photo"}
            <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => void upload(e.target.files)} />
          </label>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          className={field}
          value={yt}
          disabled={disabled}
          onChange={(e) => setYt(e.target.value)}
          onBlur={() => (yt.trim() || null) !== item.youtube_url && onPatch({ youtube_url: yt.trim() || null })}
          placeholder="YouTube link"
          aria-label="YouTube link"
        />
        <input
          className={field}
          value={link}
          disabled={disabled}
          onChange={(e) => setLink(e.target.value)}
          onBlur={() => (link.trim() || null) !== item.link_url && onPatch({ link_url: link.trim() || null })}
          placeholder="Link (article, photo album, video)"
          aria-label="Link URL"
        />
      </div>
      {error && <p className="text-xs text-sg-bad">{error}</p>}
    </div>
  )
}

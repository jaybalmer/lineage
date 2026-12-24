// Uploads a preview's index.html and data.json to the private bucket read by
// /preview/<folder> (src/magazine-preview/README.md).
// Usage: node scripts/upload-magazine-preview.mjs <local dir> <folder>
import fs from "node:fs"
import path from "node:path"
import { createClient } from "@supabase/supabase-js"

const [dir, folder] = process.argv.slice(2)
if (!dir || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(folder ?? "")) {
  console.error("Usage: node scripts/upload-magazine-preview.mjs <local dir> <folder>")
  process.exit(1)
}
process.loadEnvFile(".env.local")
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const bucket = "magazine-previews"

const { data: info, error: infoError } = await db.storage.getBucket(bucket)
if (infoError) throw infoError
if (info.public) throw new Error(`${bucket} is public, refusing to upload`)

for (const [name, contentType] of [["index.html", "text/html"], ["data.json", "application/json"]]) {
  const { error } = await db.storage
    .from(bucket)
    .upload(`${folder}/${name}`, fs.readFileSync(path.join(dir, name)), { contentType, upsert: true })
  if (error) throw error
  console.log("uploaded", `${folder}/${name}`)
}

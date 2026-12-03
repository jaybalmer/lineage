// Tool definitions for the Story Guide (brief T4). Sent with the session config
// when the client secret is minted; executed in the browser over the data
// channel (see story-guide-session.tsx).

const KIND = { type: "string", enum: ["place", "person", "org", "event", "board", "story", "now"] }
const MATCH = { type: "string", enum: ["person", "place", "org", "event", "board"] }
const YEAR = { type: "integer", minimum: 1960, maximum: 2100 }

const ITEM_FIELDS = {
  kind: KIND,
  name: { type: "string", description: "As spoken, cleaned up. For a story, a short title." },
  matched_type: { ...MATCH, description: "Catalog type, only when using a find_entity candidate." },
  matched_id: { type: "string", description: "Catalog id from find_entity, only when the match is clear or confirmed." },
  match_confirmed: { type: "boolean", description: "True when the person confirmed the match, or only one candidate clearly fit." },
  predicate: {
    type: "string",
    enum: ["rode_at", "worked_at", "sponsored_by", "part_of_team", "fan_of", "rode_with", "shot_by", "competed_at", "spectated_at", "organized_at", "owned_board", "coached_by", "organized"],
  },
  start_year: YEAR,
  end_year: YEAR,
  approximate: { type: "boolean", description: "True for a best guess. Default true." },
  body: { type: "string", description: "Story items only: the story in their words." },
  links: { type: "array", items: { type: "string" }, description: "Handles (like i2) of other items this one involves." },
}

export const GUIDE_TOOLS = [
  {
    type: "function",
    name: "find_entity",
    description: "Search the Linestry catalog for a person, place, brand or shop (org), event or board. Returns up to 5 candidates with id, name and a detail to tell them apart.",
    parameters: {
      type: "object",
      properties: { type: MATCH, name: { type: "string" } },
      required: ["type", "name"],
    },
  },
  {
    type: "function",
    name: "add_item",
    description: "Record one draft item. Returns its handle (like i3).",
    parameters: { type: "object", properties: ITEM_FIELDS, required: ["kind", "name"] },
  },
  {
    type: "function",
    name: "update_item",
    description: "Change an item: a year, a new name or match, the story text. Pass only fields that change. Set a year to null to clear it.",
    parameters: {
      type: "object",
      properties: { id: { type: "string", description: "Item handle, like i3." }, ...ITEM_FIELDS },
      required: ["id"],
    },
  },
  {
    type: "function",
    name: "remove_item",
    description: "Remove an item, for 'scratch that'.",
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    type: "function",
    name: "list_gaps",
    description: "List items with no year and items whose match is unconfirmed.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function",
    name: "end_session",
    description: "Call after the spoken recap, to close the session.",
    parameters: { type: "object", properties: {} },
  },
]

// Tool definitions for the Story Guide (brief T4). Sent with the session config
// when the client secret is minted; executed in the browser over the data
// channel (see story-guide-session.tsx).

const KIND = { type: "string", enum: ["place", "person", "org", "event", "board", "story", "now"] }
const MATCH = { type: "string", enum: ["person", "place", "org", "event", "board"] }
const YEAR = { type: "integer", minimum: 1960, maximum: 2100 }

const ITEM_FIELDS = {
  kind: KIND,
  name: { type: "string", description: "As spoken, cleaned up. A year may stay in the name when that is how it is known (1986 World Snowboarding Championships), but always set start_year too. For a story, a short title." },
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
    description: "Search the archive catalog for a person, place, brand or shop (org), event or board. Returns up to 5 catalog candidates (id, name, a detail to tell them apart) and in_draft: items already in this person's draft that match, by handle.",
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
    description: "List the gaps in the draft: ask_next (questions that fill gaps, most useful first), quiet stretches of years, kinds with nothing recorded, items with no year, and unconfirmed matches. Use it to choose your next question.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function",
    name: "list_items",
    description: "List every item in the draft with its handle, kind, name and years. Use when you need to find the right item to fix.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function",
    name: "show_boards",
    description: "Open the board tray on screen: catalog boards matching a brand and model, nearest model year first. Use when they name a board, so they can pick the exact one. Returns numbered options (option, label with season). Then ask which one it was; they may say 'the second one' or tap it.",
    parameters: {
      type: "object",
      properties: {
        item: { type: "string", description: "Handle of the board item this is for, like i4. Add the board item first." },
        brand: { type: "string" },
        model: { type: "string" },
        around_year: { ...YEAR, description: "A year to sort near, if known." },
      },
      required: ["item", "brand", "model"],
    },
  },
  {
    type: "function",
    name: "pick_board",
    description: "Choose an option from the open board tray ('the second one' is option 2), or option 0 if none of them is right. Links the board item to that catalog board and closes the tray. The board's model year is NOT applied to anything; you may offer it as an anchor for nearby undated items and ask.",
    parameters: { type: "object", properties: { option: { type: "integer", minimum: 0, maximum: 12 } }, required: ["option"] },
  },
  {
    type: "function",
    name: "extend_session",
    description: "Call when the person says yes to keeping going past 15 minutes. Extends the session to 30 minutes.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function",
    name: "end_session",
    description: "Call after the spoken recap, to close the session.",
    parameters: { type: "object", properties: {} },
  },
]

// Test mode (any subject): no catalog, no board tray, no snowboard predicates.
const OPEN_YEAR = { type: "integer", minimum: 1900, maximum: 2100 }
const OPEN_FIELDS = {
  kind: { type: "string", enum: ["place", "person", "org", "event", "story", "now"] },
  name: { type: "string", description: "As spoken, cleaned up. For a story, a short title." },
  start_year: OPEN_YEAR,
  end_year: OPEN_YEAR,
  approximate: { type: "boolean", description: "True for a best guess. Default true." },
  body: { type: "string", description: "Story items only: the story in their words." },
  links: { type: "array", items: { type: "string" }, description: "Handles (like i2) of other items this one involves." },
}
const KEEP = new Set(["remove_item", "list_items", "extend_session", "end_session"])
export const OPEN_TOOLS = [
  {
    type: "function",
    name: "add_item",
    description: "Record one item from the conversation. Returns its handle (like i3).",
    parameters: { type: "object", properties: OPEN_FIELDS, required: ["kind", "name"] },
  },
  {
    type: "function",
    name: "update_item",
    description: "Change an item: a year, a new name, the story text. Pass only fields that change. Set a year to null to clear it.",
    parameters: { type: "object", properties: { id: { type: "string", description: "Item handle, like i3." }, ...OPEN_FIELDS }, required: ["id"] },
  },
  {
    type: "function",
    name: "list_gaps",
    description: "List what is still missing: items with no year, and whether there is a full story yet. Use it to choose your next question and for the quick-fire round.",
    parameters: { type: "object", properties: {} },
  },
  {
    type: "function",
    name: "rename_section",
    description: "Rename a section of the path on screen so it fits the subject, e.g. events to \"Games\", org to \"Companies\". Items keep their kind; only the section name changes.",
    parameters: {
      type: "object",
      properties: {
        section: { type: "string", enum: ["person", "place", "org", "event", "story"], description: "The item kind whose section to rename." },
        label: { type: "string", description: "The new section name, short and plural, like Games or Companies." },
      },
      required: ["section", "label"],
    },
  },
  ...GUIDE_TOOLS.filter((t) => KEEP.has(t.name)),
]

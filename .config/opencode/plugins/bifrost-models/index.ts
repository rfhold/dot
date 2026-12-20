import { Plugin } from "@opencode/plugin"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

type Wire = "anthropic" | "openai"

export const providers: Record<string, { canonical: string; wire: Wire; upstream: (id: string) => string }> = {
  "bifrost-anthropic": { canonical: "anthropic", wire: "anthropic", upstream: (id) => `bifrost-anthropic/${id}` },
  "bifrost-openai": { canonical: "openai", wire: "openai", upstream: (id) => `bifrost/bedrock/openai.${id}` },
}

const wirePrefixes: Record<Wire, string> = { anthropic: "anthropic/", openai: "bedrock/openai." }

/** Canonical catalog IDs Bifrost serves on a wire, from its OpenAI-style model list. */
export function served(wire: Wire, payload: unknown): string[] {
  const models = (payload as { data?: { id?: unknown }[] } | null)?.data
  if (!Array.isArray(models)) return []
  const prefix = wirePrefixes[wire]
  return models.flatMap((model) =>
    typeof model?.id === "string" && model.id.startsWith(prefix) ? [model.id.slice(prefix.length)] : [],
  )
}

export type Inventory = Partial<Record<Wire, string[]>>
export type Fetch = () => Promise<unknown>

export const modelsURL = "https://agent-gateway.holdenitdown.net/bifrost/v1/models"

const fetchModels: Fetch = async () => {
  const response = await fetch(modelsURL, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`bifrost models: ${response.status}`)
  return response.json()
}

export const cachePath = join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "opencode/bifrost-models.json")

/** Lists Bifrost's models through the gateway, falling back per wire to the last successful listing. */
export async function discover(list: Fetch = fetchModels, path = cachePath): Promise<Inventory> {
  const cached: Inventory = await readFile(path, "utf8").then(JSON.parse).catch(() => ({}))
  const payload = await list().catch(() => null)
  const wires: Wire[] = ["anthropic", "openai"]
  const fresh = wires.map((wire) => {
    const ids = served(wire, payload)
    return ids.length > 0 ? ids : undefined
  })
  const inventory: Inventory = {}
  wires.forEach((wire, index) => {
    const ids = fresh[index] ?? cached[wire]
    if (ids) inventory[wire] = ids
  })
  if (fresh.some(Boolean))
    await mkdir(dirname(path), { recursive: true })
      .then(() => writeFile(path, JSON.stringify(inventory)))
      .catch(() => {})
  return inventory
}

type SourceModel = { id: unknown; modelID: unknown; settings?: Record<string, unknown> }
type Editor = {
  get(providerID: string): { models: ReadonlyMap<string, SourceModel> } | undefined
  models: { update(providerID: string, modelID: string, update: (model: Record<string, unknown>) => void): void }
}

/** Copies each served, non-alias canonical model into its Bifrost provider with a Bifrost upstream ID. */
export function apply(editor: Editor, inventory: Inventory) {
  for (const [providerID, { canonical, wire, upstream }] of Object.entries(providers)) {
    const ids = new Set(inventory[wire] ?? [])
    const source = editor.get(canonical)
    if (!source) continue
    for (const [id, base] of source.models) {
      if (String(base.modelID) !== id || !ids.has(id)) continue
      editor.models.update(providerID, id, (model) => {
        Object.assign(model, structuredClone(base))
        model.modelID = upstream(id)
        const settings = model.settings as Record<string, unknown> | undefined
        if (settings) delete settings.baseURL
      })
    }
  }
}

export default Plugin.define({
  id: "rfhold.bifrost-models",
  async setup(ctx) {
    const inventory = await discover()
    await ctx.provider.transform((editor) => apply(editor as unknown as Editor, inventory))
  },
})

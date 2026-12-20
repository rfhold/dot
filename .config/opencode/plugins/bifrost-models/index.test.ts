import { expect, mock, test } from "bun:test"
import { mkdtemp, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

mock.module("@opencode/plugin", () => ({ Plugin: { define: (plugin: unknown) => plugin } }))

const { apply, discover, served } = await import("./index")

const listing = {
  data: [
    { id: "anthropic/claude-opus-5-5" },
    { id: "anthropic/claude-fable-5-2" },
    { id: "bedrock/anthropic.claude-opus-5-5" },
    { id: "bedrock/openai.gpt-6.2-sol" },
    { id: "bedrock/us.openai.gpt-6.3-astra" },
    { id: "fireworks/kimi-k3" },
  ],
}

test("served keeps Anthropic Claude IDs and Bedrock OpenAI IDs without their Bifrost prefix", () => {
  expect(served("anthropic", listing)).toEqual(["claude-opus-5-5", "claude-fable-5-2"])
  expect(served("openai", listing)).toEqual(["gpt-6.2-sol"])
  expect(served("openai", null)).toEqual([])
})

test("discover falls back per wire to the cached listing", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "bifrost-models-")), "cache.json")
  expect(await discover(async () => listing, path)).toEqual({
    anthropic: ["claude-opus-5-5", "claude-fable-5-2"],
    openai: ["gpt-6.2-sol"],
  })
  expect(await discover(async () => ({ data: [{ id: "bedrock/openai.gpt-6.3-astra" }] }), path)).toEqual({
    anthropic: ["claude-opus-5-5", "claude-fable-5-2"],
    openai: ["gpt-6.3-astra"],
  })
  expect(JSON.parse(await readFile(path, "utf8")).openai).toEqual(["gpt-6.3-astra"])
  expect(await discover(async () => { throw new Error("offline") }, path)).toEqual({
    anthropic: ["claude-opus-5-5", "claude-fable-5-2"],
    openai: ["gpt-6.3-astra"],
  })
})

test("apply copies served canonical models with Bifrost upstream IDs", () => {
  const catalog: Record<string, Map<string, Record<string, unknown>>> = {
    anthropic: new Map([
      ["claude-opus-5-5", { id: "claude-opus-5-5", modelID: "claude-opus-5-5", variants: [{ id: "high" }] }],
      ["claude-opus-5-5-fast", { id: "claude-opus-5-5-fast", modelID: "claude-opus-5-5" }],
      ["claude-sonnet-5-5", { id: "claude-sonnet-5-5", modelID: "claude-sonnet-5-5" }],
    ]),
    openai: new Map([
      ["gpt-6.2-sol", { id: "gpt-6.2-sol", modelID: "gpt-6.2-sol", settings: { baseURL: "https://api.openai.com/v1" } }],
    ]),
  }
  const added: Record<string, Record<string, Record<string, unknown>>> = {}
  apply(
    {
      get: (id) => (catalog[id] ? { models: catalog[id] as never } : undefined),
      models: {
        update: (providerID, id, update) => {
          const model: Record<string, unknown> = {}
          update(model)
          ;(added[providerID] ??= {})[id] = model
        },
      },
    },
    { anthropic: ["claude-opus-5-5", "claude-fable-5-2"], openai: ["gpt-6.2-sol"] },
  )
  expect(Object.keys(added["bifrost-anthropic"])).toEqual(["claude-opus-5-5"])
  expect(added["bifrost-anthropic"]["claude-opus-5-5"]).toEqual({
    id: "claude-opus-5-5",
    modelID: "bifrost-anthropic/claude-opus-5-5",
    variants: [{ id: "high" }],
  })
  expect(added["bifrost-openai"]["gpt-6.2-sol"]).toEqual({
    id: "gpt-6.2-sol",
    modelID: "bifrost/bedrock/openai.gpt-6.2-sol",
    settings: {},
  })
  expect(catalog.openai.get("gpt-6.2-sol")!.settings).toEqual({ baseURL: "https://api.openai.com/v1" })
})

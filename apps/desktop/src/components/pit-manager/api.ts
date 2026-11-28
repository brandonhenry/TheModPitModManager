import { ProviderError } from "@deadlock-mods/common/client-errors";
import { invoke } from "@tauri-apps/api/core";
import { fetch } from "@tauri-apps/plugin-http";
import { z } from "zod";

export const SITE = "https://themodpit.com";
const API = SITE + "/api/v1/manager";
const identifier = z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,127}$/);
const httpsUrl = z.url({ protocol: /^https$/ });

const gameSchema = z.object({
  id: identifier,
  name: z.string(),
  steamAppId: z.number().nullable(),
  installMode: z.enum(["managed", "manual"]),
});
const artifactSchema = z.object({
  id: identifier,
  label: z.string(),
  size: z.number().nonnegative(),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
  installKind: z.enum([
    "deadlock-source",
    "dota-workshop",
    "tekken-companion",
    "tekken-assets",
  ]),
});
const releaseSchema = z.object({
  id: identifier,
  version: z.string(),
  notes: z.string(),
  artifacts: z.array(artifactSchema),
});
const listingSchema = z.object({
  id: identifier,
  gameId: identifier,
  source: z.enum(["pit", "gamebanana"]),
  title: z.string(),
  author: z.string(),
  description: z.string(),
  compatibility: z.string(),
  homepageUrl: httpsUrl,
  images: z.array(z.object({ url: httpsUrl, alt: z.string() })),
  releases: z.array(releaseSchema),
  updatedAt: z.string().nullish(),
  stats: z.object({ downloads: z.number().optional() }),
});

export type Game = z.infer<typeof gameSchema>;
export type Listing = z.infer<typeof listingSchema>;
export type Release = z.infer<typeof releaseSchema>;
export type Artifact = z.infer<typeof artifactSchema>;

export type InstallLink = {
  game: string;
  listing: string;
  release: string;
  artifact: string;
};
export type LibraryMod = {
  id: string;
  title: string;
  version: string;
  kind: "files" | "companion" | "manual";
  listing: string | null;
  artifact: string | null;
  release: string | null;
  sha256: string | null;
  targets: string[];
  originalName: string | null;
};
export type Library = {
  root: string | null;
  mods: LibraryMod[];
  active: number;
  deployed: boolean;
  profiles: { name: string; enabled: string[] }[];
};
export type Operation =
  | { type: "root"; path?: string }
  | { type: "import"; path: string }
  | { type: "profile"; name: string }
  | { type: "select"; index: number }
  | { type: "enable"; id: string; enabled: boolean; replace?: string[] }
  | { type: "remove" | "reinstall" | "runCompanion" | "reveal"; id: string }
  | { type: "launch"; modded: boolean };

export const defaultGames: Game[] = [
  {
    id: "deadlock",
    name: "Deadlock",
    steamAppId: 1422450,
    installMode: "managed",
  },
  { id: "dota-2", name: "Dota 2", steamAppId: 570, installMode: "managed" },
  {
    id: "tekken-8",
    name: "Tekken 8",
    steamAppId: 1778820,
    installMode: "managed",
  },
];

async function get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(API + path, {
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok)
    throw new ProviderError(`The Mod Pit returned ${response.status}.`);
  return schema.parse(await response.json());
}

export const getGames = () =>
  get(
    "/games",
    z.object({ version: z.literal(1), games: z.array(gameSchema) }),
  );
export const getCatalog = (game: string) =>
  get(
    "/catalog/" + identifier.parse(game),
    z.object({ version: z.literal(1), items: z.array(listingSchema) }),
  );
export const getListing = (game: string, item: string) =>
  get(
    "/listing/" + identifier.parse(game) + "/" + identifier.parse(item),
    z.object({ version: z.literal(1), item: listingSchema }),
  );
export const getLibrary = (game: string) =>
  invoke<Library>("pit_library", { game });
export const operate = (game: string, operation: Operation) =>
  invoke<Library>("pit_operation", { game, operation });
export const install = (link: InstallLink, replaceId?: string) =>
  invoke<Library>("pit_install", { link, replaceId });
export const installDeadlock = (link: InstallLink) =>
  invoke<void>("pit_deadlock_install", { link });

export const installCatalogArtifact = (
  link: InstallLink,
  replaceId?: string,
): Promise<Library | void> =>
  link.game === "deadlock" ? installDeadlock(link) : install(link, replaceId);

export function fromGameBanana(listing: Listing) {
  const path = new URL(listing.homepageUrl).pathname;
  const match = /^\/mods\/(\d+)\/?$/.exec(path);
  return match ? "/mods/gamebanana:mod:" + match[1] : "/mods";
}

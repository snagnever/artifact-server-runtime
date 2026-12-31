import {CLIENT_INFO_META_KEY} from "@modelcontextprotocol/server";
import {z} from "zod";

import {bridgedAppHeader} from "../core/ai-connections.js";

const clientInfoSchema = z.object({name: z.string()});

/** Reads the name that an app of the modern protocol gives itself in the metadata of a request. */
export const metadataAppNameSchema = z.object({[CLIENT_INFO_META_KEY]: clientInfoSchema})
  .transform((metadata) => metadata[CLIENT_INFO_META_KEY].name);

/**
 * Reads the name that an app gives itself in the body of a request. An app of the
 * 2025 protocol gives it only in `initialize`. An app of the modern protocol gives
 * it in the metadata of each request.
 */
export const requestAppNameSchema = z.union([
  z.object({
    method: z.literal("initialize"),
    params: z.object({clientInfo: clientInfoSchema}),
  }).transform(({params}) => params.clientInfo.name),
  z.object({params: z.object({_meta: metadataAppNameSchema})})
    .transform(({params: {_meta: name}}) => name),
]);

/** Read the name of the app behind the local bridge. Null for a request without the bridge. */
export function bridgedAppName(headers: Headers): string | null {
  const name = headers.get(bridgedAppHeader);
  if (name === null) return null;
  try {
    return decodeURIComponent(name);
  } catch {
    return null;
  }
}

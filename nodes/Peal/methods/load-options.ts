import type { ILoadOptionsFunctions, INodePropertyOptions } from "n8n-workflow";

import { asText, recordMapToList } from "../transport/parse.js";
import { discoverWorkspaceId, pealView } from "../transport/peal-api.js";

const PLATFORM_LABELS = new Map<string, string>([
  ["bluesky", "Bluesky"],
  ["facebook", "Facebook"],
  ["instagram", "Instagram"],
  ["linkedin", "LinkedIn"],
  ["threads", "Threads"],
  ["tiktok", "TikTok"],
  ["x", "X"],
  ["youtube", "YouTube"],
]);

export const getSocialAccounts = async function getSocialAccounts(
  this: ILoadOptionsFunctions
): Promise<INodePropertyOptions[]> {
  const workspaceId = await discoverWorkspaceId(this);
  const view = await pealView(this, "WorkspaceConnections", workspaceId);
  const connections = recordMapToList(view?.connections, "socialAccountId");

  return connections
    .map((connection) => {
      const id = asText(connection.socialAccountId) ?? "";
      const platform = asText(connection.platform) ?? "";
      const platformName = PLATFORM_LABELS.get(platform) ?? platform;

      const displayName =
        asText(connection.displayName) ?? asText(connection.handle) ?? id;

      const handle = asText(connection.handle);
      const status = asText(connection.status) ?? "connected";

      return {
        description: handle === undefined ? status : `${handle} · ${status}`,
        name:
          platformName.length > 0
            ? `${displayName} (${platformName})`
            : displayName,
        value: id,
      };
    })
    .toSorted((left, right) => left.name.localeCompare(right.name));
};

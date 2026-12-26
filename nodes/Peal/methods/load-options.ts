import type { ILoadOptionsFunctions, INodePropertyOptions } from "n8n-workflow";

import { asText, recordMapToList } from "../transport/parse.js";
import {
  discoverWorkspaceId,
  pealPaginateRest,
  pealView,
} from "../transport/peal-api.js";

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

export const getProfiles = async function getProfiles(
  this: ILoadOptionsFunctions
): Promise<INodePropertyOptions[]> {
  const page = await pealPaginateRest(this, {
    limit: 100,
    path: "/v1/profiles",
    returnAll: true,
  });

  return page.items
    .map((profile) => {
      const id = asText(profile.profileId) ?? asText(profile.id) ?? "";
      const displayName = asText(profile.displayName) ?? id;
      const externalId = asText(profile.externalId);

      return {
        description:
          externalId === undefined ? id : `External ID: ${externalId}`,
        name: displayName,
        value: id,
      };
    })
    .toSorted((left, right) => left.name.localeCompare(right.name));
};

export const getAdAccounts = async function getAdAccounts(
  this: ILoadOptionsFunctions
): Promise<INodePropertyOptions[]> {
  const workspaceId = await discoverWorkspaceId(this);
  const view = await pealView(this, "WorkspaceAds", workspaceId);
  const accounts = recordMapToList(view?.accounts, "adAccountId");

  return accounts
    .map((account) => {
      const id = asText(account.adAccountId) ?? "";
      const displayName = asText(account.displayName) ?? id;
      const network = asText(account.network) ?? "ads";

      return {
        description: `${network} · ${id}`,
        name: `${displayName} (${network})`,
        value: id,
      };
    })
    .toSorted((left, right) => left.name.localeCompare(right.name));
};

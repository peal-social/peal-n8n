import type {
  ILoadOptionsFunctions,
  INodeListSearchItems,
  INodeListSearchResult,
} from "n8n-workflow";

import { asText, recordMapToList } from "../transport/parse.js";
import {
  discoverWorkspaceId,
  pealPaginateRest,
  pealView,
} from "../transport/peal-api.js";

const filterAndSort = (
  items: INodeListSearchItems[],
  filter?: string
): INodeListSearchResult => {
  const needle = asText(filter)?.toLowerCase();

  const filtered =
    needle === undefined
      ? items
      : items.filter(
          (item) =>
            item.name.toLowerCase().includes(needle) ||
            String(item.value).toLowerCase().includes(needle)
        );

  return {
    results: filtered.toSorted((left, right) =>
      left.name.localeCompare(right.name)
    ),
  };
};

export const searchPosts = async function searchPosts(
  this: ILoadOptionsFunctions,
  filter?: string
): Promise<INodeListSearchResult> {
  const workspaceId = await discoverWorkspaceId(this);
  const view = await pealView(this, "WorkspacePosts", workspaceId);
  const posts = recordMapToList(view?.posts, "postId");

  const items: INodeListSearchItems[] = posts.map((post) => {
    const id = asText(post.postId) ?? "";
    const title = asText(post.title);
    const preview = asText(post.previewText);
    const status = asText(post.status) ?? "draft";
    const label = title ?? preview?.slice(0, 60) ?? id;

    return {
      name: `${label} (${status})`,
      value: id,
    };
  });

  return filterAndSort(items, filter);
};

export const searchConnections = async function searchConnections(
  this: ILoadOptionsFunctions,
  filter?: string
): Promise<INodeListSearchResult> {
  const workspaceId = await discoverWorkspaceId(this);
  const view = await pealView(this, "WorkspaceConnections", workspaceId);
  const connections = recordMapToList(view?.connections, "socialAccountId");

  const items: INodeListSearchItems[] = connections.map((connection) => {
    const id = asText(connection.socialAccountId) ?? "";
    const displayName = asText(connection.displayName);
    const handle = asText(connection.handle);
    const platform = asText(connection.platform) ?? "social";
    const label = displayName ?? handle ?? id;

    return {
      name: `${label} (${platform})`,
      value: id,
    };
  });

  return filterAndSort(items, filter);
};

export const searchProfiles = async function searchProfiles(
  this: ILoadOptionsFunctions,
  filter?: string
): Promise<INodeListSearchResult> {
  const page = await pealPaginateRest(this, {
    limit: 100,
    path: "/v1/profiles",
    returnAll: true,
  });

  const items: INodeListSearchItems[] = page.items.map((profile) => {
    const id = asText(profile.profileId) ?? asText(profile.id) ?? "";
    const displayName = asText(profile.displayName) ?? id;
    const externalId = asText(profile.externalId);

    return {
      name:
        externalId === undefined
          ? displayName
          : `${displayName} (${externalId})`,
      value: id,
    };
  });

  return filterAndSort(items, filter);
};

export const searchAdAccounts = async function searchAdAccounts(
  this: ILoadOptionsFunctions,
  filter?: string
): Promise<INodeListSearchResult> {
  const workspaceId = await discoverWorkspaceId(this);
  const view = await pealView(this, "WorkspaceAds", workspaceId);
  const accounts = recordMapToList(view?.accounts, "adAccountId");

  const items: INodeListSearchItems[] = accounts.map((account) => {
    const id = asText(account.adAccountId) ?? "";
    const displayName = asText(account.displayName) ?? id;
    const network = asText(account.network) ?? "ads";

    return {
      name: `${displayName} (${network})`,
      value: id,
    };
  });

  return filterAndSort(items, filter);
};

export const searchChangeSheets = async function searchChangeSheets(
  this: ILoadOptionsFunctions,
  filter?: string
): Promise<INodeListSearchResult> {
  const workspaceId = await discoverWorkspaceId(this);
  const view = await pealView(this, "WorkspaceAds", workspaceId);
  const proposals = recordMapToList(view?.proposals, "proposalId");

  const items: INodeListSearchItems[] = proposals.map((proposal) => {
    const id =
      asText(proposal.changeSheetId) ?? asText(proposal.proposalId) ?? "";

    const kind = asText(proposal.kind) ?? "change";
    const status = asText(proposal.status) ?? "pending";

    return {
      name: `${id} — ${kind} (${status})`,
      value: id,
    };
  });

  return filterAndSort(items, filter);
};

export const searchWebhookEndpoints = async function searchWebhookEndpoints(
  this: ILoadOptionsFunctions,
  filter?: string
): Promise<INodeListSearchResult> {
  const workspaceId = await discoverWorkspaceId(this);
  const view = await pealView(this, "WorkspaceWebhooks", workspaceId);
  const endpoints = recordMapToList(view?.endpoints, "endpointId");

  const items: INodeListSearchItems[] = endpoints.map((endpoint) => {
    const id = asText(endpoint.endpointId) ?? "";
    const url = asText(endpoint.url) ?? id;

    return {
      name: `${url} (${id})`,
      value: id,
    };
  });

  return filterAndSort(items, filter);
};

export const searchReviewBatches = async function searchReviewBatches(
  this: ILoadOptionsFunctions,
  filter?: string
): Promise<INodeListSearchResult> {
  const workspaceId = await discoverWorkspaceId(this);
  const view = await pealView(this, "WorkspaceReviews", workspaceId);
  const batches = recordMapToList(view?.batches, "reviewBatchId");

  const items: INodeListSearchItems[] = batches.map((batch) => {
    const id = asText(batch.reviewBatchId) ?? "";
    const title = asText(batch.title) ?? id;

    return {
      name: `${title} (${id})`,
      value: id,
    };
  });

  return filterAndSort(items, filter);
};

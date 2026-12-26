import type { INode, JsonObject } from "n8n-workflow";
import { NodeApiError, NodeOperationError } from "n8n-workflow";

import { asJsonObject, asNumber, asText, isRecord } from "./parse.js";

export interface ParsedPealError {
  description: string;
  httpCode?: string;
  message: string;
}

const FORBIDDEN_COPY_REPLACEMENTS: readonly [RegExp, string][] = [
  [/\berrors?\b/giu, "rejection"],
  [/\bproblems?\b/giu, "issue"],
  [/\bfailures?\b/giu, "rejection"],
  [/\bmistakes?\b/giu, "mismatch"],
];

export const sanitizeCopy = (text: string): string => {
  let result = text.trim();

  for (const [pattern, replacement] of FORBIDDEN_COPY_REPLACEMENTS) {
    result = result.replace(pattern, replacement);
  }

  return result;
};

const FORMATTED_PEAL_ERRORS = new WeakSet<NodeApiError>();

const asBodyRecord = (value: unknown): Record<string, unknown> | undefined => {
  if (isRecord(value)) {
    return value;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();

    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);

        if (isRecord(parsed)) {
          return parsed;
        }
      } catch {
        return undefined;
      }
    }
  }

  return undefined;
};

const extractResponseBody = (
  caught: unknown
): Record<string, unknown> | undefined => {
  if (!isRecord(caught)) {
    return undefined;
  }

  if (isRecord(caught.response)) {
    const body =
      asBodyRecord(caught.response.body) ?? asBodyRecord(caught.response.data);

    if (body !== undefined) {
      return body;
    }
  }

  if (isRecord(caught.cause) && isRecord(caught.cause.response)) {
    const nested = caught.cause.response;
    const body = asBodyRecord(nested.data) ?? asBodyRecord(nested.body);

    if (body !== undefined) {
      return body;
    }
  }

  if (isRecord(caught.error) || typeof caught.error === "string") {
    return caught;
  }

  if (typeof caught._tag === "string") {
    return caught;
  }

  return undefined;
};

export const extractHttpStatus = (caught: unknown): number | undefined => {
  if (!isRecord(caught)) {
    return undefined;
  }

  const direct =
    asNumber(caught.httpCode) ??
    asNumber(caught.statusCode) ??
    asNumber(caught.status);

  if (direct !== undefined) {
    return direct;
  }

  if (isRecord(caught.response)) {
    return (
      asNumber(caught.response.status) ?? asNumber(caught.response.statusCode)
    );
  }

  if (isRecord(caught.cause)) {
    return extractHttpStatus(caught.cause);
  }

  return undefined;
};

const DOMAIN_TAG_GUIDANCE = new Map<
  string,
  { description: string; message: string }
>([
  [
    "AdBudgetChangeLimitExceeded",
    {
      description:
        "Reduce the proposed budget change so it stays within the workspace spend guardrails",
      message: "Proposed ad budget change exceeds workspace limits",
    },
  ],
  [
    "AdCampaignCreationLimitReached",
    {
      description:
        "Wait for existing proposals to complete or adjust workspace campaign creation limits in Peal Settings",
      message: "Workspace ad campaign creation limit reached",
    },
  ],
  [
    "EmptyPostParts",
    {
      description: "Add text or at least one media item to the post",
      message: "Post must include at least one non-empty part",
    },
  ],
  [
    "EmptyPostTargets",
    {
      description: "Select at least one connected social account",
      message: "Post must target at least one social account",
    },
  ],
  [
    "MediaFileMissing",
    {
      description:
        "Confirm the media asset finished uploading and exists in this workspace",
      message: "Referenced media asset was not found",
    },
  ],
  [
    "PostAlreadyExists",
    {
      description:
        "Use a different Post ID or update the existing post instead of creating it again",
      message: "A post with this ID already exists",
    },
  ],
  [
    "PostCannotSchedule",
    {
      description:
        "Verify that the post is in a schedulable state and all targets pass validation",
      message: "Post cannot be scheduled in its current state",
    },
  ],
  [
    "PostContentChanged",
    {
      description:
        "Fetch the latest post revision before retrying with an updated revision number",
      message: "Post changed since the provided revision",
    },
  ],
  [
    "PostNotEditable",
    {
      description:
        "Published or locked posts cannot be edited; cancel or create a new post instead",
      message: "Post cannot be edited in its current state",
    },
  ],
  [
    "PostNotFound",
    {
      description: "Verify the Post ID belongs to this workspace",
      message: "Post was not found",
    },
  ],
  [
    "ProposalAlreadyExists",
    {
      description:
        "Use a unique Proposal ID for each distinct ad change proposal",
      message: "An ad change proposal with this ID already exists",
    },
  ],
  [
    "ReviewBatchAlreadyExists",
    {
      description: "Use a unique Review Batch ID for each review batch",
      message: "A review batch with this ID already exists",
    },
  ],
  [
    "ReviewBatchClosed",
    {
      description:
        "Create a new review batch if you need further client sign-off",
      message: "Review batch is already closed",
    },
  ],
  [
    "ReviewBatchEmpty",
    {
      description: "Provide at least one valid Post ID for the review batch",
      message: "Review batch must include at least one post",
    },
  ],
  [
    "ReviewBatchExpired",
    {
      description:
        "Create a new review batch with a future expiration timestamp",
      message: "Review batch has expired",
    },
  ],
  [
    "ReviewBatchNotFound",
    {
      description: "Verify the Review Batch ID belongs to this workspace",
      message: "Review batch was not found",
    },
  ],
  [
    "XMonthlyCapExceeded",
    {
      description:
        "Increase the monthly X spend cap in Peal Settings or remove X targets from this post",
      message: "Workspace monthly X usage cap reached",
    },
  ],
]);

const formatTagDetails = (
  body: Record<string, unknown>
): string | undefined => {
  const details: string[] = [];

  for (const [key, value] of Object.entries(body)) {
    if (key === "_tag" || key === "reason") {
      continue;
    }

    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      details.push(`${key}=${String(value)}`);
    }
  }

  return details.length > 0 ? details.join(", ") : undefined;
};

const parseSpecialDomainTag = (
  tag: string,
  body: Record<string, unknown>,
  httpCode: string | undefined
): ParsedPealError | undefined => {
  if (tag === "HumanSessionRequired") {
    const action = asText(body.action) ?? "complete this action";

    return {
      description:
        "Peal blocks API keys and OAuth tokens from performing this action. Sign in to the Peal web app as a workspace owner to run it",
      httpCode: httpCode ?? "403",
      message: `Human browser session required to ${action}`,
    };
  }

  if (tag === "PostOptionNotSent") {
    const option = asText(body.option) ?? "option";
    const platform = asText(body.platform) ?? "target platform";

    const reason =
      asText(body.reason) ?? "Unsupported option for this platform";

    return {
      description: reason,
      httpCode: httpCode ?? "400",
      message: `Platform '${platform}' rejected option '${option}'`,
    };
  }

  if (tag === "CommandIdReused") {
    return {
      description:
        "Use a unique Command ID for each distinct request or retry with the exact original payload",
      httpCode: httpCode ?? "409",
      message: "Command ID was already used with different input",
    };
  }

  if (tag === "NotSignedIn") {
    return {
      description:
        "Check that your Peal API key or OAuth2 token is active and has not been revoked",
      httpCode: httpCode ?? "401",
      message: "Peal rejected the credential",
    };
  }

  if (tag === "Forbidden") {
    const reason =
      asText(body.reason) ??
      "Verify that your workspace role and API key or OAuth scopes include permission for this operation";

    return {
      description: reason,
      httpCode: httpCode ?? "403",
      message: "Insufficient workspace permissions or scope",
    };
  }

  return undefined;
};

const parseTransientDomainTag = (
  tag: string,
  body: Record<string, unknown>,
  httpCode: string | undefined
): ParsedPealError | undefined => {
  const detail = asText(body.error);

  if (tag === "RateLimited") {
    return {
      description: sanitizeCopy(
        detail ??
          "Wait briefly and retry once active concurrent requests settle"
      ),
      httpCode: httpCode ?? "429",
      message: "Peal concurrency limit reached",
    };
  }

  if (tag === "ServerBusy") {
    return {
      description: sanitizeCopy(
        detail ?? "Peal is temporarily busy. Try again in a few seconds"
      ),
      httpCode: httpCode ?? "503",
      message: "Peal is temporarily busy",
    };
  }

  if (tag === "RequestTimeout") {
    return {
      description: sanitizeCopy(
        detail ?? "The request took too long to arrive. Try again"
      ),
      httpCode: httpCode ?? "408",
      message: "Request timed out before reaching Peal",
    };
  }

  return undefined;
};

const parseDomainTag = (
  body: Record<string, unknown>,
  status: number | undefined
): ParsedPealError | undefined => {
  const tag = asText(body._tag);

  if (tag === undefined) {
    return undefined;
  }

  const httpCode = status === undefined ? undefined : String(status);

  const special =
    parseSpecialDomainTag(tag, body, httpCode) ??
    parseTransientDomainTag(tag, body, httpCode);

  if (special !== undefined) {
    return special;
  }

  const reason = asText(body.reason);
  const details = formatTagDetails(body);
  const known = DOMAIN_TAG_GUIDANCE.get(tag);

  if (known !== undefined) {
    const extra = reason ?? details;

    return {
      description:
        extra === undefined
          ? known.description
          : `${known.description} (${extra})`,
      httpCode,
      message: known.message,
    };
  }

  return {
    description:
      reason ??
      details ??
      "Inspect the request parameters and current resource state in Peal before retrying",
    httpCode,
    message: `Peal declined the request (${tag})`,
  };
};

const parseRestErrorBody = (
  body: Record<string, unknown>,
  status: number | undefined
): ParsedPealError | undefined => {
  const httpCode = status === undefined ? undefined : String(status);

  if (typeof body.error === "string") {
    const reason = asText(body.reason);
    const commandName = asText(body.commandName);

    if (body.error === "DomainSyncError" && reason !== undefined) {
      return {
        description: sanitizeCopy(reason),
        httpCode,
        message:
          commandName === undefined
            ? "Peal could not finish applying the change"
            : `Peal could not finish applying ${commandName}`,
      };
    }

    return undefined;
  }

  if (!isRecord(body.error)) {
    return undefined;
  }

  const code = asText(body.error.code);
  const rawMessage = asText(body.error.message);
  const rawHint = asText(body.error.hint);

  if (code === "HUMAN_SESSION_REQUIRED") {
    return {
      description:
        "Peal blocks API keys and OAuth tokens from performing this action. Sign in to the Peal web app to run it",
      httpCode: httpCode ?? "403",
      message: rawMessage ?? "Human browser session required for this action",
    };
  }

  if (code === "FORBIDDEN_SCOPE") {
    return {
      description:
        rawHint ??
        "Update your API key or OAuth2 scopes in Peal Settings to grant access to this operation",
      httpCode: httpCode ?? "403",
      message: rawMessage ?? "Credential lacks the required Peal scope",
    };
  }

  if (rawMessage !== undefined) {
    return {
      description:
        rawHint ??
        (code === undefined
          ? "Check the request parameters and try again"
          : `Peal returned status code ${code}`),
      httpCode,
      message: rawMessage,
    };
  }

  return undefined;
};

export const parsePealError = (caught: unknown): ParsedPealError => {
  const status = extractHttpStatus(caught);
  const body = extractResponseBody(caught);

  if (body !== undefined) {
    const restParsed = parseRestErrorBody(body, status);

    if (restParsed !== undefined) {
      return restParsed;
    }

    const domainParsed = parseDomainTag(body, status);

    if (domainParsed !== undefined) {
      return domainParsed;
    }
  }

  const httpCode = status === undefined ? undefined : String(status);

  if (status === 401) {
    return {
      description:
        "Verify that your Peal API key or OAuth2 connection is active and valid for this API Base URL",
      httpCode: "401",
      message: "Peal rejected the credential",
    };
  }

  if (status === 403) {
    return {
      description:
        "Check that the credential includes the required Peal scope and workspace role",
      httpCode: "403",
      message: "Permission denied by Peal",
    };
  }

  if (status === 429) {
    return {
      description:
        "Wait briefly and retry once active concurrent requests settle",
      httpCode: "429",
      message: "Peal concurrency limit reached",
    };
  }

  const fallback =
    caught instanceof Error ? caught.message : "Peal request did not succeed";

  return {
    description:
      httpCode === undefined
        ? "Check your Peal API Base URL and input parameters"
        : `Peal responded with HTTP ${httpCode}`,
    httpCode,
    message: sanitizeCopy(fallback),
  };
};

const buildSafeErrorPayload = (
  message: string,
  httpCode: string | undefined,
  caught: unknown
): JsonObject => {
  const payload: JsonObject = { message };

  if (httpCode !== undefined) {
    payload.httpCode = httpCode;
  }

  const body = extractResponseBody(caught);

  if (body !== undefined) {
    payload.body = asJsonObject(body);
  }

  return payload;
};

export const toPealApiError = (
  node: INode,
  caught: unknown,
  itemIndex?: number
): NodeApiError => {
  if (caught instanceof NodeApiError && FORMATTED_PEAL_ERRORS.has(caught)) {
    const existingMessage = caught.message;
    const hasItemTag = /\[item \d+\]$/u.test(existingMessage);

    const suffix =
      itemIndex === undefined || hasItemTag ? "" : ` [item ${itemIndex}]`;

    const httpCode = caught.httpCode ?? undefined;

    const wrapped = new NodeApiError(
      node,
      buildSafeErrorPayload(existingMessage, httpCode, caught),
      {
        description: caught.description ?? undefined,
        httpCode,
        itemIndex,
        message: `${existingMessage}${suffix}`,
      }
    );

    if (caught.description !== undefined && caught.description !== null) {
      wrapped.description = caught.description;
    }

    FORMATTED_PEAL_ERRORS.add(wrapped);

    return wrapped;
  }

  const parsed = parsePealError(caught);
  const suffix = itemIndex === undefined ? "" : ` [item ${itemIndex}]`;

  const formatted = new NodeApiError(
    node,
    buildSafeErrorPayload(parsed.message, parsed.httpCode, caught),
    {
      description: parsed.description,
      httpCode: parsed.httpCode,
      itemIndex,
      message: `${parsed.message}${suffix}`,
    }
  );

  formatted.description = parsed.description;
  FORMATTED_PEAL_ERRORS.add(formatted);

  return formatted;
};

export const toPealOperationError = (
  node: INode,
  message: string,
  description: string,
  itemIndex?: number
): NodeOperationError => {
  const suffix = itemIndex === undefined ? "" : ` [item ${itemIndex}]`;

  return new NodeOperationError(node, `${sanitizeCopy(message)}${suffix}`, {
    description: sanitizeCopy(description),
    itemIndex,
  });
};

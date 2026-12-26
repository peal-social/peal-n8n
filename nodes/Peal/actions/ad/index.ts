import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
  INodePropertyOptions,
} from "n8n-workflow";

import { toPealOperationError } from "../../transport/errors.js";
import { formatOutputRecord, readOutputMode } from "../../transport/output.js";
import {
  asDataObject,
  asNumber,
  asStringArray,
  asText,
  asTextOrNumber,
  isRecord,
  readResourceLocatorValue,
  recordMapToList,
  unwrapData,
} from "../../transport/parse.js";
import type { PealExecutionCache } from "../../transport/peal-api.js";
import {
  deriveOpaqueId,
  discoverWorkspaceId,
  pealCommand,
  pealRequest,
  pealView,
} from "../../transport/peal-api.js";
import type { ResourceActionModule } from "../types.js";

const AD_NETWORK_OPTIONS: INodePropertyOptions[] = [
  { name: "Google", value: "google" },
  { name: "Meta", value: "meta" },
  { name: "TikTok", value: "tiktok" },
  { name: "X", value: "x" },
];

const AD_CHANGE_KIND_OPTIONS: INodePropertyOptions[] = [
  { name: "Add Negative Keyword", value: "addNegativeKeyword" },
  { name: "Boost Organic Post", value: "boostOrganicPost" },
  { name: "Create Paused Campaign", value: "createPausedCampaign" },
  { name: "Pause Campaign", value: "pauseCampaign" },
  { name: "Resume Campaign", value: "resumeCampaign" },
  { name: "Update Budget", value: "updateBudget" },
];

const ACCOUNT_SIMPLIFIED_FIELDS = [
  "adAccountId",
  "displayName",
  "network",
  "status",
  "currency",
  "currentMonthSpendCents",
] as const;

const PROPOSAL_SIMPLIFIED_FIELDS = [
  "proposalId",
  "adAccountId",
  "network",
  "kind",
  "status",
  "targetRef",
  "field",
  "currentValue",
  "proposedValue",
] as const;

const adOperations: INodeProperties = {
  displayName: "Operation",
  name: "operation",
  type: "options",
  noDataExpression: true,
  default: "getAccountsAndProposals",
  displayOptions: {
    show: {
      resource: ["ad"],
    },
  },
  options: [
    {
      action: "Get ad accounts and proposals",
      description:
        "Retrieve connected ad accounts and Change Sheet proposals in the workspace",
      name: "Get Accounts and Proposals",
      value: "getAccountsAndProposals",
    },
    {
      action: "Get ad change sheet",
      description: "Retrieve a single ad Change Sheet by ID",
      name: "Get Change Sheet",
      value: "getChangeSheet",
    },
    {
      action: "Propose ad change sheet",
      description:
        "Create a pendingApproval Change Sheet that requires human workspace owner approval",
      name: "Propose Change Sheet",
      value: "proposeChangeSheet",
    },
    {
      action: "Propose linked ad change",
      description:
        "Propose a campaign-linked or organic-post-linked ad change in pendingApproval state for human owner approval",
      name: "Propose Linked Ad Change",
      value: "proposeLinkedAdChange",
    },
  ],
};

const adFields: INodeProperties[] = [
  {
    displayName: "Include",
    name: "include",
    type: "options",
    default: "both",
    description: "Which collections from the workspace ads view to return",
    displayOptions: {
      show: {
        operation: ["getAccountsAndProposals"],
        resource: ["ad"],
      },
    },
    options: [
      { name: "Accounts Only", value: "accounts" },
      { name: "Both", value: "both" },
      { name: "Proposals Only", value: "proposals" },
    ],
  },
  {
    displayName: "Output",
    name: "outputMode",
    type: "options",
    default: "simplified",
    description: "Control which fields are returned for each record",
    displayOptions: {
      show: {
        operation: ["getAccountsAndProposals"],
        resource: ["ad"],
      },
    },
    options: [
      { name: "Raw", value: "raw" },
      { name: "Selected Fields", value: "selectedFields" },
      { name: "Simplified", value: "simplified" },
    ],
  },
  {
    displayName: "Fields",
    name: "selectedFields",
    type: "multiOptions",
    default: [],
    description: "Fields to include alongside the entity ID",
    displayOptions: {
      show: {
        operation: ["getAccountsAndProposals"],
        outputMode: ["selectedFields"],
        resource: ["ad"],
      },
    },
    options: [
      { name: "Ad Account ID", value: "adAccountId" },
      { name: "Currency", value: "currency" },
      { name: "Current Month Spend (Cents)", value: "currentMonthSpendCents" },
      { name: "Current Value", value: "currentValue" },
      { name: "Display Name", value: "displayName" },
      { name: "Field", value: "field" },
      { name: "Kind", value: "kind" },
      { name: "Network", value: "network" },
      { name: "Proposed Value", value: "proposedValue" },
      { name: "Rationale", value: "rationale" },
      { name: "Status", value: "status" },
      { name: "Target Reference", value: "targetRef" },
    ],
  },
  {
    displayName: "Change Sheet",
    name: "changeSheetId",
    type: "resourceLocator",
    default: { mode: "list", value: "" },
    description: "Change Sheet to retrieve",
    displayOptions: {
      show: {
        operation: ["getChangeSheet"],
        resource: ["ad"],
      },
    },
    modes: [
      {
        displayName: "From List",
        name: "list",
        type: "list",
        typeOptions: {
          searchable: true,
          searchListMethod: "searchChangeSheets",
        },
      },
      {
        displayName: "By ID",
        name: "id",
        placeholder: "e.g. cs_...",
        type: "string",
      },
    ],
    required: true,
  },
  {
    displayName: "Ad Account",
    name: "adAccountId",
    type: "resourceLocator",
    default: { mode: "list", value: "" },
    description: "Connected ad account for this Change Sheet proposal",
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet", "proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    modes: [
      {
        displayName: "From List",
        name: "list",
        type: "list",
        typeOptions: {
          searchable: true,
          searchListMethod: "searchAdAccounts",
        },
      },
      {
        displayName: "By ID",
        name: "id",
        placeholder: "e.g. act_...",
        type: "string",
      },
    ],
    required: true,
  },
  {
    displayName: "Network",
    name: "network",
    type: "options",
    default: "meta",
    description: "Paid ad network for this proposal",
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet", "proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    options: AD_NETWORK_OPTIONS,
    required: true,
  },
  {
    displayName: "Kind",
    name: "kind",
    type: "options",
    default: "updateBudget",
    description: "Type of ad change to propose",
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet", "proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    options: AD_CHANGE_KIND_OPTIONS,
    required: true,
  },
  {
    displayName: "Currency",
    name: "currency",
    type: "string",
    default: "USD",
    description:
      "ISO-4217 currency code of the connected ad account (e.g. USD, EUR)",
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet"],
        resource: ["ad"],
      },
    },
    required: true,
  },
  {
    displayName: "Target Reference",
    name: "targetRef",
    type: "string",
    default: "",
    description:
      "External campaign, ad set, or ad reference targeted by this change",
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet", "proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    required: true,
  },
  {
    displayName: "Field",
    name: "field",
    type: "string",
    default: "",
    description: "Name of the field being modified (e.g. daily_budget, status)",
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet", "proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    required: true,
  },
  {
    displayName: "Current Value",
    name: "currentValue",
    type: "string",
    default: "",
    description: "Current live value of the targeted field",
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet", "proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    required: true,
  },
  {
    displayName: "Proposed Value",
    name: "proposedValue",
    type: "string",
    default: "",
    description: "Proposed new value for the targeted field",
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet", "proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    required: true,
  },
  {
    displayName: "Rationale",
    name: "rationale",
    type: "string",
    default: "",
    description:
      "Explanation shown to the workspace owner (Change Sheets are created in pendingApproval and always require human owner approval)",
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet", "proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    required: true,
    typeOptions: {
      rows: 3,
    },
  },
  {
    displayName: "Campaign ID",
    name: "campaignId",
    type: "string",
    default: "",
    description: "Optional campaign ID associated with this ad change proposal",
    displayOptions: {
      show: {
        operation: ["proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
  },
  {
    displayName: "Linked Post",
    name: "linkedPostId",
    type: "resourceLocator",
    default: { mode: "list", value: "" },
    description:
      "Optional Peal post ID to link to this proposal (for example when using Boost Organic Post)",
    displayOptions: {
      show: {
        operation: ["proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    modes: [
      {
        displayName: "From List",
        name: "list",
        type: "list",
        typeOptions: {
          searchable: true,
          searchListMethod: "searchPosts",
        },
      },
      {
        displayName: "By ID",
        name: "id",
        placeholder: "e.g. post_...",
        type: "string",
      },
    ],
  },
  {
    displayName: "Estimated Daily Spend Delta (Cents)",
    name: "estimatedDailySpendDeltaCents",
    type: "number",
    default: 0,
    description:
      "Estimated daily spend change in minor currency units (can be negative, zero, or positive)",
    displayOptions: {
      show: {
        operation: ["proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
  },
  {
    displayName: "Proposed Daily Budget (Cents)",
    name: "proposedDailyBudgetCents",
    type: "number",
    default: 0,
    description: "Proposed daily budget in minor currency units",
    displayOptions: {
      show: {
        operation: ["proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    typeOptions: {
      minValue: 0,
    },
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    displayOptions: {
      show: {
        operation: ["proposeChangeSheet"],
        resource: ["ad"],
      },
    },
    options: [
      {
        displayName: "Current Daily Budget (Minor Units)",
        name: "currentDailyBudgetMinorUnits",
        type: "number",
        default: 0,
        description:
          "Current daily budget in the ad account's minor currency units",
        typeOptions: {
          minValue: 0,
        },
      },
      {
        displayName: "Idempotency Key",
        name: "idempotencyKey",
        type: "string",
        default: "",
        description:
          "Optional Idempotency-Key header value to deduplicate proposal retries",
      },
      {
        displayName: "Proposed Daily Budget (Minor Units)",
        name: "proposedDailyBudgetMinorUnits",
        type: "number",
        default: 0,
        description:
          "Proposed daily budget in the ad account's minor currency units",
        typeOptions: {
          minValue: 0,
        },
      },
    ],
    placeholder: "Add Field",
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    displayOptions: {
      show: {
        operation: ["proposeLinkedAdChange"],
        resource: ["ad"],
      },
    },
    options: [
      {
        displayName: "Command ID",
        name: "commandId",
        type: "string",
        default: "",
        description:
          "Optional idempotent command ID (auto-generated when omitted)",
      },
      {
        displayName: "Consistency",
        name: "consistency",
        type: "options",
        default: "strong",
        description:
          "Whether Peal waits until read views include this proposal before returning",
        options: [
          { name: "Eventual", value: "eventual" },
          { name: "Strong", value: "strong" },
        ],
      },
      {
        displayName: "Proposal ID",
        name: "proposalId",
        type: "string",
        default: "",
        description:
          "Optional proposal ID (auto-generated with a prop_ prefix when omitted)",
      },
    ],
    placeholder: "Add Field",
  },
];

const readAdditionalFields = (
  ctx: IExecuteFunctions,
  itemIndex: number
): IDataObject => {
  const raw = ctx.getNodeParameter("additionalFields", itemIndex, {});

  return isRecord(raw) ? asDataObject(raw) : {};
};

const readConsistency = (
  value: IDataObject[string]
): "eventual" | "strong" | undefined => {
  if (value === "eventual" || value === "strong") {
    return value;
  }

  return undefined;
};

const executeGetAccountsAndProposals = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject | IDataObject[]> => {
  const include =
    asText(ctx.getNodeParameter("include", itemIndex, "both")) ?? "both";

  const outputMode = readOutputMode(
    ctx.getNodeParameter("outputMode", itemIndex, "simplified")
  );

  const selectedFields =
    outputMode === "selectedFields"
      ? asStringArray(ctx.getNodeParameter("selectedFields", itemIndex, []))
      : [];

  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const view = await pealView(
    ctx,
    "WorkspaceAds",
    workspaceId,
    undefined,
    itemIndex
  );

  const accounts = recordMapToList(view?.accounts, "adAccountId").map(
    (record) =>
      formatOutputRecord(
        record,
        outputMode,
        ACCOUNT_SIMPLIFIED_FIELDS,
        selectedFields,
        "adAccountId"
      )
  );

  const proposals = recordMapToList(view?.proposals, "proposalId").map(
    (record) =>
      formatOutputRecord(
        record,
        outputMode,
        PROPOSAL_SIMPLIFIED_FIELDS,
        selectedFields,
        "proposalId"
      )
  );

  if (include === "accounts") {
    return accounts;
  }

  if (include === "proposals") {
    return proposals;
  }

  return {
    accounts,
    proposals,
  };
};

const executeGetChangeSheet = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const changeSheetId = readResourceLocatorValue(
    ctx.getNodeParameter("changeSheetId", itemIndex)
  );

  if (changeSheetId.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Change Sheet ID is required",
      "Select a Change Sheet from the list or provide a Change Sheet ID",
      itemIndex
    );
  }

  const response = await pealRequest(ctx, {
    itemIndex,
    method: "GET",
    path: `/v1/ads/change-sheets/${encodeURIComponent(changeSheetId)}`,
  });

  return asDataObject(unwrapData(response));
};

interface RequiredProposalFields {
  adAccountId: string;
  currentValue: string;
  field: string;
  kind: string;
  network: string;
  proposedValue: string;
  rationale: string;
  targetRef: string;
}

const readRequiredProposalFields = (
  ctx: IExecuteFunctions,
  itemIndex: number
): RequiredProposalFields => {
  const adAccountId = readResourceLocatorValue(
    ctx.getNodeParameter("adAccountId", itemIndex)
  );

  if (adAccountId.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Ad Account ID is required",
      "Select an ad account from the list or provide an Ad Account ID",
      itemIndex
    );
  }

  const field = asText(ctx.getNodeParameter("field", itemIndex));
  const rationale = asText(ctx.getNodeParameter("rationale", itemIndex));
  const targetRef = asText(ctx.getNodeParameter("targetRef", itemIndex));

  if (field === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Field is required",
      "Specify the ad field being modified (for example dailyBudget or status)",
      itemIndex
    );
  }

  if (rationale === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Rationale is required",
      "Explain why this ad change is proposed so a workspace owner can review it",
      itemIndex
    );
  }

  if (targetRef === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Target Reference is required",
      "Provide the target campaign, ad set, or ad identifier",
      itemIndex
    );
  }

  return {
    adAccountId,
    currentValue:
      asTextOrNumber(ctx.getNodeParameter("currentValue", itemIndex, "")) ?? "",
    field,
    kind: asText(ctx.getNodeParameter("kind", itemIndex)) ?? "updateBudget",
    network: asText(ctx.getNodeParameter("network", itemIndex)) ?? "meta",
    proposedValue:
      asTextOrNumber(ctx.getNodeParameter("proposedValue", itemIndex, "")) ??
      "",
    rationale,
    targetRef,
  };
};

const executeProposeChangeSheet = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const core = readRequiredProposalFields(ctx, itemIndex);

  const currency = (
    asText(ctx.getNodeParameter("currency", itemIndex, "USD")) ?? "USD"
  ).toUpperCase();

  const additionalFields = readAdditionalFields(ctx, itemIndex);

  const body: IDataObject = {
    adAccountId: core.adAccountId,
    currency,
    currentValue: core.currentValue,
    field: core.field,
    kind: core.kind,
    network: core.network,
    proposedValue: core.proposedValue,
    rationale: core.rationale,
    targetRef: core.targetRef,
  };

  const currentDailyBudget = asNumber(
    additionalFields.currentDailyBudgetMinorUnits
  );

  if (currentDailyBudget !== undefined) {
    body.currentDailyBudgetMinorUnits = Math.trunc(currentDailyBudget);
  }

  const proposedDailyBudget = asNumber(
    additionalFields.proposedDailyBudgetMinorUnits
  );

  if (proposedDailyBudget !== undefined) {
    body.proposedDailyBudgetMinorUnits = Math.trunc(proposedDailyBudget);
  }

  const idempotencyKey = asText(additionalFields.idempotencyKey);

  const headers: IDataObject | undefined =
    idempotencyKey === undefined
      ? undefined
      : { "Idempotency-Key": idempotencyKey };

  const response = await pealRequest(ctx, {
    body,
    headers,
    itemIndex,
    method: "POST",
    path: "/v1/ads/change-sheets",
  });

  return asDataObject(unwrapData(response));
};

const executeProposeLinkedAdChange = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const core = readRequiredProposalFields(ctx, itemIndex);
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const campaignId =
    asText(ctx.getNodeParameter("campaignId", itemIndex, "")) ?? null;

  const linkedPostRaw = readResourceLocatorValue(
    ctx.getNodeParameter("linkedPostId", itemIndex, "")
  );

  const linkedPostId = linkedPostRaw.length > 0 ? linkedPostRaw : null;

  const estimatedDailySpendDeltaCents = Math.trunc(
    asNumber(
      ctx.getNodeParameter("estimatedDailySpendDeltaCents", itemIndex, 0)
    ) ?? 0
  );

  const proposedDailyBudgetCents = Math.trunc(
    asNumber(ctx.getNodeParameter("proposedDailyBudgetCents", itemIndex, 0)) ??
      0
  );

  const additionalFields = readAdditionalFields(ctx, itemIndex);
  const commandId = asText(additionalFields.commandId);

  const proposalId =
    asText(additionalFields.proposalId) ??
    deriveOpaqueId("prop", commandId, "prop");

  const input: IDataObject = {
    adAccountId: core.adAccountId,
    campaignId,
    currentValue: core.currentValue,
    estimatedDailySpendDeltaCents,
    field: core.field,
    kind: core.kind,
    linkedPostId,
    network: core.network,
    proposalId,
    proposedDailyBudgetCents,
    proposedValue: core.proposedValue,
    rationale: core.rationale,
    targetRef: core.targetRef,
    workspaceId,
  };

  return await pealCommand(ctx, "ProposeAdChange", input, {
    commandId,
    consistency: readConsistency(additionalFields.consistency),
    itemIndex,
  });
};

export const adResource: ResourceActionModule = {
  description: [adOperations, ...adFields],
  execute: async (ctx, operation, itemIndex, cache) => {
    switch (operation) {
      case "getAccountsAndProposals": {
        return await executeGetAccountsAndProposals(ctx, itemIndex, cache);
      }

      case "getChangeSheet": {
        return await executeGetChangeSheet(ctx, itemIndex);
      }

      case "proposeChangeSheet": {
        return await executeProposeChangeSheet(ctx, itemIndex);
      }

      case "proposeLinkedAdChange": {
        return await executeProposeLinkedAdChange(ctx, itemIndex, cache);
      }

      default: {
        throw toPealOperationError(
          ctx.getNode(),
          `Unsupported ad operation '${operation}'`,
          "Select a supported operation from the Operation dropdown",
          itemIndex
        );
      }
    }
  },
};

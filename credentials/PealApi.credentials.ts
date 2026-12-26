import type {
  IAuthenticateGeneric,
  Icon,
  ICredentialTestRequest,
  ICredentialType,
  INodeProperties,
} from "n8n-workflow";

export class PealApi implements ICredentialType {
  name = "pealApi";

  displayName = "Peal API";

  documentationUrl = "https://peal.social/docs/developers/authentication";

  icon: Icon = {
    dark: "file:../icons/peal.dark.svg",
    light: "file:../icons/peal.svg",
  };

  properties: INodeProperties[] = [
    {
      default: "",
      description:
        "Workspace API key created in Peal under Settings → API Keys. Requires workspace:read for credential testing and automatic workspace discovery",
      displayName: "API Key",
      name: "apiKey",
      placeholder: "e.g. peal_sk_...",
      required: true,
      type: "string",
      typeOptions: { password: true },
    },
    {
      default: "https://api.peal.social",
      description:
        "Base URL of the Peal API without a trailing /v1 path. Leave the default for Peal Cloud or enter your self-hosted origin",
      displayName: "API Base URL",
      name: "server",
      placeholder: "e.g. https://api.peal.social",
      type: "string",
    },
    {
      default: "",
      description:
        "Optional workspace ID override for restricted keys that do not include workspace:read. Leave empty to discover it automatically",
      displayName: "Workspace ID",
      name: "workspaceId",
      placeholder: "e.g. ws_...",
      type: "string",
    },
  ];

  authenticate: IAuthenticateGeneric = {
    properties: {
      headers: {
        Authorization: "=Bearer {{$credentials.apiKey}}",
      },
    },
    type: "generic",
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL:
        '={{ ($credentials.server || "https://api.peal.social").replace(/\\/+$/, "") }}',
      method: "GET",
      url: "/v1/usage",
    },
  };
}

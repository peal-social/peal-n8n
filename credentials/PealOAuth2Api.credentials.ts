import type {
  Icon,
  ICredentialTestRequest,
  ICredentialType,
  INodeProperties,
} from "n8n-workflow";

const DEFAULT_SCOPES = "openid profile email workspace:read workspace:write";

export class PealOAuth2Api implements ICredentialType {
  name = "pealOAuth2Api";

  extends = ["oAuth2Api"];

  displayName = "Peal OAuth2 API";

  documentationUrl = "https://peal.social/docs/developers/authentication";

  icon: Icon = {
    dark: "file:../icons/peal.dark.svg",
    light: "file:../icons/peal.svg",
  };

  properties: INodeProperties[] = [
    {
      default: "pkce",
      displayName: "Grant Type",
      name: "grantType",
      type: "hidden",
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
        "Optional workspace ID override for tokens without workspace:read. Leave empty to discover it automatically",
      displayName: "Workspace ID",
      name: "workspaceId",
      placeholder: "e.g. ws_...",
      type: "string",
    },
    {
      default: "confidential",
      description:
        "Use Confidential for HTTPS redirect URLs registered in Peal Settings → OAuth. Use Public for loopback localhost redirect URLs",
      displayName: "Client Type",
      name: "clientType",
      options: [
        {
          name: "Confidential (HTTPS Redirect)",
          value: "confidential",
        },
        {
          name: "Public / Localhost (PKCE Only)",
          value: "public",
        },
      ],
      type: "options",
    },
    {
      default: "",
      description:
        "Client secret from Peal Settings → OAuth. Leave blank for public loopback clients",
      displayName: "Client Secret",
      name: "clientSecret",
      required: false,
      type: "string",
      typeOptions: { password: true },
    },
    {
      default: false,
      description:
        "Whether to override the default scopes granted by Peal Settings → OAuth Apps (workspace:read and workspace:write) when using an OAuth app registered with additional scopes",
      displayName: "Use Custom Scopes",
      name: "customScopes",
      type: "boolean",
    },
    {
      default: DEFAULT_SCOPES,
      description:
        "Space-separated scopes allowed by your registered Peal OAuth app (for example add offline_access, workspace:publish, ads:read, or ads:propose if enabled on the client)",
      displayName: "Scopes",
      displayOptions: {
        show: {
          customScopes: [true],
        },
      },
      name: "enabledScopes",
      type: "string",
    },
    {
      default:
        '={{ ($self["server"] || "https://api.peal.social").replace(/\\/+$/, "") + "/api/auth/oauth2/authorize" }}',
      displayName: "Authorization URL",
      name: "authUrl",
      required: true,
      type: "hidden",
    },
    {
      default:
        '={{ ($self["server"] || "https://api.peal.social").replace(/\\/+$/, "") + "/api/auth/oauth2/token" }}',
      displayName: "Access Token URL",
      name: "accessTokenUrl",
      required: true,
      type: "hidden",
    },
    {
      default: `={{ $self["customScopes"] ? $self["enabledScopes"] : "${DEFAULT_SCOPES}" }}`,
      displayName: "Scope",
      name: "scope",
      type: "hidden",
    },
    {
      default: "",
      displayName: "Auth URI Query Parameters",
      name: "authQueryParameters",
      type: "hidden",
    },
    {
      default: '={{ $self["clientType"] === "public" ? "body" : "header" }}',
      displayName: "Authentication",
      name: "authentication",
      type: "hidden",
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      baseURL:
        '={{ ($credentials.server || "https://api.peal.social").replace(/\\/+$/, "") }}',
      method: "GET",
      url: "/v1/usage",
    },
  };
}

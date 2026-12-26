import type { Icon, ICredentialType, INodeProperties } from "n8n-workflow";

export class PealWebhookApi implements ICredentialType {
  name = "pealWebhookApi";

  displayName = "Peal Webhook API";

  documentationUrl = "https://peal.social/docs/developers/webhooks";

  icon: Icon = {
    dark: "file:../icons/peal.dark.svg",
    light: "file:../icons/peal.svg",
  };

  properties: INodeProperties[] = [
    {
      default: "",
      description:
        "Signing secret copied from Peal under Settings → Webhooks when registering the endpoint (starts with whsec_)",
      displayName: "Signing Secret",
      name: "signingSecret",
      placeholder: "e.g. whsec_...",
      required: true,
      type: "string",
      typeOptions: { password: true },
    },
  ];
}

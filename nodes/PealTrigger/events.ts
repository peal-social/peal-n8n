import type { INodePropertyOptions } from "n8n-workflow";

interface PealEventOption {
  description: string;
  name: string;
  value: string;
}

const PEAL_EVENT_DEFINITIONS: readonly PealEventOption[] = [
  {
    description: "An ads Change Sheet proposal was approved",
    name: "Ad Change: Approved",
    value: "ad_change.approved",
  },
  {
    description: "An ads Change Sheet proposal failed during execution",
    name: "Ad Change: Failed",
    value: "ad_change.failed",
  },
  {
    description: "A new ads Change Sheet proposal was created",
    name: "Ad Change: Proposed",
    value: "ad_change.proposed",
  },
  {
    description: "An ads Change Sheet proposal was rejected",
    name: "Ad Change: Rejected",
    value: "ad_change.rejected",
  },
  {
    description: "An applied ads Change Sheet proposal was rolled back",
    name: "Ad Change: Rolled Back",
    value: "ad_change.rolled_back",
  },
  {
    description: "An ads Change Sheet proposal status was updated",
    name: "Ad Change: Updated",
    value: "ad_change.updated",
  },
  {
    description: "An applied ads Change Sheet proposal was verified live",
    name: "Ad Change: Verified",
    value: "ad_change.verified",
  },
  {
    description: "Organic or paid analytics finished syncing",
    name: "Analytics: Synced",
    value: "analytics.synced",
  },
  {
    description: "A profile social connection was established",
    name: "Connection: Connected",
    value: "connection.connected",
  },
  {
    description: "A profile social connection requires reauthentication",
    name: "Connection: Reauth Required",
    value: "connection.reauth_required",
  },
  {
    description: "A profile social connection was revoked",
    name: "Connection: Revoked",
    value: "connection.revoked",
  },
  {
    description: "An uploaded media asset finished processing and is ready",
    name: "Media: Ready",
    value: "media.ready",
  },
  {
    description: "A post failed to publish",
    name: "Post: Failed",
    value: "post.failed",
  },
  {
    description: "A post publish round completed across all targets",
    name: "Post: Finished",
    value: "post.finished",
  },
  {
    description: "A post published to some targets and failed on others",
    name: "Post: Partial",
    value: "post.partial",
  },
  {
    description: "A post was published",
    name: "Post: Published",
    value: "post.published",
  },
  {
    description: "A post was scheduled for future publishing",
    name: "Post: Scheduled",
    value: "post.scheduled",
  },
  {
    description: "A post publish outcome could not be confirmed",
    name: "Post: Unconfirmed",
    value: "post.unconfirmed",
  },
  {
    description: "A client review batch was created",
    name: "Review: Batch Created",
    value: "review.batch_created",
  },
  {
    description: "A reviewer approved or requested changes on a post",
    name: "Review: Decision Recorded",
    value: "review.decision_recorded",
  },
  {
    description: "A social account was connected to the workspace",
    name: "Social Account: Connected",
    value: "social_account.connected",
  },
  {
    description: "A social account was disconnected from the workspace",
    name: "Social Account: Disconnected",
    value: "social_account.disconnected",
  },
  {
    description: "A social account token needs reconnection",
    name: "Social Account: Reconnect Required",
    value: "social_account.reconnect_required",
  },
];

export const PEAL_WEBHOOK_EVENT_OPTIONS: INodePropertyOptions[] =
  PEAL_EVENT_DEFINITIONS.map((event) => ({
    description: event.description,
    name: event.name,
    value: event.value,
  }));

export const SUBSCRIBABLE_EVENT_TYPES: readonly string[] =
  PEAL_EVENT_DEFINITIONS.map((event) => event.value);

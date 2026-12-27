<p align="center">
  <img src="https://raw.githubusercontent.com/peal-social/peal/main/.github/logo/peal-mark.svg" alt="Peal" width="64" height="64" />
</p>

<h1 align="center">Peal nodes for n8n</h1>

<p align="center">
  Schedule social posts, read your results, and suggest ad changes from your <a href="https://n8n.io">n8n</a> workflows.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@peal-social/n8n-nodes-peal"><img src="https://img.shields.io/npm/v/%40peal-social%2Fn8n-nodes-peal" alt="npm version" /></a>
  <a href="https://github.com/peal-social/peal-n8n/actions/workflows/ci.yml"><img src="https://github.com/peal-social/peal-n8n/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/peal-social/peal-n8n/blob/main/LICENSE.md"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></a>
</p>

[Peal](https://peal.social) connects your LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky accounts, plus Meta Ads and Google Ads. This package brings them into n8n, so you can:

- Turn a new row, form, or RSS item into a post on several networks
- Upload images and videos, and schedule them for the right time zone
- Send post and ad results to a spreadsheet or database every morning
- Get a message when a post goes live or fails
- Let an AI agent draft posts for you to approve

You get two nodes. **Peal** does things, and **Peal Trigger** starts a workflow when something happens in Peal.

## Install

You need a self-hosted n8n 2.x and a [Peal workspace](https://app.peal.social/onboarding/welcome). The free plan works.

1. In n8n, go to **Settings > Community nodes** and select **Install**.
2. Enter `@peal-social/n8n-nodes-peal`.
3. Accept the notice and select **Install**.

**On n8n 3.x?** Set `N8N_UNVERIFIED_PACKAGES_ENABLED=true` and restart n8n first.

**On n8n Cloud?** The version you'd find there is an old one that no longer works. Until n8n updates it, use an **HTTP Request** node with the [Peal API](https://peal.social/docs/sdk-and-api/).

To install from the command line, or if n8n runs in queue mode, follow [n8n's guide](https://docs.n8n.io/integrations/community-nodes/installation-and-management/manual-installation).

## Schedule your first post

**Get a key.** In Peal, connect a social account. Then open **Settings > API Keys**, select **Create API key**, choose **All**, and copy the key. You need to be a workspace owner.

**Add it to n8n.** Create a **Peal API** credential and paste the key. Leave the other fields as they are.

**Write the post.** Add a **Peal** node to a workflow and fill it in:

| Field                            | Value                                 |
| -------------------------------- | ------------------------------------- |
| **Resource**                     | Post                                  |
| **Operation**                    | Create                                |
| **Social Account Names or IDs**  | Pick your accounts                    |
| **Text**                         | Our winter menu is here.              |
| **Publish Mode**                 | Schedule                              |
| **Scheduled At** / **Time Zone** | Tomorrow at 9:00 / `America/New_York` |

Run the node, and your post shows up in Peal, ready to go out. Choose **Draft** instead if you'd like to look at it first.

**Adding an image?** Put a **Peal** node set to **Media > Upload** just before this one. Then, in the post, open **Additional Fields > Media** and set **Media ID** to `{{ $json.mediaId }}`.

## What you can do

| Resource       | Use it to                                                                      |
| -------------- | ------------------------------------------------------------------------------ |
| **Post**       | Create, edit, check, schedule, or cancel posts, and retry one that failed      |
| **Media**      | Upload a file from your workflow, or import one from a link                    |
| **Analytics**  | Get results for accounts, posts, and ads, or only what changed since last time |
| **Ad**         | See ad accounts and suggest changes for an owner to approve                    |
| **Review**     | Send clients a link to approve posts                                           |
| **Queue**      | Set your weekly posting times                                                  |
| **Connection** | List connected accounts, or let your customers connect theirs                  |
| **Profile**    | Keep each customer's accounts together                                         |
| **Webhook**    | List webhooks, send a test, or resend a failed delivery                        |
| **Workspace**  | Check usage, your plan, and who's on the team                                  |

Peal keeps a few decisions for people. Ad changes wait for a workspace owner, and YouTube posts and TikTok direct posts need someone's approval before they're scheduled. [See the full list](https://peal.social/docs/agents/permissions/#what-always-needs-a-person)

## Start a workflow from Peal

1. Add a **Peal Trigger** node, choose your events, and copy its **Production URL**. Peal needs to reach it over HTTPS, so `localhost` won't work.
2. In Peal, open **Settings > Webhooks**, select **Create webhook**, and paste the URL. Choose the same events.
3. Copy the signing secret into a **Peal Webhook API** credential in n8n.
4. Publish your workflow, then select **Send test event** in Peal to try it.

A good first one is **Post: Finished**. It tells you how the post did on each network, with links. You can also listen for client reviews, disconnected accounts, ad changes, and [more](https://peal.social/docs/developers/webhooks/).

## Use Peal with an AI Agent

Connect the Peal node to n8n's **AI Agent** node as a tool, and your agent can draft posts, upload media, and look up results.

Want the last word on what goes out? When you create the API key, choose **Restricted** and leave out `workspace:publish`. The agent can still write drafts, but it can't publish them.

## Sign in with OAuth instead

An API key is the simplest way to connect. If you'd rather sign in through the browser:

1. In n8n, create a **Peal OAuth2 API** credential and copy the **OAuth Redirect URL**.
2. In Peal, open **Settings > OAuth**, select **Register app**, and paste the URL.
3. Copy the client ID and secret into n8n. If your n8n runs on `localhost`, there's no secret: set **Client Type** to **Public / Localhost (PKCE Only)**.
4. Turn on **Use Custom Scopes** and set **Scopes** to this, so you stay signed in:

   ```text
   openid profile email offline_access workspace:read workspace:write workspace:publish
   ```

5. Select **Connect my account** and choose your workspace.

For ads, add `ads:read` and `ads:propose` to the scopes.

## If something doesn't work

- **You can't select Install in n8n.** Set `N8N_UNVERIFIED_PACKAGES_ENABLED=true` and restart n8n.
- **The credential test fails.** Check that you copied the whole key and that it has the `workspace:read` scope.
- **OAuth stops working after an hour.** Add `offline_access` to the scopes and connect again.
- **The trigger answers `401`.** Copy the signing secret again, and check that your server's clock is right.
- **"Human browser session required".** This step needs a person. Finish it in the Peal app.

Still stuck? [Ask a question](https://github.com/peal-social/peal/discussions), join us on [Discord](https://discord.gg/VBZ5pPT9ss), or [report a bug](https://github.com/peal-social/peal-n8n/issues).

## Good to know

- Hosting Peal yourself? Put your server's address in **API Base URL**, without `/v1`.
- Coming from version 0.3? [Here's what to change](https://github.com/peal-social/peal-n8n/blob/main/CHANGELOG.md#upgrading-from-03x).
- See what's new in the [changelog](https://github.com/peal-social/peal-n8n/blob/main/CHANGELOG.md), or read the [Peal docs](https://peal.social/docs/).

## Contributing

Contributions are welcome. With Node.js 24 or newer and pnpm 12, this starts n8n with the Peal nodes loaded:

```bash
pnpm install
pnpm run dev
```

The [contributing guide](https://github.com/peal-social/peal-n8n/blob/main/CONTRIBUTING.md) has the checks to run before you open a pull request. Found a security problem? Please follow the [security policy](https://github.com/peal-social/peal-n8n/blob/main/SECURITY.md) instead of opening an issue.

## License

[MIT](https://github.com/peal-social/peal-n8n/blob/main/LICENSE.md)

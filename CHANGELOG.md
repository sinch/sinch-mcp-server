# Changelog

## 0.0.1-beta.8

### Added — Project tools

- `list-projects` finds the Sinch project IDs available to the session, with no required argument: the project of the access key and, page by page, its subprojects from the Subprojects API (`pageSize` 1 to 1000, `pageToken`). Each entry carries the `projectId` to pass to the other tools. It is registered whatever the tags. When the Subprojects API refuses the credentials (it is open to selected accounts), the answer holds the main project alone with a note. With a Sinch ID sign-in no project can be listed yet: the tool says to ask the user for the project ID.
- `SINCH_SUBPROJECT_URL` overrides the Subprojects API host (`https://subproject.api.sinch.com`).

### Added — Voice tools

- Every Voice API tool (`tts-callout`, `tts-batch-callout`, `get-call-information`, `get-session-information`, `list-calls`, `create-voice-service`, `set-voice-service-webhook`, `remove-voice-service-webhook`, `get-voice-batch-summary`) takes an optional `region` (`us1`, `br1`, `eu1`, `sg1` or `au1`) that picks the regional Voice API v2 endpoint, `<region>.voice.api.sinch.com`. Without it the call goes to the global endpoint, which Sinch routes to the closest region, as before. It is routing only, not data residency. `SINCH_VOICE_URL` may keep a `{region}` placeholder, which the server fills with the region, or none.
- The logs of a call stay in the region that handled it, and the global endpoint reaches only one region. So `list-calls` without a region now asks every region for the same page, in parallel, tags each call with its `region` and reports the paging per region; a region that fails is named in `errors` without hiding the others. With a fixed `SINCH_VOICE_URL` (no `{region}`), one request is sent and no hint is given, since every region is behind the same host. `get-call-information`, `get-session-information` and `get-voice-batch-summary` answer a 404, and `list-calls` with a region an empty page, with the other regions to retry.

### Changed

- `@sinch/sdk-core` 1.6.0 → 1.9.0: the Subprojects API is called through the SDK's new low-level HTTP client (same OAuth token cache, User-Agent, timeout and 429 retries as the other APIs), and `tts-batch-callout` benefits from the fixed `POST /v2/projects/{projectId}/batches` path.
- Logs say why delegated access fails. A successful token exchange logs the requested and granted scopes and a fixed list of claims of the API token (`iss`, `aud`, `azp`, `scope`, `exp`, and the Sinch `global_user_id`, `project_id` and `account_id`), never the token nor personal data such as the user's email or phone number. A Sinch API answering 401 or 403 with a `WWW-Authenticate` challenge logs that challenge (`Sinch API refused the credentials`), since the tool error only says "Unauthorized" or "Forbidden".

### Added — Conversation tools

- Every send tool (`send-text-message`, `send-media-message`, `send-choice-message`, `send-card-message`, `send-carousel-message`, `send-location-message`, `send-template-message`, `send-whatsapp-template-message`) takes a `sandbox` flag, `false` by default. With `true` the request carries the Messaging Sandbox header (`sandbox-v1beta-enabled: true`) and addresses the requested channels directly, without checking the channels configured on the app: the sandbox sends on shared Sinch senders to a phone number verified on the account. Only SMS, RCS and WhatsApp are accepted in the sandbox; a failed sandbox send says what the sandbox requires.
- `send-card-message` sends a media card with a `title`, an optional `description` and an optional list of choices. It takes over the card half of `send-choice-message`. On RCS it takes a title of up to 200 characters, a description of up to 2000 and up to 4 choices. On WhatsApp it takes a title of up to 1024 characters, a description of up to 60, and up to 3 text choices or a single URL choice.
- `send-carousel-message` sends a carousel of swipeable cards. Each card takes a media URL, a `title`, an optional `description`, an optional `height` of `SHORT`, `MEDIUM`, or `TALL`, and a list of choices. An optional `thumbnailUrl` sets a preview image for the media, which the channel uses when it supports it. The carousel takes choices of its own, shown below the cards, an optional `bodyText` of up to 1024 characters shown above them, and an optional `metadata` string of up to 1024 characters that comes back in the delivery receipt. On RCS it takes 1 to 10 cards, a title of up to 200 characters, a description of up to 2000, up to 4 choices per card and up to 3 choices below the cards; `bodyText` is ignored. On WhatsApp it takes 2 to 10 cards, a required `bodyText`, a title of up to 160 characters, no description, no choices below the cards, and the same button style on every card. The carousel is drawn natively on RCS; on the other channels the Conversation API transcodes it.
- `send-choice-message`, `send-card-message` and `send-carousel-message` check the rules of the RCS and WhatsApp channels given in `channel` and reject a message that breaks them before it is sent, naming the channel and the rule. Without this, RCS fails at delivery and WhatsApp delivers the message as plain text, without an error in either case.

### Breaking changes

- **`send-choice-message`:** no longer accepts `mediaUrl`. Passing it turned the request into a card message, which put the whole `text` into the card title. RCS caps that title at 200 characters, so a longer text was accepted with `success: true` and then failed at delivery with `BAD_REQUEST` / `TEXT_TOO_LONG` — a failure only visible through a webhook, so the message was silently lost. Use `send-card-message`, which keeps `title` and `description` apart and rejects an oversized title before the request is sent.
- **`send-choice-message`, `send-card-message` and `send-carousel-message`:** a choice now rejects a field that belongs to another type of choice, naming it, and nothing is sent — for example a `title` or `lat` on a text choice, or `long` on a call choice. Before, these fields were dropped without a word and the tool answered `success: true`.
- **`send-choice-message`, `send-card-message` and `send-carousel-message` on RCS:** now reject a button label longer than 25 characters, the limit of RCS Business Messaging, more than 4 choices on a card, and a text longer than 3072 characters. A longer label made the message fail at delivery, and RCS dropped the extra choices without a word.
- **`send-choice-message` on WhatsApp:** now rejects call and location choices, a URL choice that is not the only choice, button labels longer than 20 characters or repeated, and a text longer than 1024 characters. WhatsApp delivered these messages as plain text, so the buttons were lost.
- **`send-choice-message`:** `text` can no longer be empty. An empty text was accepted and the Conversation API rejected the message. The upper limit belongs to the channel and is checked per channel: up to 3072 characters on RCS and up to 1024 on WhatsApp. SMS has no limit.
- **`send-card-message`:** the `title` cap moved from a flat 200 characters to the cap of the channel: up to 200 on RCS, checked before the message is sent, and up to 1024 on the other channels. The choices still go up to 10, the limit of the Conversation API, and the RCS limit of 4 is checked only when the message goes to RCS.
- **`send-card-message` and `send-carousel-message` on WhatsApp:** now reject call and location choices, a URL choice that is not the only choice on a card, a card description longer than 60 characters, and button labels that are missing, longer than 20 characters or repeated. A carousel also needs `bodyText`, at least 2 cards, no card description, no choices below the cards, at least one button on every card with the same button style on every card, and the same kind of media on every card: an image (`jpg`, `jpeg`, `png`) on every card, or a video (`mp4`, `3gp`, `3gpp`) on every card. WhatsApp rejects a carousel that mixes them, and it carries no other media: no document, no audio, no GIF, no sticker. WhatsApp delivered these messages as plain text, so the cards and the buttons were lost.
- **Location messages:** `send-location-message` takes its location in a parameter called `location`, not `address`, and a location is now given only as `lat` and `long`, with a `title` and an optional `label`. The `address` field is gone from `send-location-message` and from the location choice of `send-choice-message`, `send-card-message` and `send-carousel-message`. An address was sent to the Google Geocoding API, which needed a `GEOCODING_API_KEY`, and when the lookup failed the message still went out with the coordinates `0, 0`. The `GEOCODING_API_KEY` environment variable is no longer read.
- **`CONVERSATION_REGION` is removed.** Every Conversation tool now takes a required `region` argument (`us`, `eu` or `br`), and there is no default region: where the server runs says nothing about where a customer's apps live. `list-messaging-templates` gains the same required `region` argument. `list-conversation-apps` is unchanged and still lists every region. Remove `CONVERSATION_REGION` from your configuration; it is ignored, and the server logs a warning at startup while it is still set.

- **`projectId` is a required argument of every project-bound tool, whatever the authentication.** Conversation, Numbers, Voice, RCS, WhatsApp and Number Lookup tools take a `projectId` (a UUID) naming the project to act on. With an access key it overrides the project encoded in the key or in `PROJECT_ID`, so a parent project's key can act on its subprojects. The Mailgun and Verification tools are unchanged: their calls carry no project. Before, only users signed in with Sinch ID had the argument, and an access key always acted on its own project.

### Fixed

- The Sinch SDK no longer logs to stdout. Without a logger of its own it wrote `[Sinch SDK][Debug] …` lines to the console on every failed API response, and over stdio stdout is the MCP transport. Every SDK client now logs through the server's logger, to stderr, at the SDK's own level (`LOG_LEVEL=debug` shows the failed responses).

### Fixed — RCS Provisioning tools

- `resend-rcs-test-number-invite` claimed to reset a `VERIFIED` number to `UNVERIFIED`. The API leaves a `VERIFIED` number unchanged and sends no invite; only re-adding it with `add-rcs-test-number` resets it. The tool description and the `rcs-campaign-setup-guide` resource now say so.
- The `rcs-campaign-setup-guide` resource referred to test number tools by names that do not exist (`add-test-numbers-to-rcs-sender`, `retry-rcs-test-number-invite`, `get-rcs-test-number-capabilities`). It now uses `add-rcs-test-number`, `resend-rcs-test-number-invite` and `get-rcs-number-capabilities`.

## 0.0.1-beta.7

This release covers everything since `0.0.1-alpha.6`. It adds 37 tools, removes 3, and renames none.

### Added — RCS Provisioning tools

- `list-rcs-senders`, `get-rcs-sender`, `create-rcs-sender`, `update-rcs-sender` and `launch-rcs-sender` manage the life cycle of an RCS sender, from creation to launch.
- `add-rcs-test-number`, `delete-rcs-test-number`, `resend-rcs-test-number-invite` and `get-rcs-test-number-state` manage the test numbers invited to a sender before launch.
- `get-rcs-number-capabilities` reports whether a phone number can receive RCS.
- Added an `rcs-campaign-setup-guide` MCP resource that walks a client through the launch flow.

### Added — WhatsApp tools

- `get-whatsapp-account` returns the status of the WhatsApp Business account linked to the project.
- `list-whatsapp-templates`, `create-whatsapp-template` and `update-whatsapp-template` manage WhatsApp message templates.
- `delete-single-whatsapp-template-language` removes one language from a template; `delete-all-whatsapp-template-languages` removes the whole template.

### Added — Conversation tools

- `create-conversation-app`, `update-conversation-app` and `delete-conversation-app` manage Conversation apps.
- `set-sms-channel-on-app`, `set-rcs-channel-on-app` and `set-whatsapp-channel-on-app` configure channel credentials on an existing app.
- `list-webhooks`, `get-webhook`, `create-webhook`, `update-webhook` and `delete-webhook` manage Conversation API webhooks.
- Added a `conversation-app-setup-guide` MCP resource that walks a client through creating an app and attaching a channel.

### Added — Voice tools

- Migrated Voice call tools to Voice API v2 with project OAuth credentials and optional Voice Service selection.
- `list-calls` and `get-session-information` inspect calls and the legs of a session.
- `create-voice-service`, `assign-number-to-voice-service`, `set-voice-service-webhook` and `remove-voice-service-webhook` provision a Voice Service.
- `tts-batch-callout` places a batch of text-to-speech calls; `get-voice-batch-summary` returns its progress.

### Added — Numbers tools

- `get-rented-number-configuration` returns the current SMS and Voice configuration of a rented number.
- `release-rented-number` cancels a rented number.

### Added — configuration

- `MCP_TAGS` is read as a fallback for the `--tags` option, so the tool allow-list can be set from the environment when the client cannot pass arguments.
- `LOG_LEVEL` sets the log level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`). An unknown value falls back to `info` and logs a warning.
- Added an Apache 2.0 `LICENSE` file. The package was already declared as Apache-2.0.

### Changed

- Tool results that report a failure now set `isError: true` on the MCP response, so clients can tell an error from a normal answer without parsing the text.
- Logs are now structured JSON written to stderr, with the trace and span id attached when a span is active. They went through `console` before.
- Logs redact credential fields (authorization headers, passwords, tokens, API keys) and log errors without request config or URL query strings.
- Environment variables are validated once at startup against a typed schema. An invalid value stops the server instead of failing later inside a tool call.
- **Breaking for `CONVERSATION_REGION`:** the accepted values are now `us`, `eu` and `br`. Anything else is a startup error; before, an unknown region reached the API and failed per call.
- `list-messaging-templates` returns only the templates of the configured region.
- Supported Node.js versions widened to `>=20.18.1 <27.0.0`.
- Dependencies are pinned to exact versions. `@modelcontextprotocol/sdk` moved to `1.32.1` and `@sinch/sdk-core` to `1.6.0`.

### Removed

- **Breaking:** Removed `conference-callout`, `manage-conference-participant` and `close-conference`. They relied on Voice API v1 application credentials, and will return on Voice API v2 with project credentials once conferences are available there (planned Q1 2027).

### Breaking changes

- **`tts-callout`:** `phoneNumber` must now be a valid E.164 number (for example, `+14155550123`). Values in local or non-E.164 formats that were previously accepted by the tool schema are now rejected before the API request is made.
- **Voice credentials:** the Voice tools now use the project credentials (`PROJECT_ID`, `KEY_ID`, `KEY_SECRET`). `APPLICATION_KEY` and `APPLICATION_SECRET` are only used by the Verification tools.
- **stdio:** the server no longer exports OpenTelemetry traces or metrics, even with `OTEL_EXPORTER_OTLP_ENDPOINT` set. Tool spans and metrics go to the no-op `@opentelemetry/api` providers.

# Endge DevTools

Browser developer tools for inspecting live Endge applications locally and on opted-in HTTPS development environments.

One panel, one tree — like the Configurator Runtime Widget:

- **Tree** — compositions, «Данные и ресурсы», stores, queries and runtimes from the Composition IR with live statuses, document display names and icons. Under a component runtime the tree lazily lists the SFC component instances mounted on the page; repeated instances (table cells, list rows) are grouped and labelled by their row key.
- **Details** (below the tree) — for a component: its input props; for a store: its data, loaded level by level (arrays in pages of 50); for other runtimes: inputs and outputs; plus what a node receives data from and passes data to.
- **Pick on page** — hover highlights the nearest component, click reveals it in the tree and narrows the tree to its runtime chain (sources and dependents). Hovering a tree row highlights the component on the page.

Component inspection is lazy: it starts when you expand a component runtime or pick on the page, and stops when DevTools closes or with the power button.

The package has two parts: a Vite plugin with a page client (`@endge/devtools/vite`) and a Chrome MV3 extension (`dist/extension`).

## Connecting an application

```ts
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { endgeDevtools } from '@endge/devtools/vite'

export default defineConfig({
  plugins: [vue(), endgeDevtools()],
})
```

The plugin supplies the client in `vite serve`. A regular `vite build` excludes it. The client reuses the application's existing `@endge/core` and reads the workspace, facets and backend from the running Endge instance.

### Debugging a deployed application

Pass `ENDGE_DEVTOOLS_BUILD=1` to the process running Vite for a dedicated internal HTTPS build:

```sh
ENDGE_DEVTOOLS_BUILD=1 pnpm build
```

In CI, pass the flag only to that build job. Enable it only on an internal environment with restricted access to runtime data. Open the deployed application and then the **Endge** panel in Chrome DevTools. Choose the button to allow access to the displayed site, approve the Chrome prompt and reload the page. Chrome remembers the site grant. You can revoke it in the extension's site-access settings. To remove the diagnostics client from the deployed site, publish a regular build with the flag omitted.

Requirements:

| Package | Version | Why |
| --- | --- | --- |
| `@endge/core` | `2.8.0-dev.87` | `Endge.runtime.renderInspection`, lazy `SFCRenderInspectionSession`, `Endge.domainRepository.origin` |
| `@endge/ui-vue` | `3.5.0-dev.105` | `SFC_Renderer` picks up the attached inspection session |

With older versions the Domain tab works, and the Inspector explains why it is unavailable.

### Opening documents in Endge

The plugin reads the editor URL from `VITE_ENDGE_SERVICE_CONFIGURATOR_URL` and matches it to `VITE_ENDGE_SERVICE_BACKEND_URL` when both are set. You can also pass explicit mappings:

```ts
endgeDevtools({
  editors: [
    { url: 'http://localhost:5173/', backendUrl: 'https://backend.example/endge-service-backend' },
  ],
})
```

`backendUrl` is optional. A mapping without it applies to any backend. If the panel has no matching editor, it explains why “Open in Endge” is unavailable.

The extension first activates an open Configurator tab with the same base URL and backend (it announces itself with `editor:hello`) and sends it the document. Otherwise it opens the editor URL with query parameters:

| Parameter | Value |
| --- | --- |
| `endge-open-type` | entity type, e.g. `component-sfc` |
| `endge-open-identity` | document identity |
| `endge-backend` | Service Backend URL of the inspected application |
| `endge-workspace` | workspace identity |
| `endge-facets` | JSON of active facet selections |

The Configurator opens the document only if its backend and workspace match, then removes the parameters from the URL.

## Extension

Download the Chrome ZIP for your npm version from [GitHub Releases](https://github.com/endge-lab/devtools/releases) or use the archive in this checkout: `artifacts/endge-devtools-chrome-<version>.zip`, where `<version>` is the `package.json` version. Extract it before loading it in Chrome. To rebuild both the extension and the tracked archive:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm pack:extension
```

Open `chrome://extensions`, enable **Developer mode**, and use **Load unpacked** to select the extracted folder or the `dist/extension` directory from your local build. Refresh the application page after installing the extension or granting it site access so Chrome can attach the content script. After a rebuild, reload the extension, refresh the application page, and reopen DevTools.

Localhost, `127.0.0.1` and `*.localhost` are supported by default. For a deployed build, the extension asks Chrome to grant access to the HTTPS hostname shown in the panel. The same grant covers matching frames on that hostname. The UI reads the inspected tab and the bridge carries diagnostic messages. Each frame with a client appears in the frame selector.

## Instance tree

Under a component runtime the tree shows mounted SFC components and tables. A table lists its
rows from its data (`rows` + `row-key`, the same row id rule as the table renderers), so rows exist
in the tree even when they are not rendered (virtualized or on another page). A row expands into
cells by column (columns come from the `Column` definitions and the rendered cells); a cell shows its
rendered content (elements, components with their input props, expressions) or, while the row is
not rendered, the column template. Rendered content is bound to its row and column by cell metadata
(`registerSFCInspectionTableCell` in `@endge/ui-vue`) or, for application table renderers, by the
render scope `…/table:<node>/row:<key>/column:<key>`, so picking on the page reveals
table → row → cell → element. Selecting or hovering a node outlines it on the page (a row is the union
of its rendered cells, a composition the union of its component runtimes). Rows in a component's
input props link to table rows: hover outlines the row, the crosshair selects it in the tree.

## Protocol

`src/protocol` contains the versioned read-only contract (`DEVTOOLS_PROTOCOL = 3`, supported from `DEVTOOLS_PROTOCOL_MIN = 3`; the Configurator contract `editor:hello` / `editor:open-document` is versioned separately as `EDITOR_PROTOCOL = 3`).

Compatibility policy — the extension and the client in an application are updated independently:

- Additive changes (a new optional field, a new message or command type) keep the protocol number. Receivers ignore unknown message types and fields; fields missing from an older peer get defaults (`normalizeClientEnvelope`). An older client simply lacks the new feature (for example, table rows), it does not break the panel.
- Only a breaking change (changed meaning or required shape of an existing message) bumps `DEVTOOLS_PROTOCOL`. Keep `DEVTOOLS_PROTOCOL_MIN` at the oldest generation the code still handles; raise it only when that support is removed.
- Both sides accept any version in `[MIN, CURRENT]` and talk on the lower common one: the panel answers a frame on the version of its `client:hello`, the client answers on the version of the last `ext:connect`. A peer outside the range gets an explicit message: update the extension (page is newer) or update `@endge/devtools` in the application (page is older).
- The service worker validates panel commands with the same `readExtensionCommand` as the client and the content script, so a new command needs no separate allowlist. Every message is validated on receipt by the client, the content script, the service worker and the panel. Values travel as encoded data (`undefined`, `null`, truncation and cycles are explicit); HTML strings are rendered as text.

## Inspection cost

The panel starts the inspection session in `lazy` projection: the session stores raw inputs and projects only the selected node. To measure the overhead, use the Performance panel with the inspection on and after «Выключить инспекцию компонентов» (no work should be left).

Licensed under the [Apache License 2.0](LICENSE).

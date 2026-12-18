# Endge DevTools

Browser developer tools for inspecting live Endge applications during local development:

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

export default defineConfig(({ command }) => ({
  plugins: [vue(), command === 'serve' && endgeDevtools()],
}))
```

The plugin has `apply: 'serve'`: it does nothing in `vite build`, so the production bundle has no client, no listeners and no diagnostic DOM attributes. The client reuses the application's own `@endge/core` (the plugin adds it to `resolve.dedupe`) and reads the workspace, facets and backend from the running Endge instance — no extra environment variables are needed.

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

Download the Chrome ZIP for your npm version from [GitHub Releases](https://github.com/endge-lab/devtools/releases) and extract it. For a build from source:

```sh
pnpm install --frozen-lockfile
pnpm build
```

Open `chrome://extensions`, enable **Developer mode**, and use **Load unpacked** to select the extracted folder or the `dist/extension` directory from your local build. Refresh the application page after installing the extension or granting it site access so Chrome can attach the content script. After a rebuild, reload the extension, refresh the application page, and reopen DevTools.

The content script runs only on `http(s)://localhost`, `127.0.0.1` and `*.localhost`, in all frames. The extension requests no permissions, reads only the inspected tab and never sends tokens, cookies or commands that change application state. Each frame with a client appears in the frame selector; a reload, HMR or navigation reconnects the panel automatically.

## Protocol

`src/protocol` contains the versioned read-only contract (`DEVTOOLS_PROTOCOL = 3`). Every message is validated on receipt by the client, the content script, the service worker and the panel. Values travel as encoded data (`undefined`, `null`, truncation and cycles are explicit); HTML strings are rendered as text.

## Measuring overhead

Gauge button in the header → **Проекция**:

- `lazy` (default) — the session stores raw inputs and projects only the selected node;
- `eager` — the Core behavior used by Configurator Runtime Preview, for comparison.

The panel shows the number of registered nodes, registrations and the time spent in the inspection sink. To compare: open a large table, start the inspector in `lazy`, scroll / switch views, note the sink time; repeat in `eager`; then stop the inspector and use the Performance panel to confirm no work is left.

Licensed under the [Apache License 2.0](LICENSE).

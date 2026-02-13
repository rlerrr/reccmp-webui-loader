# reccmp-webui-loader

Small local web UI for running `reccmp-reccmp` reports from a `reccmp-project.yml` file and viewing the generated HTML in an embedded iframe.

## What it does

- Lets you enter a path to a `reccmp-project.yml` file.
- Reads target names from the `targets:` section.
- Shows those targets in a dropdown.
- Runs:
  - `reccmp-reccmp --target <TARGET> --html <temp file>`
- Loads the generated HTML report into the page.
- Deletes the temporary HTML file immediately after reading it.
- Remembers your last project file path in browser `localStorage`.
- Optional `Watch` mode automatically reruns the report when the selected target binary changes.

## Architecture

- Frontend: React + TypeScript + Vite (`src/`)
- Backend API: Express + TypeScript (`server.ts`)
- Dev setup runs both frontend and backend together with `concurrently`.

API endpoints:

- `GET /api/targets?projectPath=<absolute path>`
  - Reads YAML and returns discovered targets.
- `POST /api/report`
  - Body: `{ "projectPath": "...", "target": "..." }`
  - Runs `reccmp-reccmp`, returns HTML + command output.
- `WS /ws`
  - Client sends `subscribe` with `projectPath` + `target`.
  - Server reads `reccmp-build.yml` (next to the project file), resolves `targets.<target>.path` and `targets.<target>.pdb`, and emits `target-changed`.

## Prerequisites

- Node.js 20+ (tested with Node 24)
- `reccmp-reccmp` available on your PATH
- A valid `reccmp-project.yml` file

## Usage

1. Start the app with `npm run dev`.
2. Open the Vite URL in your browser.
3. Enter the absolute path to `reccmp-project.yml`.
4. Click **Load targets**.
5. Select a target.
6. Optionally enable **Watch target binary for changes**.
7. Click **Run report**.
8. If Watch is enabled, rebuilding/replacing the target DLL/EXE triggers an automatic rerun.
   If a PDB is configured in `reccmp-build.yml`, PDB updates also trigger reruns.
9. View the generated report in the iframe.

## Notes

- The backend enforces that the selected file is named `reccmp-project.yml`.
- `reccmp-reccmp` is executed with working directory set to the project file's folder.
- If report generation fails, the API returns an error message shown in the UI.

# reccmp-webui-loader

Small local web UI for running `reccmp-reccmp` reports from a `reccmp-project.yml` file and viewing the generated HTML in an embedded iframe.

## Prerequisites

- Node.js 20+ (tested with Node 24)
- `reccmp-reccmp` available on your PATH
- A valid `reccmp-project.yml` file

## Usage

1. Start the app with `npm install` then `npm run dev`.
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

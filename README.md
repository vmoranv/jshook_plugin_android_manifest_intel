# Android Manifest Intel

`jshook` plugin that turns `apk_manifest_dump` output into a higher-signal
Android metadata summary.

## Tool

- `android_manifest_intel`
  - input: `apkPath`
  - output: package metadata, SDK levels, application flags, permission list,
    component counts, and basic risk hints

## Development

```bash
pnpm install
pnpm build
pnpm check
```

## Local Loading

PowerShell:

```powershell
$env:MCP_PLUGIN_ROOTS = "D:\coding\reverse\jshook_plugin_android_manifest_intel"
```

macOS / Linux:

```bash
export MCP_PLUGIN_ROOTS="/path/to/jshook_plugin_android_manifest_intel"
```

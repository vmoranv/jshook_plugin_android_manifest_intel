import {
  createExtension,
  errorResponse,
  jsonResponse,
} from '@jshookmcp/extension-sdk/plugin';
import type {
  PluginLifecycleContext,
  ToolArgs,
  ToolResponse,
} from '@jshookmcp/extension-sdk/plugin';

const PLUGIN_ID = 'io.github.vmoranv.android.manifest-intel';
const PLUGIN_VERSION = '0.0.1';
const TOOL_NAME = 'android_manifest_intel';

type JsonRecord = Record<string, unknown>;

function readTextContent(result: ToolResponse): string {
  const block = result.content.find(
    (item): item is { type: 'text'; text: string } =>
      item.type === 'text' && typeof item.text === 'string',
  );
  if (!block) {
    throw new Error('Tool did not return text content');
  }
  return block.text;
}

function parseToolPayload(result: ToolResponse): JsonRecord {
  const rawText = readTextContent(result);
  const parsed = JSON.parse(rawText) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Tool did not return a JSON object');
  }
  return parsed as JsonRecord;
}

async function invokeJsonTool(
  ctx: PluginLifecycleContext,
  name: string,
  args: Record<string, unknown>,
): Promise<JsonRecord> {
  const result = await ctx.invokeTool(name, args);
  return parseToolPayload(result);
}

function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const attributeRegex = /([:\w.-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attributeRegex.exec(source)) !== null) {
    const [, key, value] = match;
    if (key) {
      attributes[key] = value ?? '';
    }
  }
  return attributes;
}

function collectTagAttributes(xml: string, tagName: string): Array<Record<string, string>> {
  const tags: Array<Record<string, string>> = [];
  const pairRegex = new RegExp(`<${tagName}\\b([^>]*)>([\\s\\S]*?)</${tagName}>`, 'gi');
  const selfRegex = new RegExp(`<${tagName}\\b([^>]*)/>`, 'gi');

  let match: RegExpExecArray | null;
  while ((match = pairRegex.exec(xml)) !== null) {
    tags.push(parseAttributes(match[1] ?? ''));
  }
  while ((match = selfRegex.exec(xml)) !== null) {
    tags.push(parseAttributes(match[1] ?? ''));
  }
  return tags;
}

function collectSingleTagAttributes(xml: string, tagName: string): Record<string, string> | null {
  const match = new RegExp(`<${tagName}\\b([^>]*?)(?:/?>)`, 'i').exec(xml);
  return match ? parseAttributes(match[1] ?? '') : null;
}

function parseBooleanLike(value: string | undefined): boolean | null {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

function toStringArray(
  tags: Array<Record<string, string>>,
  keys: string[],
): string[] {
  const values = new Set<string>();
  for (const tag of tags) {
    for (const key of keys) {
      const value = tag[key];
      if (value) values.add(value);
    }
  }
  return [...values].sort((left, right) => left.localeCompare(right));
}

async function loadManifestXml(
  apkPath: string,
  ctx: PluginLifecycleContext,
): Promise<string> {
  const payload = await invokeJsonTool(ctx, 'apk_manifest_dump', { apkPath });
  const manifest = payload.manifest;
  if (typeof manifest !== 'string' || !manifest.trimStart().startsWith('<')) {
    throw new Error('apk_manifest_dump did not return readable XML');
  }
  return manifest;
}

async function handleManifestIntel(args: ToolArgs, ctx: PluginLifecycleContext) {
  const apkPath = typeof args.apkPath === 'string' ? args.apkPath.trim() : '';
  if (!apkPath) {
    return errorResponse(TOOL_NAME, new Error('apkPath is required'));
  }

  try {
    const manifestXml = await loadManifestXml(apkPath, ctx);
    const manifestAttrs = collectSingleTagAttributes(manifestXml, 'manifest') ?? {};
    const usesSdkAttrs = collectSingleTagAttributes(manifestXml, 'uses-sdk') ?? {};
    const applicationAttrs = collectSingleTagAttributes(manifestXml, 'application') ?? {};
    const permissions = collectTagAttributes(manifestXml, 'uses-permission');
    const permissionsSdk23 = collectTagAttributes(manifestXml, 'uses-permission-sdk-23');
    const features = collectTagAttributes(manifestXml, 'uses-feature');
    const activities = collectTagAttributes(manifestXml, 'activity');
    const activityAliases = collectTagAttributes(manifestXml, 'activity-alias');
    const services = collectTagAttributes(manifestXml, 'service');
    const receivers = collectTagAttributes(manifestXml, 'receiver');
    const providers = collectTagAttributes(manifestXml, 'provider');

    const packageName = manifestAttrs['package'] ?? null;
    const permissionNames = toStringArray([...permissions, ...permissionsSdk23], ['android:name']);
    const featureNames = toStringArray(features, ['android:name', 'android:glEsVersion']);
    const riskHints: string[] = [];
    if (parseBooleanLike(applicationAttrs['android:debuggable']) === true) {
      riskHints.push('android:debuggable=true');
    }
    if (parseBooleanLike(applicationAttrs['android:allowBackup']) === true) {
      riskHints.push('android:allowBackup=true');
    }
    if (parseBooleanLike(applicationAttrs['android:usesCleartextTraffic']) === true) {
      riskHints.push('android:usesCleartextTraffic=true');
    }
    if (applicationAttrs['android:networkSecurityConfig']) {
      riskHints.push('custom networkSecurityConfig declared');
    }

    return jsonResponse({
      success: true,
      apkPath,
      packageName,
      version: {
        versionCode: manifestAttrs['android:versionCode'] ?? null,
        versionName: manifestAttrs['android:versionName'] ?? null,
        compileSdkVersion: manifestAttrs['android:compileSdkVersion'] ?? null,
        compileSdkVersionCodename: manifestAttrs['android:compileSdkVersionCodename'] ?? null,
        platformBuildVersionCode: manifestAttrs['platformBuildVersionCode'] ?? null,
        platformBuildVersionName: manifestAttrs['platformBuildVersionName'] ?? null,
      },
      sdk: {
        minSdkVersion: usesSdkAttrs['android:minSdkVersion'] ?? null,
        targetSdkVersion: usesSdkAttrs['android:targetSdkVersion'] ?? null,
        maxSdkVersion: usesSdkAttrs['android:maxSdkVersion'] ?? null,
      },
      application: {
        name: applicationAttrs['android:name'] ?? null,
        label: applicationAttrs['android:label'] ?? null,
        icon: applicationAttrs['android:icon'] ?? null,
        debuggable: parseBooleanLike(applicationAttrs['android:debuggable']),
        allowBackup: parseBooleanLike(applicationAttrs['android:allowBackup']),
        usesCleartextTraffic: parseBooleanLike(applicationAttrs['android:usesCleartextTraffic']),
        extractNativeLibs: parseBooleanLike(applicationAttrs['android:extractNativeLibs']),
        networkSecurityConfig: applicationAttrs['android:networkSecurityConfig'] ?? null,
        appComponentFactory: applicationAttrs['android:appComponentFactory'] ?? null,
      },
      componentCounts: {
        activities: activities.length,
        activityAliases: activityAliases.length,
        services: services.length,
        receivers: receivers.length,
        providers: providers.length,
      },
      permissions: {
        count: permissionNames.length,
        names: permissionNames,
      },
      features: {
        count: featureNames.length,
        names: featureNames,
      },
      queriesDeclared: /<queries\b/i.test(manifestXml),
      manifestSize: manifestXml.length,
      riskHints,
    });
  } catch (error) {
    return errorResponse(TOOL_NAME, error, { apkPath });
  }
}

export default createExtension(PLUGIN_ID, PLUGIN_VERSION)
  .name('Android Manifest Intel')
  .description('Extract package, SDK, application, permission, and component metadata from an AndroidManifest.xml payload.')
  .author('vmoranv')
  .sourceRepo('https://github.com/vmoranv/jshook_plugin_android_manifest_intel')
  .compatibleCore('>=0.1.0')
  .profile(['workflow', 'full'])
  .allowTool('apk_manifest_dump')
  .metric('android_manifest_intel_calls_total')
  .tool(
    TOOL_NAME,
    'Inspect AndroidManifest.xml and summarize package metadata, app flags, permissions, and component counts.',
    {
      apkPath: {
        type: 'string',
        description: 'Absolute or relative path to the target APK file.',
      },
    },
    handleManifestIntel,
  );

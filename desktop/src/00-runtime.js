import * as HermesSDK from '@hermes/plugin-sdk'
import { createElement as h, useEffect, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

/* SDK_BOUNDARY_START */
const HOST_CONTRACT = {
  contractVersion: 2,
  sdk: '@hermes/plugin-sdk',
  required: ['atom', 'useValue', 'host', 'ROUTES_AREA', 'STATUSBAR_AREAS.right', 'TITLEBAR_AREAS.right'],
  optional: {
    Button: 'plain-button fallback with the same actions',
    'host.navigate': 'navigation shortcuts degrade; in-pane view switching still works',
    OwnedMediaView: 'first-party YouTube watch fallback reports unavailable',
    'host.mediaSession': 'first-party YouTube watch fallback reports unavailable',
    'window.hermesDesktop.getEmbedHostOrigin': 'direct embed URL fallback',
    'window.Spotify.Player': 'in-plugin Spotify audio assessed as unsupported; Connect control remains',
  },
  minimum: 'Namespace SDK exposing atom, useValue, host, ROUTES_AREA, STATUSBAR_AREAS.right and TITLEBAR_AREAS.right; React createElement/hooks are stable platform imports.',
  policy: 'Current/next/absent capability fixtures guard the declared doors. Unknown arbitrary future breaking releases are not guaranteed; an incompatible host gets a precise recovery surface, never silent data deletion or rewritten product scope.',
}
const resolveSdk = namespace => {
  const sdk = namespace && typeof namespace === 'object' ? namespace : {}
  const missing = []
  for (const name of ['atom', 'useValue', 'host', 'ROUTES_AREA']) if (sdk[name] == null) missing.push(name)
  if (sdk.STATUSBAR_AREAS?.right == null) missing.push('STATUSBAR_AREAS.right')
  if (sdk.TITLEBAR_AREAS?.right == null) missing.push('TITLEBAR_AREAS.right')


  const optional = {
    button: typeof sdk.Button === 'function',
    navigate: typeof sdk.host?.navigate === 'function',
  }
  return { sdk, missing, compatible: missing.length === 0, optional }
}
/* SDK_BOUNDARY_END */
// Namespace import + capability check before any export is referenced: a
// missing named ESM binding would abort the whole plugin at link time, while
// this boundary lets registration render an honest fallback instead. Button
// is optional (WorkspaceButton falls back to a plain button). The floating
// player remains plugin-owned inside its existing status-bar contribution.
const { sdk: SDK, missing: SDK_MISSING, compatible: SDK_COMPATIBLE, optional: SDK_OPTIONAL } = resolveSdk(HermesSDK)
const atom = SDK.atom
const useValue = SDK.useValue
const host = SDK.host
const ROUTES_AREA = SDK.ROUTES_AREA
const STATUSBAR_RIGHT = SDK.STATUSBAR_AREAS?.right
const TITLEBAR_RIGHT = SDK.TITLEBAR_AREAS?.right

const Button = SDK.Button
const HOST_NAVIGATE = SDK_OPTIONAL.navigate ? SDK.host.navigate.bind(SDK.host) : null

const ID = 'fluid-music'
const ROUTE = '/media'
const SOURCES = { spotify: 'Spotify', radio: 'Live radio', local: 'Local music', youtube: 'YouTube' }
